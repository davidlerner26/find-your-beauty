import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import * as logger from 'firebase-functions/logger';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { payments, paymentsOn, stripeKey } from './payments-api';
import { hit } from './rate-limit';
import { subscriptions, subscriptionsOn } from './subscription-api';

// Accounts: a search for the admins over the accounts of Firebase Authentication (the clients' data is closed by the
// Firestore rules, so the admin page cannot read it) and the deletion of an account, by an admin or by its own owner
// (`deleteMyAccount`, which the stores require): Firestore, Storage and Authentication.
//
// What stays after a deletion: the bookings and the reviews, without the personal data (name, address, notes), because the
// other side keeps its history and the payments have to be kept for the law. Messages, profile, favorites and the
// Stripe customer go.

// Said here, not left to setGlobalOptions of index.ts: that call runs after this file is loaded
const PUBLIC = { region: 'southamerica-east1', invoker: 'public' } as const;

type Data = Record<string, unknown>;

// --- Pure helpers (tested in functions/tests/accounts.test.ts) ---

const clean = (value: unknown) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

// Does the account match what the admin typed? (e-mail, name or id)
export const matchesQuery = (
  account: { uid: string; email?: string; displayName?: string },
  query: string,
) => {
  const text = clean(query);
  if (!text) return true;
  return [account.email, account.displayName, account.uid].some((field) =>
    clean(field).includes(text),
  );
};

// The admin confirms by typing the e-mail of the account (its id, for an account without an e-mail)
export const confirmationMatches = (account: { uid: string; email?: string }, typed: unknown) => {
  const expected = clean(account.email) || account.uid.toLowerCase();
  return clean(typed) === expected;
};

// A booking with a payment that is still open: it has to be cancelled first, or the card stays held
export const hasOpenPayment = (booking: Data, now = Date.now()) => {
  const intent = booking['paymentIntentId'];
  if (typeof intent !== 'string' || !intent || intent === 'none') return false;
  if (booking['status'] !== 'pending' && booking['status'] !== 'confirmed') return false;
  const startsAt = booking['startsAt'] as { toMillis?: () => number } | number | undefined;
  const millis = typeof startsAt === 'number' ? startsAt : (startsAt?.toMillis?.() ?? 0);
  return millis > now;
};

// What an account shows in the bookings and reviews that stay after it is deleted
export const DELETED_NAME = 'Conta excluída';
export const DELETED_UID = 'deleted';

// The booking without the personal data of the account being deleted: what to write in it, or null when the account
// is not part of the booking. The professional's id stays (it is only the id of a document that goes away), the rest that
// identifies a person does not.
export const anonymizedBooking = (booking: Data, uid: string): Data | null => {
  const asClient = booking['clientUid'] === uid;
  const asProfessional = booking['professionalUid'] === uid || booking['professionalId'] === uid;
  if (!asClient && !asProfessional) return null;
  return {
    ...(asClient
      ? {
          clientUid: DELETED_UID,
          clientName: DELETED_NAME,
          clientAddress: FieldValue.delete(),
        }
      : { professionalUid: null, professionalName: DELETED_NAME }),
    notes: '',
    anonymizedAt: FieldValue.serverTimestamp(),
  };
};

// What the booking becomes when the account leaves while it is still going to happen: the other side is told by
// onBookingUpdated, like any cancellation
export const statusAfterDeletion = (booking: Data, uid: string) => {
  if (booking['status'] !== 'pending' && booking['status'] !== 'confirmed') return null;
  return booking['clientUid'] === uid ? 'cancelled' : 'cancelledByProfessional';
};

// Deleting the account is a sensitive action: the login has to be recent (seconds since the epoch, `auth_time` of the
// token), so that someone using a phone left open cannot do it
export const RECENT_LOGIN_SECONDS = 5 * 60;
export const isRecentLogin = (authTime: unknown, now = Date.now()) =>
  typeof authTime === 'number' && now / 1000 - authTime <= RECENT_LOGIN_SECONDS;

// --- Callables ---

const db = () => getFirestore();

const requireAdmin = async (uid: string | undefined) => {
  if (!uid || (await db().doc(`users/${uid}`).get()).data()?.['admin'] !== true) {
    throw new HttpsError('permission-denied', 'Only admins');
  }
  return uid;
};

const uidOf = (value: unknown) => {
  if (typeof value !== 'string' || !value || value.length > 128 || value.includes('/')) {
    throw new HttpsError('invalid-argument', 'uid is required');
  }
  return value;
};

export type AccountRow = {
  uid: string;
  email: string;
  name: string;
  role: 'professional' | 'client' | 'none';
  admin: boolean;
  createdAt: string;
};

