import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { createHash, randomInt } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { setGlobalOptions } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { asLang, emailOf, L, Lang, link, money, resendKey, sendEmail, when } from './email';
import { serviceName } from './catalog';
import { firstPublishFromInvite } from './claim';
import * as logger from 'firebase-functions/logger';
import { checkEmailCode } from './email-code';
import { paymentsOn, payments, stripeKey } from './payments-api';
import { needsPayment } from './payments';
import { priceAt, Service } from './pricing';
import { CLOSED_BOOKING_STATUSES, COLLECTIONS } from './shared/domain';
import { clientIp, hit, RateLimit } from './rate-limit';
import {
  onDocumentCreated,
  onDocumentUpdated,
  onDocumentWritten,
} from 'firebase-functions/v2/firestore';

// Same region as the Firestore database
setGlobalOptions({ region: 'southamerica-east1', maxInstances: 5 });

initializeApp();
const db = getFirestore();

type TextPart = { text: string; bold?: boolean };

// Notifications are written here (never by clients). The id is fixed so a retry can't duplicate it.
const notify = (uid: string, id: string, text: TextPart[]) =>
  db.doc(`users/${uid}/notifications/${id}`).set({
    icon: 'calendar',
    text,
    unread: true,
    createdAt: FieldValue.serverTimestamp(),
  });

const REJECTION = {
  services: {
    pt: ': os serviços mudaram. Tente agendar de novo.',
    en: ': the services changed. Try booking again.',
    es: ': los servicios cambiaron. Intenta reservar de nuevo.',
  },
  payment: {
    pt: ': não foi possível confirmar o pagamento. Tente agendar de novo.',
    en: ': we could not confirm the payment. Try booking again.',
    es: ': no fue posible confirmar el pago. Intenta reservar de nuevo.',
  },
  'card-refused': {
    pt: ': o cartão não aprovou o pagamento, então o agendamento foi cancelado.',
    en: ': the card did not approve the payment, so the booking was cancelled.',
    es: ': la tarjeta no aprobó el pago, por eso la reserva fue cancelada.',
  },
};

// A booking that doesn't match the professional's services: it is cancelled, its slots are freed and
// the client is told. `rejectedByServer` keeps onBookingUpdated from saying the client cancelled.
const rejectBooking = async (
  ref: FirebaseFirestore.DocumentReference,
  booking: FirebaseFirestore.DocumentData,
  // Why: the services changed, no valid payment came with it, or the card refused when it was accepted
  reason: 'services' | 'payment' | 'card-refused' = 'services',
) => {
  const batch = db.batch();
  batch.update(ref, {
    status: 'cancelled',
    rejectedByServer: true,
    updatedAt: FieldValue.serverTimestamp(),
  });
  for (const busyId of (booking.busyIds as string[]) ?? []) {
    batch.delete(db.doc(`professionals/${booking.professionalId}/busy/${busyId}`));
  }
  await batch.commit();

  const lang = asLang(booking.lang);
  await notify(booking.clientUid, `${ref.id}-rejected`, [
    {
      text: L(lang, {
        pt: 'Não foi possível solicitar o horário com ',
        en: 'We could not request the time with ',
        es: 'No fue posible solicitar el horario con ',
      }),
    },
    { text: booking.professionalName, bold: true },
    {
      text: L(lang, REJECTION[reason]),
    },
  ]);
};

