# Architecture

How the code is organized and the reasons for the choices that are not obvious.

## Layout

```
src/app/
  pages/        one folder per routed screen (login, booking, pro-profile, ...)
  components/   pieces shared by screens (photo viewer, date range picker, spinner, ...)
  services/     Firebase access and app-wide state (Auth, Bookings, Professionals, Messages, ...)
  models/       types, plus converters.ts (Firestore documents -> models)
  guards/       route guards (admin, client, pro)
  utils/        pure helpers (cpf, money, phone, slots, ...), log, PATHS, form validators
shared/         domain.ts: what the app and the Cloud Functions both have to agree on
functions/      Cloud Functions (Node 22): e-mails, triggers, rate limits
e2e/            Playwright tests and their seed
rules-tests/    Firestore / Storage rules tests (emulator)
```

## Decisions

**Standalone, zoneless Angular with Signals.** No NgModules, no zone.js. State lives in signals. Services that are
only shared state stay plain services with signals (`Auth`, `Bookings`, `Messages`). A NgRx SignalStore is used
where a screen has real state with rules: `SearchStore` (text, filters, recents, results) and
`BookingFlowStore` (month, day, time, free times). Not classic NgRx: there is no need for actions and effects.

**Pure logic outside the components.** Anything that can be a function of its input is one, with its own spec:
`search-filter.ts` (filtering and sorting), `slots.ts`, `service-draft.ts`, `profile-form.ts`. Components call
them. Big screens are split in components with one job (`ServicesEditor`, `AvailabilityEditor`, `AddressField`
inside `pro-profile`).

**Pages never touch Firestore.** Reads and writes go through services (`Users`, `ProfessionalAccounts`,
`Professionals`, `Bookings`, ...). `models/converters.ts` is the only place where a document is trusted to have
the shape of a model. Collection names come from `COLLECTIONS` in `shared/domain.ts`.

**The security rules are the real backend.** The client talks to Firestore directly, so
[firestore.rules](../firestore.rules) validate what is written: the shape and sizes of bookings and messages,
the professional of a booking being real and approved, and a time slot (`busy/{slot}`) only being created together
with a booking that lists it (`getAfter`). Slots can only be created once, which is what stops double bookings.
Rules are tested in the emulator (`rules-tests/`).

**What cannot be checked in the rules is checked by a Cloud Function.** `onBookingCreated` recomputes the prices
and duration from the professional's services and rejects (cancels, frees the slots, tells the client) a booking
for services that do not exist. The callables that send e-mail (`sendPasswordReset`, `sendVerificationCode`,
`verifyEmailCode`) are rate limited per e-mail and per IP (`functions/src/rate-limit.ts`) and count code guesses
in a transaction.

**One copy of what the app and the functions share.** `shared/domain.ts` is the file that is edited. The
Cloud Functions are built from `functions/` alone, so they get a copy (`npm run sync:shared`), and a test fails
when the copy is old.

**Texts and languages.** Angular i18n with one build per language (`/`, `/en`, `/es`). Portuguese is the source:
write `$localize` in code and `i18n` in templates. A text that depends on state (an `aria-label` with a name) goes
in `utils/texts.ts` (`T`): an interpolated `aria-label="... {{ x }}"` on an `<a>` is silently dropped by Angular.
Translations are added by hand to `src/locale/messages.en.xlf` and `messages.es.xlf`; the build prints the id of a
message that has none, and the placeholder names in the translation must match the source.

**Deleting an account.** The stores require that people can delete their own account, in the app and on a page of the site. The
callable `deleteMyAccount` (`functions/src/accounts.ts`) does it: the account is the one of the login, the login has to be recent
(`auth_time` under 5 minutes, else it answers `unauthenticated` / `recent-login-required` and the client asks for the password
again), the person confirms by typing their e-mail, and it is limited to 5 tries an hour. An admin account is not deleted, and a
booking with a payment still open blocks it. `deleteAccount` (admin) uses the same `eraseAccount`. What goes: the profile, the
messages and their files, favorites, the Stripe customer, the Pro subscription and the login. What stays, without personal data
(name, address and notes become "Conta excluída"): the bookings (the ones still going to happen are cancelled, which tells the
other side) and the reviews, so the other side keeps its history and the payments are kept for the law. The public page `/excluir-conta` (which the stores ask
for; nothing on the site links to it, on purpose: the button is only in the app) explains it and, signed in, does it: `pages/delete-account` asks for the e-mail and for the
password (or the Google window) again, then calls `deleteMyAccount`. It is rendered in the browser, not at build time, because it
depends on the user. The mobile app has the same screen.