// --- The numbers of the admin dashboard that the Firestore rules close to the browser ---

// Clients are the accounts with a `users` document, no professional profile and no admin flag
export const clientsCount = (
  users: { id: string; admin?: boolean }[],
  professionalIds: string[],
) => {
  const professionals = new Set(professionalIds);
  return users.filter((user) => user.admin !== true && !professionals.has(user.id)).length;
};

// Open bookings (pending or confirmed) whose time has not come yet
export const upcomingCount = (startsAt: (number | null)[], now: number) =>
  startsAt.filter((time) => time !== null && time > now).length;

export const adminCounts = onCall(PUBLIC, async (request) => {
  await requireAdmin(request.auth?.uid);
  const [users, professionals, completed, open] = await Promise.all([
    db().collection('users').select('admin').get(),
    db().collection('professionals').select().get(),
    db().collection('bookings').where('status', '==', 'completed').count().get(),
    db()
      .collection('bookings')
      .where('status', 'in', ['pending', 'confirmed'])
      .select('startsAt')
      .get(),
  ]);
  return {
    clients: clientsCount(
      users.docs.map((d) => ({ id: d.id, admin: d.get('admin') === true })),
      professionals.docs.map((d) => d.id),
    ),
    completedBookings: completed.data().count,
    upcomingBookings: upcomingCount(
      open.docs.map((d) => {
        const value = d.get('startsAt');
        return typeof value?.toMillis === 'function' ? (value.toMillis() as number) : null;
      }),
      Date.now(),
    ),
  };
});

// The accounts that match the search (up to 20), with what they are in the app
export const searchAccounts = onCall(PUBLIC, async (request) => {
  await requireAdmin(request.auth?.uid);
  const query = String(request.data?.query ?? '');

  const found: { uid: string; email?: string; displayName?: string; created: string }[] = [];
  let pageToken: string | undefined;
  // 1000 accounts per page; the search stops at 20 results or at 20 pages
  for (let page = 0; page < 20 && found.length < 20; page++) {
    const result = await getAuth().listUsers(1000, pageToken);
    for (const user of result.users) {
      if (found.length >= 20) break;
      if (matchesQuery(user, query)) {
        found.push({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName,
          created: user.metadata.creationTime,
        });
      }
    }
    pageToken = result.pageToken;
    if (!pageToken) break;
  }
  if (!found.length) return { accounts: [] as AccountRow[] };

  const refs = found.flatMap((user) => [
    db().doc(`users/${user.uid}`),
    db().doc(`professionals/${user.uid}`),
  ]);
  const docs = await db().getAll(...refs);

  const accounts: AccountRow[] = found.map((user, index) => {
    const client = docs[index * 2].data();
    const professional = docs[index * 2 + 1].data();
    const clientName = [client?.['firstName'], client?.['lastName']].filter(Boolean).join(' ');
    return {
      uid: user.uid,
      email: user.email ?? '',
      name: String(professional?.['name'] ?? '') || clientName || user.displayName || '',
      role: professional ? 'professional' : client ? 'client' : 'none',
      admin: client?.['admin'] === true,
      createdAt: user.created,
    };
  });
  return { accounts };
});

// Every document of a query, deduplicated by path
const docsOf = async (queries: FirebaseFirestore.Query[]) => {
  const byPath = new Map<string, FirebaseFirestore.DocumentReference>();
  for (const query of queries) {
    for (const doc of (await query.get()).docs) byPath.set(doc.ref.path, doc.ref);
  }
  return [...byPath.values()];
};