// A new booking: the server is the source of truth for prices, then both sides are notified
export const onBookingCreated = onDocumentCreated(
  { document: 'bookings/{bookingId}', secrets: [resendKey, stripeKey] },
  async (event) => {
    const booking = event.data?.data();
    if (!booking) return;

    const { bookingId } = event.params;
    const professional = await db.doc(`professionals/${booking.professionalId}`).get();

    // Recomputes prices and duration from the professional's real services. A booking with a service
    // that doesn't exist (or for a professional that doesn't) can't be trusted: it is rejected.
    const catalog: Service[] = professional.data()?.['services'] ?? [];
    const requested = booking.services as (Service & { name?: string })[];
    const chosen = requested.map((s) => catalog.find((c) => c.id === s.id));
    if (!professional.exists || !chosen.every(Boolean)) {
      await rejectBooking(event.data!.ref, booking);
      return;
    }
    const services = chosen as Service[];
    const startsAt: Date = booking.startsAt.toDate();
    const prices = services.map((s) => priceAt(s, startsAt));
    const total = Math.round(prices.reduce((sum, price) => sum + price, 0) * 100) / 100;
    const durationMinutes = services.reduce((sum, s) => sum + s.durationMinutes, 0);
    const pricesChanged = requested.some(
      (s, i) => s.price !== prices[i] || s.durationMinutes !== services[i].durationMinutes,
    );
    if (pricesChanged || total !== booking.total || durationMinutes !== booking.durationMinutes) {
      await event.data!.ref.update({
        services: requested.map((s, i) => ({
          ...s,
          price: prices[i],
          durationMinutes: services[i].durationMinutes,
        })),
        total,
        durationMinutes,
        correctedByServer: true,
      });
    }

    // Where there are payments, a booking comes with the hold on the card that the client made for it. It is checked
    // here, where the browser can't fake it: the client's own, for this amount, still held, used by this booking only.
    if (needsPayment(paymentsOn(), booking.source)) {
      const verified = await payments().verifyForBooking(
        { clientUid: booking.clientUid, total, paymentIntentId: booking.paymentIntentId },
        bookingId,
      );
      if (!verified.ok) {
        logger.warn('Booking without a valid payment', { bookingId, reason: verified.reason });
        // A hold for the wrong amount is the client's own: it is lifted. Never one that belongs to someone else.
        if (booking.paymentIntentId && verified.reason === 'wrong-amount') {
          await payments().release(booking.paymentIntentId);
        }
        await rejectBooking(event.data!.ref, booking, 'payment');
        return;
      }
      await event.data!.ref.update({ paymentStatus: 'authorized' });
    }

    // The client's language is the one of the page where the booking was made; the professional's, the one of her profile
    const clientLang = asLang(booking.lang);
    const professionalLang = asLang(professional.data()?.['lang']);

    await notify(booking.clientUid, `${bookingId}-requested`, [
      {
        text: L(clientLang, {
          pt: 'Você solicitou um horário com ',
          en: 'You requested a time with ',
          es: 'Solicitaste un horario con ',
        }),
      },
      { text: booking.professionalName, bold: true },
    ]);

    if (booking.professionalUid) {
      await notify(booking.professionalUid, `${bookingId}-new`, [
        {
          text: L(professionalLang, {
            pt: 'Nova solicitação de ',
            en: 'New request from ',
            es: 'Nueva solicitud de ',
          }),
        },
        { text: booking.clientName, bold: true },
      ]);
    }

    // The same news by e-mail
    const fresh = (await event.data!.ref.get()).data() ?? booking;
    const clientEmail = await emailOf(booking.clientUid);
    if (clientEmail) {
      await sendEmail({
        to: clientEmail,
        lang: clientLang,
        subject: L(clientLang, {
          pt: 'Recebemos o seu pedido de agendamento',
          en: 'We received your booking request',
          es: 'Recibimos tu solicitud de reserva',
        }),
        heading: L(clientLang, {
          pt: 'Pedido enviado',
          en: 'Request sent',
          es: 'Solicitud enviada',
        }),
        paragraphs: [
          L(clientLang, {
            pt: `Você solicitou um horário com ${booking.professionalName}. Assim que o profissional responder, você recebe um aviso.`,
            en: `You requested a time with ${booking.professionalName}. As soon as they reply, you will get a notice.`,
            es: `Solicitaste un horario con ${booking.professionalName}. En cuanto responda, recibirás un aviso.`,
          }),
        ],
        details: bookingDetails(fresh, clientLang),
        button: {
          label: L(clientLang, {
            pt: 'Ver minha agenda',
            en: 'See my bookings',
            es: 'Ver mis reservas',
          }),
          url: link(clientLang, '/agenda'),
        },
      });
    }
    const professionalEmail = await emailOf(booking.professionalUid);
    if (professionalEmail) {
      await sendEmail({
        to: professionalEmail,
        lang: professionalLang,
        subject: L(professionalLang, {
          pt: 'Nova solicitação de agendamento',
          en: 'New booking request',
          es: 'Nueva solicitud de reserva',
        }),
        heading: L(professionalLang, {
          pt: 'Nova solicitação',
          en: 'New request',
          es: 'Nueva solicitud',
        }),
        paragraphs: [
          L(professionalLang, {
            pt: `${booking.clientName} pediu um horário com você.`,
            en: `${booking.clientName} asked for a time with you.`,
            es: `${booking.clientName} pidió un horario contigo.`,
          }),
        ],
        details: bookingDetails(fresh, professionalLang),
        button: {
          label: L(professionalLang, {
            pt: 'Responder na agenda',
            en: 'Answer in the schedule',
            es: 'Responder en la agenda',
          }),
          url: link(professionalLang, '/pro'),
        },
      });
    }
  },
);