**Profiles made by an admin.** `/admin/perfis` lists the drafts an admin made for professionals who have no account, and
`/admin/perfis/:id` edits one (`services/professional-drafts.ts`). A draft is `professionalDrafts/{id}`, which only admins
read (`firestore.rules`; its photos are in `professionalDrafts/{id}/` of Storage, also admin only), so it is never in the
catalog. No e-mail is sent: the admin makes an invite link and sends it by hand (WhatsApp, Instagram). The Cloud Functions in
`functions/src/claim.ts` do the rest: `createProfessionalInvite` (admin) saves the hash of a one-use token and returns the link
(shown once; asking again makes a new token and the old link stops working), `professionalInviteInfo` tells the invite page who
it is for, and `claimProfessionalDraft` (the page `/convite/:draftId/:token`) checks the token, copies the draft and its photos
to `professionals/{uid}` and deletes the draft. The draft's e-mail is optional: with one, only that account can claim it;
without one, whoever has the link can. The document id has to be the uid, so the claim copies instead of keeping the draft id.
The new profile is approved but not published until the professional completes it (CPF, hours, services). The mobile app has
the same screens.

**Where a professional works.** `Professional.areas` is a list of `{ state, city }` (`models/service-areas.ts`). At least one is
needed to publish a profile (`missingFields`). The cities of the 27 states (IBGE, 5,571 municipalities) are in `models/cities.ts`,
which is big and only loaded when a state is chosen (`ServiceAreasField`, a dynamic import: keep it out of the main bundle).
Confirming an address adds its city and state by itself (`areaFromAddress` reads the end of the address Google writes: "...,
Rio de Janeiro - RJ, 22250-040"); more can be added by hand. A profile saved before this existed has no `areas` and counts as Rio de
Janeiro (`areasOf`), so nothing had to be migrated; it is saved with the first edit of the profile. Admin drafts carry `areas` too
and `claim.ts` copies them. The search has a city filter (`Filters.area`, a key like `RJ|Rio de Janeiro`) that offers only the
cities where a published professional works (`areasWith`), and the text search finds a city too. A client sees one city at a
time: `ClientCity` gives the key (`clientAreaKey`: the city the client chose, else the one of the position by reverse geocoding,
else the city with the most professionals) and `ClientCity.published`, which the home, the search and the map list instead of
`Professionals.published`. The city is not a filter (there is no "all cities"): choosing one in the filter sheet is remembered
in `localStorage`. The mobile app has the same field and city (`contexts/client-city.tsx`).

**More than one address.** Who works at an address has the first one in `address`/`position` (nothing was migrated) and the others in `moreAddresses` (`utils/work-places`: only addresses chosen from the suggestions are saved). The page of the professional and the booking list all of them; the card, the pin of the map, the distance and the neighborhood filter use the closest or any of them. A booking does not record which address it is for.

**Errors.** Log with `log.error(message, error)` (`utils/log.ts`), never `console`. `AppErrorHandler` logs what
nobody caught and tells the user once every 10 seconds. A sink can be plugged in with `setLogSink` for an error
tracker.

**Logs in the Cloud Functions.** They use `firebase-functions/logger` with fields (`logger.error('Resend failed',
{ error, subject })`), so Cloud Logging can filter and alert on them, instead of `console.*` with text.

**Forms.** Reactive forms with validators from `utils/form-validators.ts` for forms that validate (login, signup,
password). Plain `ngModel` is fine for loose fields (search box, chat).

**Accessibility is checked, not hoped for.** The template accessibility rules of ESLint are errors, and an axe
scan runs in the e2e tests on the main screens. Dialogs use the `appDialog` directive (focus in, Tab trapped,
Escape closes, focus restored).

## Payment screen (test environment only)

In the test environment, "Finalizar" on the booking screen opens a payment screen (`pages/checkout`, route
`/profissionais/:id/pagamento`) and the booking is only created by "Pagar agora". The payment is **simulated**:
nothing is charged and the booking is still created with `paymentStatus: 'pending'` (the rules only accept that).
Production keeps booking straight away. The switch is `features.checkout` in the environment files (on in `dev`
and `e2e`, off in production, and a unit test fails if production turns on); `utils/features.ts` reads it. The
booking screen builds the request (`booking-request.ts`), leaves it in `CheckoutDraft` (memory only) and goes to
the payment screen; `checkoutGuard` sends back anyone who comes without a chosen booking, and everyone where the
feature is off. The e2e build lets a test turn it off with `localStorage['e2e-checkout'] = 'off'`, so both ways of
booking are tested.

With a Stripe key configured the payment is real (in Stripe's test mode): the client saves a card on the cards
screen (`pages/cards`, Stripe's own form), "Pagar agora" puts a hold on it, and the booking carries the hold's id.
The Cloud Functions take the money when the professional accepts and release or refund it otherwise; the amount is
always worked out on the server. `services/payments.types.ts` is the interface, with `StripePayments` (callables
and Stripe.js) and `FakePayments` (the e2e build: cards in the browser). The server side is `functions/src/
payments.ts` (all the logic, tested with an in-memory Stripe), `payments-api.ts` (the callables) and the two
booking triggers. Setup, test cards and limits: [stripe.md](stripe.md). Until the key is filled in, the screen
keeps the simulated payment. The mobile app has no payment in any environment: its bookings say `source: 'mobile'`
(`firestore.rules` accepts `web` or `mobile`) and `onBookingCreated` does not ask them for the hold
(`needsPayment` in `payments.ts`). A discount line like the one in the design is left for later.

## Styles

Component styles are SCSS (scoped). What is shared lives in two places:

- **Tokens** are CSS variables in `:root` of `src/styles.scss`. `--primary`, `--text`, `--muted` and `--on-primary`
  (the letters on a `--primary` background) are the theme: the professional area (`body.pro-theme`) swaps them. The
  fixed tokens (`--brand`, `--brand-dark`, `--accent-text`, `--ink`, `--gray`, `--danger*`, `--border*`, `--surface`, `--divider`, `--success`,
  `--warning`, `--disabled`, `--shadow-card`, `--radius`, `--radius-pill`) are never changed by a theme. The palette comes from the logo: slate blue `#46586d` (`--primary`, `--brand`), copper `#a87558` (`--accent`, for fills and icons; `--accent-text` is the darker copper for letters, which has the contrast text needs) and a cool tint of the blue for `--primary-light`.
- **The professional theme only sets variables.** `body.pro-theme` sets the ones above plus a few the components read
  with a fallback to their own look (`--line`, `--card-bg`, `--bubble-bg`, `--tabbar-bg`, `--error-fg`...), as in
  `border-bottom: 1px solid var(--line, var(--border-soft))`. A component that must look different there reads such
  a variable; it is never overridden by class name. Text that sits on the blue background uses `--brand` (not `--primary`, which
  is white there), and a button's letters use `--on-primary`.
- **Mixins** are in `src/styles/_breakpoints.scss` (`desktop`, `reduced-motion`). Use them with
  `@use` with the relative path to `src/styles/breakpoints` (for example `@use '../../../styles/breakpoints' as *;`). The path is relative on purpose: Angular, Storybook and Stylelint all resolve it, which a configured include path would not do.
- **Patterns** are mixins for blocks that several screens repeated as they were, in `src/styles/_patterns.scss`
  (`page-column`, `solid-button`, `danger-outline-button`, `icon-size`, `cover-image`, `selected`, `heart-button`,
  `back-button`). Before copying a block between two styles, check there or add a mixin.

Do not write a hex color that has a token, nor `@media (min-width: 1024px)`, by hand. A new repeated value is a new
token in `src/styles.scss`. `!important` is not used.

`npm run lint:styles` (Stylelint, also in the CI) enforces this: it rejects a new hex color in a component style, a
`min-width` media query written by hand and any `!important`. `.stylelintrc.json` lists the one-off colors that already
existed (they are allowed as they are); a color used again should become a token in `src/styles.scss` instead of
being added to that list. `src/styles.scss` and `src/styles/_breakpoints.scss` are exempt.

## SEO

The app renders in the browser, so a search engine reads what the app writes into the head after it starts, plus
what `src/index.html` already has (description, Open Graph, an image). Only the Portuguese site is for search engines.

- **`Seo` service** (`src/app/services/seo.ts`): sets the title, the description, the preview of the link (Open Graph
  and Twitter), the canonical address, `robots` and the structured data (JSON-LD). Each route says what it is in
  `data.seo` (`app.routes.ts`); a route that says nothing is `noindex`. The page of a professional is `dynamic`: it
  sets its own tags when the catalog is loaded (`pages/professional`), with the helpers of `utils/seo.ts`.
- **A new public page:** add `data: seo({ title, description, path })` to its route. A page with accounts or bookings
  gets `noindex: true`, and its path goes in `PRIVATE` of `scripts/seo-files.cjs`.
- **Environments:** `siteUrl` and `indexable` are in `src/environments`. The test site is not indexable.
- **`robots.txt` and `sitemap.xml`** are written after the production build (`scripts/seo-files.cjs`, called by
  `scripts/netlify-build.cjs` on `main`); the sitemap lists the professionals that are published and visible, read
  from the public catalog. `npm run test:scripts` tests them. The test site writes a `robots.txt` that blocks everything.
- **`/en` and `/es`** answer with `X-Robots-Tag: noindex` (`netlify.toml`).
- **Links:** a card on the home links to the professional with a real `<a href>`: a search engine follows an address,
  not the click on an element.
- **Prerender:** the home, the terms and the privacy policy are written as HTML at build time
  (`app.routes.server.ts`, `outputMode: 'static'` in the `production` and `dev` builds only), so a crawler receives
  their text, title and structured data before any script runs; the app takes the page over with hydration. Every other
  route (the map, the accounts, the page of a professional) starts from `index.csr.html`, the empty shell, which is what
  `netlify.toml` serves for any address that is not a file. The build runs the app in Node: use `DOCUMENT` and
  `isPlatformBrowser`, not `document` and `window`, in what these pages touch, and do not read Firebase while
  prerendering (see `Professionals`). `npm run check:seo` (in the CI) opens the build and checks the HTML of these pages.
  The `e2e` and `development` builds are not prerendered.
- **Not done yet:** the page of each professional is not prerendered (the catalog is read in the browser), so the
  previews of WhatsApp and Instagram show the default title and image for them. It needs the professionals read at
  build time and a new build when one is approved.

## Storybook

`npm run storybook` shows the shared components of `src/app/components/` (spinner, toast, chips row, carousel
arrows, date range picker, photo viewer, photo positioner, place suggestions, service sheet, location prompt),
each with its states (empty, loading, long text, selected...). The stories sit next to the component
(`*.stories.ts`); the data they need is in `components/story-assets.ts`, so they need no Firebase or network. The
toolbar switches between the light look of the clients and the blue look of the professional area. Only shared
components have stories: the pages depend on Firebase and the router.

`npm run build-storybook` writes the static site to `storybook-static/` (git ignores it), and
`npm run test:storybook` opens **every** story in it and runs axe, so a new story is tested without touching the
test, and CI fails when a component is not accessible. The first run of this test found real problems in the
address suggestions list, the photos of the service sheet and the toast. Texts in the stories are in Portuguese
(the source language of the app); translations are not loaded.

## Tests

| What                                 | Where              | Runs in                  |
| ------------------------------------ | ------------------ | ------------------------ |
| Pure logic, stores, services, guards | `src/**/*.spec.ts` | `npm test` (jsdom)       |
| Security rules                       | `rules-tests/`     | `npm run test:rules`     |
| Cloud Functions logic                | `functions/tests/` | `npm run test:functions` |
| Whole app on the emulators           | `e2e/`             | `npm run e2e`            |

The e2e build uses `src/environments/environment.e2e.ts`, which connects to the emulators and has no Google Maps
key (so the map and the address search are not part of the e2e tests). `e2e/support/seed.ts` resets the emulators
and creates two professionals, two clients and an admin.

When you refactor a screen without changing how it looks, compare screenshots before and after
(`expect(page).toHaveScreenshot()` with `maxDiffPixels: 0`); it caught real mistakes during the `pro-profile` split.

## Things that live outside the repository

- Firestore: a **TTL policy on `rateLimits.expiresAt`** (Firebase console), or the counters are never deleted.
- **Decided not to do, for now** (2026-10-26): an error tracker for the browser (`setLogSink` in `utils/log.ts` is
  where it would plug in; it needs an account and a DSN, and the errors would leave the app) and Firebase **App
  Check** (needs a reCAPTCHA provider in the console, a rollout in monitor mode first, and `enforceAppCheck` on the
  callables). The rate limits and the security rules cover the main risks. Reconsider the tracker when usage grows and
  App Check if there are signs of abuse.
- Google Maps key referrers and the Resend secret are configured per project: see [ambientes.md](ambientes.md).