// Deletes an account and everything that belongs to it. Firestore and Storage first, Authentication last: when
// something fails halfway, the account is still in the search and the deletion can be tried again.
const eraseAccount = async (uid: string, by: string) => {
  if ((await db().doc(`users/${uid}`).get()).data()?.['admin'] === true) {
    throw new HttpsError(
      'failed-precondition',
      'An admin account is not deleted here: take the admin flag away first',
    );
  }

  let account: { uid: string; email?: string } | null = null;
  try {
    account = await getAuth().getUser(uid);
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
  }

  const bookings = await docsOf([
    db().collection('bookings').where('clientUid', '==', uid),
    db().collection('bookings').where('professionalUid', '==', uid),
    db().collection('bookings').where('professionalId', '==', uid),
  ]);
  const bookingData = await Promise.all(
    bookings.map(async (ref) => (await ref.get()).data() ?? {}),
  );
  if (bookingData.some((booking) => hasOpenPayment(booking))) {
    throw new HttpsError(
      'failed-precondition',
      'The account has a booking with a payment still open: cancel it first',
    );
  }

  const conversations = await docsOf([
    db().collection('conversations').where('participants', 'array-contains', uid),
    db().collection('conversations').where('clientUid', '==', uid),
    db().collection('conversations').where('professionalId', '==', uid),
  ]);

  // The customer of Stripe goes first: when Stripe fails nothing was deleted yet, and the account can try again
  if (paymentsOn()) await payments().deleteCustomer(uid);
  // The Pro subscription of a professional goes too (it would keep charging an account that no longer exists)
  if (subscriptionsOn()) await subscriptions().deleteAccount(uid);

  // The bookings stay for the other side, without the personal data. One that was still going to happen is cancelled
  // after that (a second write, so that the notice to the other side already has no name in it) and frees its slots.
  const slots: FirebaseFirestore.DocumentReference[] = [];
  for (const [index, ref] of bookings.entries()) {
    const booking = bookingData[index];
    const anonymous = anonymizedBooking(booking, uid);
    if (!anonymous) continue;
    await ref.update(anonymous);
    const status = statusAfterDeletion(booking, uid);
    if (status) await ref.update({ status, updatedAt: FieldValue.serverTimestamp() });
    for (const id of (booking['busyIds'] as string[] | undefined) ?? []) {
      slots.push(db().doc(`professionals/${booking['professionalId']}/busy/${id}`));
    }
  }

  // The reviews it wrote stay, signed as a deleted account; the hearts it received go (they are in the documents of other
  // accounts, found by its id)
  const professionals = await db().collection('professionals').listDocuments();
  const users = await db().collection('users').listDocuments();
  const reviews = professionals.map((ref) => ref.collection('reviews').doc(uid));
  const hearts = users.map((ref) => ref.collection('favorites').doc(uid));
  const written = reviews.length ? (await db().getAll(...reviews)).filter((s) => s.exists) : [];
  const received = hearts.length ? (await db().getAll(...hearts)).filter((s) => s.exists) : [];
  for (const review of written) await review.ref.update({ author: DELETED_NAME });

  const writer = db().bulkWriter();
  for (const ref of [...slots, ...received.map((snapshot) => snapshot.ref)]) {
    void writer.delete(ref).catch(() => undefined);
  }
  await writer.close();

  // The account's own data, with every subcollection (reviews, hours, CPF, Instagram token, messages, favorites...). The
  // bookings are not here: they stay.
  const own = [
    db().doc(`users/${uid}`),
    db().doc(`professionals/${uid}`),
    db().doc(`emailCodes/${uid}`),
    ...conversations,
  ];
  for (const ref of own) await db().recursiveDelete(ref);

  const bucket = getStorage().bucket();
  const prefixes = [`professionals/${uid}/`, ...conversations.map((ref) => `chats/${ref.id}/`)];
  for (const prefix of prefixes) await bucket.deleteFiles({ prefix, force: true });

  if (account) await getAuth().deleteUser(uid);

  logger.info('Account deleted', {
    by,
    uid,
    bookings: bookings.length,
    conversations: conversations.length,
    reviews: written.length,
  });
  return {
    ok: true,
    bookings: bookings.length,
    conversations: conversations.length,
  };
};

// An admin deletes an account, confirming with its e-mail
export const deleteAccount = onCall({ ...PUBLIC, secrets: [stripeKey] }, async (request) => {
  const adminUid = await requireAdmin(request.auth?.uid);
  const uid = uidOf(request.data?.uid);
  if (uid === adminUid) throw new HttpsError('failed-precondition', 'You cannot delete yourself');

  let account: { uid: string; email?: string } = { uid };
  try {
    account = await getAuth().getUser(uid);
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
  }
  if (!confirmationMatches(account, request.data?.confirm)) {
    throw new HttpsError('failed-precondition', 'The confirmation does not match the account');
  }
  return eraseAccount(uid, adminUid);
});

// Someone deletes their own account (the stores require it, in the app and on the site). The account comes from the
// login, never from the request. The login has to be recent: when it is not, the app asks for the password (or Google)
// again and tries once more; the error says so.
export const deleteMyAccount = onCall({ ...PUBLIC, secrets: [stripeKey] }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first');
  if (!isRecentLogin(request.auth?.token?.['auth_time'])) {
    throw new HttpsError('unauthenticated', 'recent-login-required');
  }
  if (!(await hit(db(), { scope: 'delete-account', key: uid, max: 5, windowSeconds: 3600 }))) {
    throw new HttpsError('resource-exhausted', 'Too many attempts, try again later');
  }

  const account = await getAuth().getUser(uid);
  if (!confirmationMatches(account, request.data?.confirm)) {
    throw new HttpsError('failed-precondition', 'The confirmation does not match the account');
  }
  return eraseAccount(uid, uid);
});