// A confirmed booking is completed by itself once its time is over (the professional doesn't have to do it).
// The update goes through onBookingUpdated, which tells the client the booking is completed.
export const completeFinishedBookings = onSchedule(
  { schedule: 'every 15 minutes', timeZone: 'America/Sao_Paulo' },
  async () => {
    const now = Date.now();
    // Only the status is filtered by the query (no composite index); the end of the appointment is checked here
    const confirmed = await db
      .collection(COLLECTIONS.bookings)
      .where('status', '==', 'confirmed')
      .get();
    const finished = confirmed.docs.filter((booking) => {
      const { startsAt, durationMinutes } = booking.data();
      return startsAt.toMillis() + (durationMinutes ?? 0) * 60_000 <= now;
    });

    await Promise.all(
      finished.map((booking) =>
        booking.ref.update({ status: 'completed', updatedAt: FieldValue.serverTimestamp() }),
      ),
    );
    logger.info('Bookings completed', { count: finished.length });
  },
);

// What the e-mails say about a booking
const bookingDetails = (booking: FirebaseFirestore.DocumentData, lang: Lang) => [
  {
    label: L(lang, { pt: 'Quando', en: 'When', es: 'Cuándo' }),
    value: when(booking.startsAt.toDate(), lang),
  },
  {
    label: L(lang, { pt: 'Serviços', en: 'Services', es: 'Servicios' }),
    value: (booking.services as { name: string }[])
      .map((service) => serviceName(service.name, lang))
      .join(', '),
  },
  ...(booking.place
    ? [
        {
          label: L(lang, { pt: 'Onde', en: 'Where', es: 'Dónde' }),
          value:
            booking.place === 'home'
              ? L(lang, { pt: 'A domicílio', en: 'At home', es: 'A domicilio' }) +
                (booking.clientAddress ? `: ${booking.clientAddress}` : '')
              : L(lang, {
                  pt: 'No endereço do profissional',
                  en: "At the professional's address",
                  es: 'En la dirección del profesional',
                }),
        },
      ]
    : []),
  { label: 'Total', value: money(booking.total, lang) },
];

// What the professional did with the request: [verb for the notification and the subject, title of the e-mail]
const ANSWER: Record<string, Record<Lang, [string, string]>> = {
  confirmed: {
    pt: ['confirmou', 'confirmado'],
    en: ['confirmed', 'confirmed'],
    es: ['confirmó', 'confirmada'],
  },
  declined: {
    pt: ['recusou', 'recusado'],
    en: ['declined', 'declined'],
    es: ['rechazó', 'rechazada'],
  },
  cancelledByProfessional: {
    pt: ['cancelou', 'cancelado'],
    en: ['cancelled', 'cancelled'],
    es: ['canceló', 'cancelada'],
  },
  completed: {
    pt: ['concluiu', 'concluído'],
    en: ['completed', 'completed'],
    es: ['completó', 'completada'],
  },
};

// The professional answered the request: tells the client
export const onBookingUpdated = onDocumentUpdated(
  { document: 'bookings/{bookingId}', secrets: [resendKey, stripeKey] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after || before.status === after.status || after.rejectedByServer) return;

    // The money follows the booking: taken when the professional accepts, given back when it does not happen
    if (paymentsOn() && after.paymentIntentId) {
      const ref = event.data!.after.ref;
      if (after.status === 'confirmed') {
        const result = await payments().capture(after.paymentIntentId);
        if (result !== 'paid') {
          // The card refused at the moment of taking: the booking cannot stand
          await ref.update({ paymentStatus: 'failed' });
          await rejectBooking(ref, after, 'card-refused');
          return;
        }
        await ref.update({ paymentStatus: 'paid' });
      } else if (CLOSED_BOOKING_STATUSES.includes(after.status) && after.status !== 'completed') {
        const result = await payments().release(after.paymentIntentId);
        if (result) await ref.update({ paymentStatus: result });
      }
    }

    // The client cancelled: tells the professional
    if (after.status === 'cancelled') {
      const lang = asLang(
        (await db.doc(`professionals/${after.professionalId}`).get()).data()?.['lang'],
      );
      if (after.professionalUid) {
        await notify(after.professionalUid, `${event.params.bookingId}-cancelled`, [
          { text: after.clientName, bold: true },
          {
            text: L(lang, {
              pt: ' cancelou o agendamento',
              en: ' cancelled the booking',
              es: ' canceló la reserva',
            }),
          },
        ]);
      }
      const professionalEmail = await emailOf(after.professionalUid);
      if (professionalEmail) {
        await sendEmail({
          to: professionalEmail,
          lang,
          subject: L(lang, {
            pt: 'Um agendamento foi cancelado',
            en: 'A booking was cancelled',
            es: 'Una reserva fue cancelada',
          }),
          heading: L(lang, {
            pt: 'Agendamento cancelado',
            en: 'Booking cancelled',
            es: 'Reserva cancelada',
          }),
          paragraphs: [
            L(lang, {
              pt: `${after.clientName} cancelou o agendamento. O horário está livre de novo.`,
              en: `${after.clientName} cancelled the booking. The time is free again.`,
              es: `${after.clientName} canceló la reserva. El horario vuelve a estar libre.`,
            }),
          ],
          details: bookingDetails(after, lang),
          button: {
            label: L(lang, {
              pt: 'Abrir a agenda',
              en: 'Open the schedule',
              es: 'Abrir la agenda',
            }),
            url: link(lang, '/pro'),
          },
        });
      }
      return;
    }

    const answer = ANSWER[after.status];
    if (!answer) return;

    const lang = asLang(after.lang);
    const [verb, title] = answer[lang];
    const professionalName = after.professionalName as string;

    await notify(after.clientUid, `${event.params.bookingId}-${after.status}`, [
      { text: professionalName, bold: true },
      {
        text: L(lang, {
          pt: ` ${verb} o seu agendamento`,
          en: ` ${verb} your booking`,
          es: ` ${verb} tu reserva`,
        }),
      },
    ]);

    const clientEmail = await emailOf(after.clientUid);
    if (clientEmail) {
      await sendEmail({
        to: clientEmail,
        lang,
        subject: L(lang, {
          pt: `${professionalName} ${verb} o seu agendamento`,
          en: `${professionalName} ${verb} your booking`,
          es: `${professionalName} ${verb} tu reserva`,
        }),
        heading: L(lang, {
          pt: `Agendamento ${title}`,
          en: `Booking ${title}`,
          es: `Reserva ${title}`,
        }),
        paragraphs: [
          L(lang, {
            pt: `${professionalName} ${verb} o seu agendamento.`,
            en: `${professionalName} ${verb} your booking.`,
            es: `${professionalName} ${verb} tu reserva.`,
          }),
        ],
        details: bookingDetails(after, lang),
        button: {
          label: L(lang, { pt: 'Ver minha agenda', en: 'See my bookings', es: 'Ver mis reservas' }),
          url: link(lang, '/agenda'),
        },
      });
    }
  },
);

// Welcome e-mails: a client when the e-mail is confirmed, a professional when the sign up starts.
// A client gets it once the e-mail is confirmed: right away for Google accounts (Google already confirmed it), and
// after the code for sign ups with e-mail and password (see verifyEmailCode)
const welcomeClient = async (uid: string, language?: unknown) => {
  const to = await emailOf(uid);
  if (!to) return;
  const user = (await db.doc(`users/${uid}`).get()).data();
  const lang = asLang(language ?? user?.['lang']);
  const name = (user?.['firstName'] as string | undefined) ?? '';
  await sendEmail({
    to,
    lang,
    subject: L(lang, {
      pt: 'Bem-vindo ao Find Your Beauty',
      en: 'Welcome to Find Your Beauty',
      es: 'Te damos la bienvenida a Find Your Beauty',
    }),
    heading: name
      ? L(lang, { pt: `Olá, ${name}!`, en: `Hello, ${name}!`, es: `¡Hola, ${name}!` })
      : L(lang, { pt: 'Bem-vindo!', en: 'Welcome!', es: '¡Bienvenido!' }),
    paragraphs: [
      L(lang, {
        pt: 'Sua conta foi criada. Agora você pode encontrar profissionais de maquiagem e cabelo perto de você e agendar um horário.',
        en: 'Your account was created. Now you can find makeup and hair professionals near you and book a time.',
        es: 'Tu cuenta fue creada. Ahora puedes encontrar profesionales de maquillaje y cabello cerca de ti y reservar un horario.',
      }),
    ],
    button: {
      label: L(lang, {
        pt: 'Encontrar profissionais',
        en: 'Find professionals',
        es: 'Encontrar profesionales',
      }),
      url: link(lang, '/explorar'),
    },
  });
};

export const onClientCreated = onDocumentCreated(
  { document: 'users/{uid}', secrets: [resendKey] },
  async (event) => {
    try {
      if (!(await getAuth().getUser(event.params.uid)).emailVerified) return;
    } catch {
      return;
    }
    await welcomeClient(event.params.uid);
  },
);

export const onProfessionalCreated = onDocumentCreated(
  { document: 'professionals/{uid}', secrets: [resendKey] },
  async (event) => {
    // A profile claimed from an invite is already approved: claimProfessionalDraft sends its own e-mail
    if (event.data?.data()?.['claimedFromDraft']) return;
    const to = await emailOf(event.params.uid);
    if (!to) return;
    const lang = asLang(event.data?.data()?.['lang']);
    await sendEmail({
      to,
      lang,
      subject: L(lang, {
        pt: 'Bem-vindo ao Find Your Beauty',
        en: 'Welcome to Find Your Beauty',
        es: 'Te damos la bienvenida a Find Your Beauty',
      }),
      heading: L(lang, {
        pt: 'Seu cadastro começou',
        en: 'Your registration has started',
        es: 'Tu registro comenzó',
      }),
      paragraphs: [
        L(lang, {
          pt: 'Complete o seu perfil com foto, serviços, horários e onde você atende, e envie o cadastro. Nossa equipe analisa e avisa por e-mail quando ele for aprovado.',
          en: 'Complete your profile with a photo, services, hours and where you work, and send the registration. Our team reviews it and lets you know by email when it is approved.',
          es: 'Completa tu perfil con foto, servicios, horarios y dónde atiendes, y envía el registro. Nuestro equipo lo revisa y te avisa por correo cuando sea aprobado.',
        }),
      ],
      button: {
        label: L(lang, {
          pt: 'Completar o cadastro',
          en: 'Complete the registration',
          es: 'Completar el registro',
        }),
        url: link(lang, '/pro/cadastro'),
      },
    });
  },
);

// An admin approved or denied a professional: tells her
export const onProfessionalReviewed = onDocumentUpdated(
  { document: 'professionals/{uid}', secrets: [resendKey] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    const approved = before['approved'] !== true && after['approved'] === true;
    const denied = before['rejected'] !== true && after['rejected'] === true;
    if (!approved && !denied) return;

    const to = await emailOf(event.params.uid);
    if (!to) return;
    const lang = asLang(after['lang']);

    if (approved) {
      await sendEmail({
        to,
        lang,
        subject: L(lang, {
          pt: 'Seu cadastro foi aprovado',
          en: 'Your registration was approved',
          es: 'Tu registro fue aprobado',
        }),
        heading: L(lang, {
          pt: 'Cadastro aprovado',
          en: 'Registration approved',
          es: 'Registro aprobado',
        }),
        paragraphs: [
          L(lang, {
            pt: 'Seu perfil já está público: os clientes encontram você e podem agendar.',
            en: 'Your profile is now public: clients can find you and book.',
            es: 'Tu perfil ya es público: los clientes te encuentran y pueden reservar.',
          }),
        ],
        button: {
          label: L(lang, {
            pt: 'Entrar na área profissional',
            en: 'Sign in to the professional area',
            es: 'Entrar al área profesional',
          }),
          url: link(lang, '/pro/entrar'),
        },
      });
    } else {
      await sendEmail({
        to,
        lang,
        subject: L(lang, {
          pt: 'Seu cadastro precisa de ajustes',
          en: 'Your registration needs changes',
          es: 'Tu registro necesita ajustes',
        }),
        heading: L(lang, {
          pt: 'Cadastro não aprovado',
          en: 'Registration not approved',
          es: 'Registro no aprobado',
        }),
        paragraphs: [
          L(lang, {
            pt: 'Não conseguimos aprovar o seu cadastro desta vez. Entre na área profissional, revise os dados e envie de novo: tudo o que você preencheu continua lá.',
            en: 'We could not approve your registration this time. Sign in to the professional area, review the data and send it again: everything you filled in is still there.',
            es: 'No pudimos aprobar tu registro esta vez. Entra al área profesional, revisa los datos y envíalo de nuevo: todo lo que completaste sigue ahí.',
          }),
        ],
        button: {
          label: L(lang, {
            pt: 'Revisar o cadastro',
            en: 'Review the registration',
            es: 'Revisar el registro',
          }),
          url: link(lang, '/pro/entrar'),
        },
      });
    }
  },
);

// A professional finished the sign up and waits for an admin: tells every admin (users with `admin: true`)
const waitsForReview = (data: FirebaseFirestore.DocumentData | undefined) =>
  data?.['approved'] === false && data['submitted'] === true && data['rejected'] !== true;

export const onProfessionalSubmitted = onDocumentUpdated(
  { document: 'professionals/{uid}', secrets: [resendKey] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    // Only when it starts to wait (a first submission, or a denied one sent again), not on every edit
    if (!after || waitsForReview(before) || !waitsForReview(after)) return;

    const admins = await db.collection('users').where('admin', '==', true).get();
    const name = String(after['name'] ?? '').trim() || 'Sem nome';
    const results = await Promise.allSettled(
      admins.docs.map(async (admin) => {
        const to = await emailOf(admin.id);
        if (!to) return;
        await sendEmail({
          to,
          lang: 'pt',
          subject: `Cadastro aguardando análise: ${name}`,
          heading: 'Um cadastro espera análise',
          paragraphs: [
            `${name} terminou o cadastro profissional e está esperando a sua aprovação.`,
          ],
          button: {
            label: 'Revisar o cadastro',
            url: link('pt', `/admin/profissionais/${event.params.uid}`),
          },
        });
      }),
    );
    for (const result of results) {
      if (result.status === 'rejected') logger.error('Admin e-mail failed', result.reason);
    }
  },
);

// A profile that an admin made (an invite) was claimed by the professional and is public for the first time: tells every admin,
// once. A sign up that the professional sent herself is announced by `onProfessionalSubmitted` when it waits for the review.
export const onInvitedProfilePublished = onDocumentWritten(
  { document: 'professionals/{uid}', secrets: [resendKey] },
  async (event) => {
    const after = event.data?.after.data();
    if (!firstPublishFromInvite(event.data?.before.data(), after) || !after) return;

    // Marked first: a retry or another save must not send it again
    await event.data?.after.ref.update({ publishedNotified: true });

    const admins = await db.collection('users').where('admin', '==', true).get();
    const name = String(after['name'] ?? '').trim() || 'Sem nome';
    const results = await Promise.allSettled(
      admins.docs.map(async (admin) => {
        const to = await emailOf(admin.id);
        if (!to) return;
        await sendEmail({
          to,
          lang: 'pt',
          subject: `Perfil publicado: ${name}`,
          heading: 'Um perfil criado por você ficou público',
          paragraphs: [
            `${name} entrou pela primeira vez e o perfil dela já está público para os clientes.`,
          ],
          button: {
            label: 'Ver o perfil',
            url: link('pt', `/admin/profissionais/${event.params.uid}`),
          },
        });
      }),
    );
    for (const result of results) {
      if (result.status === 'rejected') logger.error('Admin e-mail failed', result.reason);
    }
  },
);

const tooMany = (lang: Lang) =>
  L(lang, {
    pt: 'Muitas tentativas. Tente novamente mais tarde.',
    en: 'Too many attempts. Try again later.',
    es: 'Demasiados intentos. Inténtalo de nuevo más tarde.',
  });

// Counts a call against the limits and refuses it when one is exceeded. The message is the same
// whether or not the e-mail has an account, so the answer doesn't give that away.
const enforce = async (limits: { limit: RateLimit; message: string }[]) => {
  for (const { limit, message } of limits) {
    if (!(await hit(db, limit))) throw new HttpsError('resource-exhausted', message);
  }
};

// Callables are called by the browser, signed in or not (what a call may do is checked inside it), so Cloud Run has
// to let anyone invoke them. The CLI applies this when it CREATES the function, not when it updates one: a callable
// created by a deploy that failed halfway kept answering 403 until it was deleted and deployed again.
const PUBLIC = { invoker: 'public' } as const;

// A visit to the page of a professional adds one to her `views`. Visitors are not signed in, so the count goes through
// here (no rule lets a visitor write the profile). The same visitor (IP) counts once every few hours for each
// professional, and the professional herself never counts.
const VIEW_WINDOW_SECONDS = 6 * 3600;

export const registerView = onCall(PUBLIC, async (request) => {
  const id = request.data?.professionalId;
  if (typeof id !== 'string' || !id || id.length > 128 || id.includes('/')) {
    throw new HttpsError('invalid-argument', 'professionalId is required');
  }
  if (request.auth?.uid === id) return { counted: false };

  const ref = db.doc(`professionals/${id}`);
  const professional = (await ref.get()).data();
  // Only what clients can see
  if (professional?.['published'] !== true) return { counted: false };

  const first = await hit(db, {
    scope: 'view',
    key: `${clientIp(request)}:${id}`,
    max: 1,
    windowSeconds: VIEW_WINDOW_SECONDS,
  });
  if (!first) return { counted: false };

  // `views` was saved as text ("0") before the count existed: an increment replaces a value that is not a number
  await ref.update({ views: FieldValue.increment(1) });
  return { counted: true };
});

// Password reset, sent by Resend instead of by Firebase. It always answers ok, so nobody can find out
// which e-mails have an account. Calls over the limit of one e-mail are dropped quietly for the same reason.
export const sendPasswordReset = onCall({ ...PUBLIC, secrets: [resendKey] }, async (request) => {
  const lang = asLang(request.data?.lang);
  const email = String(request.data?.email ?? '')
    .trim()
    .toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new HttpsError(
      'invalid-argument',
      L(lang, {
        pt: 'Digite um e-mail válido.',
        en: 'Enter a valid email.',
        es: 'Escribe un correo electrónico válido.',
      }),
    );
  }

  await enforce([
    {
      limit: { scope: 'reset-ip', key: clientIp(request), max: 10, windowSeconds: 3600 },
      message: tooMany(lang),
    },
  ]);
  if (!(await hit(db, { scope: 'reset-email', key: email, max: 3, windowSeconds: 3600 }))) {
    return { ok: true };
  }

  try {
    const resetLink = await getAuth().generatePasswordResetLink(email);
    const code = new URL(resetLink).searchParams.get('oobCode');
    if (code) {
      await sendEmail({
        to: email,
        lang,
        subject: L(lang, {
          pt: 'Redefinir a sua senha',
          en: 'Reset your password',
          es: 'Restablecer tu contraseña',
        }),
        heading: L(lang, {
          pt: 'Redefinir a senha',
          en: 'Reset the password',
          es: 'Restablecer la contraseña',
        }),
        paragraphs: [
          L(lang, {
            pt: 'Recebemos um pedido para redefinir a senha da sua conta. Se foi você, use o botão abaixo. Se não foi, é só ignorar este e-mail.',
            en: 'We received a request to reset the password of your account. If it was you, use the button below. If it was not, just ignore this email.',
            es: 'Recibimos una solicitud para restablecer la contraseña de tu cuenta. Si fuiste tú, usa el botón de abajo. Si no, simplemente ignora este correo.',
          }),
        ],
        button: {
          label: L(lang, {
            pt: 'Escolher uma nova senha',
            en: 'Choose a new password',
            es: 'Elegir una nueva contraseña',
          }),
          url: link(lang, `/redefinir-senha?mode=resetPassword&oobCode=${code}`),
        },
      });
    }
  } catch (error) {
    // No account with this e-mail, or any other failure: nothing is said to the caller
    logger.warn('Password reset not sent', { code: (error as { code?: string }).code, error });
  }
  return { ok: true };
});

// Keeps the average rating and the count shown on cards in sync with the reviews
export const onReviewWritten = onDocumentWritten(
  'professionals/{professionalId}/reviews/{clientUid}',
  async (event) => {
    const ref = db.doc(`professionals/${event.params.professionalId}`);
    // The professional itself was deleted (an admin deleted the account): nothing to keep in sync
    if (!(await ref.get()).exists) return;
    const reviews = await ref.collection('reviews').get();
    const total = reviews.docs.reduce((sum, review) => sum + (review.data()['stars'] as number), 0);
    const rating = reviews.size ? Math.round((total / reviews.size) * 10) / 10 : 0;
    await ref.update({ rating, reviewsCount: String(reviews.size) });
  },
);

// Payments with Stripe (see payments.ts): saved cards and the hold on the card of a booking
export {
  authorizePayment,
  cancelAuthorization,
  confirmAuthorization,
  createCardSetup,
  listCards,
  removeCard,
} from './payments-api';

// The Pro subscription of the professionals (see subscription.ts and docs/assinatura-pro.md)
export {
  createProCheckout,
  createProPortal,
  getProStatus,
  reconcileProDaily,
  stripeWebhook,
} from './subscription-api';

// Instagram integration (see instagram.ts)
export {
  connectInstagram,
  disconnectInstagram,
  instagramDataDeletion,
  refreshInstagram,
  syncInstagramDaily,
} from './instagram';

// ----- E-mail verification with a 4 digit code (clients that sign up with e-mail and password)
// The code is kept hashed in emailCodes/{uid}, which no rule opens: only these functions use it.
const CODE_MINUTES = 10;
const RESEND_SECONDS = 60;

const hashCode = (uid: string, code: string) =>
  createHash('sha256').update(`${uid}:${code}`).digest('hex');
const cleanEmail = (value: unknown, lang: Lang) => {
  const email = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new HttpsError(
      'invalid-argument',
      L(lang, {
        pt: 'Digite um e-mail válido.',
        en: 'Enter a valid email.',
        es: 'Escribe un correo electrónico válido.',
      }),
    );
  }
  return email;
};
const userByEmail = async (email: string) => {
  try {
    return await getAuth().getUserByEmail(email);
  } catch {
    return null;
  }
};

// Sends a new code. It says ok for an unknown or already verified e-mail, so nobody can find out which have an account.
export const sendVerificationCode = onCall({ ...PUBLIC, secrets: [resendKey] }, async (request) => {
  const lang = asLang(request.data?.lang);
  const email = cleanEmail(request.data?.email, lang);

  // Checked before looking the e-mail up: unknown e-mails are limited the same way as known ones
  await enforce([
    {
      limit: { scope: 'code-ip', key: clientIp(request), max: 30, windowSeconds: 3600 },
      message: tooMany(lang),
    },
    {
      limit: { scope: 'code-wait', key: email, max: 1, windowSeconds: RESEND_SECONDS },
      message: L(lang, {
        pt: 'Aguarde um instante para pedir outro código.',
        en: 'Wait a moment to ask for another code.',
        es: 'Espera un momento para pedir otro código.',
      }),
    },
    {
      limit: { scope: 'code-email', key: email, max: 5, windowSeconds: 3600 },
      message: tooMany(lang),
    },
  ]);

  const user = await userByEmail(email);
  if (!user || user.emailVerified) return { ok: true };

  const ref = db.doc(`emailCodes/${user.uid}`);
  const code = String(randomInt(0, 10000)).padStart(4, '0');
  await ref.set({
    hash: hashCode(user.uid, code),
    sentAt: Date.now(),
    expiresAt: Date.now() + CODE_MINUTES * 60_000,
    attempts: 0,
  });
  await sendEmail({
    to: email,
    lang,
    subject: L(lang, {
      pt: `${code} é o seu código de verificação`,
      en: `${code} is your verification code`,
      es: `${code} es tu código de verificación`,
    }),
    heading: L(lang, {
      pt: 'Confirme o seu e-mail',
      en: 'Confirm your email',
      es: 'Confirma tu correo',
    }),
    paragraphs: [
      L(lang, {
        pt: `Digite este código no app para confirmar o seu e-mail. Ele vale por ${CODE_MINUTES} minutos.`,
        en: `Enter this code in the app to confirm your email. It is valid for ${CODE_MINUTES} minutes.`,
        es: `Escribe este código en la app para confirmar tu correo. Vale por ${CODE_MINUTES} minutos.`,
      }),
    ],
    details: [
      {
        label: L(lang, { pt: 'Seu código', en: 'Your code', es: 'Tu código' }),
        value: code.split('').join(' '),
      },
    ],
  });
  return { ok: true };
});

// Checks the code and marks the e-mail as verified
export const verifyEmailCode = onCall({ ...PUBLIC, secrets: [resendKey] }, async (request) => {
  const lang = asLang(request.data?.lang);
  const email = cleanEmail(request.data?.email, lang);
  const code = String(request.data?.code ?? '').trim();
  if (!/^\d{4}$/.test(code)) {
    throw new HttpsError(
      'invalid-argument',
      L(lang, {
        pt: 'Digite os 4 números do código.',
        en: 'Enter the 4 digits of the code.',
        es: 'Escribe los 4 números del código.',
      }),
    );
  }

  // Few guesses per e-mail overall: the code only has 4 digits, so asking for new codes must not renew them
  await enforce([
    {
      limit: { scope: 'verify-ip', key: clientIp(request), max: 60, windowSeconds: 3600 },
      message: tooMany(lang),
    },
    {
      limit: { scope: 'verify-email', key: email, max: 10, windowSeconds: 3600 },
      message: tooMany(lang),
    },
  ]);

  const wrong = new HttpsError(
    'invalid-argument',
    L(lang, { pt: 'Código incorreto.', en: 'Wrong code.', es: 'Código incorrecto.' }),
  );
  const user = await userByEmail(email);
  // An unknown e-mail gets the same answer as a wrong code
  if (!user) throw wrong;
  if (user.emailVerified) return { ok: true };

  const result = await checkEmailCode(db, user.uid, hashCode(user.uid, code));
  if (result === 'expired') {
    throw new HttpsError(
      'failed-precondition',
      L(lang, {
        pt: 'Código expirado. Peça um novo código.',
        en: 'Expired code. Ask for a new code.',
        es: 'Código vencido. Pide un nuevo código.',
      }),
    );
  }
  if (result === 'wrong') throw wrong;

  await getAuth().updateUser(user.uid, { emailVerified: true });
  // The welcome e-mail goes out now that the address is confirmed
  await welcomeClient(user.uid, request.data?.lang);
  return { ok: true };
});

// Profiles made by an admin and claimed by the professional with an invite (see claim.ts)
export { claimProfessionalDraft, createProfessionalInvite, professionalInviteInfo } from './claim';

// Accounts, for the admins: search and delete (see accounts.ts)
export { adminCounts, deleteAccount, deleteMyAccount, searchAccounts } from './accounts';

// What arrives at the address of the site is copied to a personal e-mail (see inbound.ts)
export { forwardInboundEmail } from './inbound';
