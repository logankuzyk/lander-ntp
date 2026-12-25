# Lander server

## Running the image

The server is published as `ghcr.io/logankuzyk/lander-ntp-server` for `linux/amd64`:

| Tag           | Built from                                  |
| ------------- | ------------------------------------------- |
| `latest`      | `main`                                      |
| `phase-4`     | `phase/4-accounts-and-sync`                 |
| `phase-5`     | `phase/5-paid-tier`                         |
| `sha-<short>` | Each build of these branches, by its commit |

[compose.example.yaml](compose.example.yaml) runs it behind the edge proxy on the external
`website-net` network. It publishes no port: point the proxy at `lander-server:3000`. The database
and the local dumps are on the `data` volume, at `/data`. To build it yourself, run
`docker build --file server/Dockerfile --tag lander-server .` at the repository root, then
`server/ops/smoke-test.sh lander-server` to check it.

### Environment

Put these in `.env` beside the compose file. [.env.example](.env.example) lists every name, with
development values, so do not copy it as it is.

- Required: `AUTH_SECRET` (at least 32 characters), `RESEND_API_KEY`, `MAIL_FROM` and
  `MAIL_REPLY_TO`.
- Required before launch, though the server starts without them: `R2_ACCOUNT_ID`, `R2_BUCKET`,
  `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, all four together. Without them the dumps are only
  on the same volume as the database, and the VPS itself is backed up for one day.
- Optional: `HEARTBEAT_URL`, `TRUSTED_EXTENSION_IDS`, and [the reviewers'](#the-reviewers-accounts)
  `REVIEWER_EMAIL` with `REVIEWER_CODE`, and `REVIEWER_PAID_EMAIL`.
- To sell Lander Plus: the names under [Selling](#selling), and those of [own photos](#own-photos) and
  [Google calendars](#google-calendars).
- Right by default in production: `SERVER_URL` (the server's own address,
  `https://lander.logankuzyk.com`) and `TRUST_PROXY_HEADER` (the header that holds the client
  address, `cf-connecting-ip`).
- Set by the image and the compose file, over anything in `.env`: `NODE_ENV`, `PORT`,
  `DATABASE_PATH` and `OBJECT_STORE_DIR`.

### The client address

The limit of three code requests a minute is for each client address, which the server reads from
`cf-connecting-ip` in production. **The origin must not be reachable except through Cloudflare**: a
caller that gets past it can make that header up, and then has no such limit. Allow only
[Cloudflare's ranges](https://www.cloudflare.com/ips/) at the edge proxy. A request without the
header counts under the edge proxy's own address.

### Logs

The server logs one line for each request, with its route, status and duration. No line holds an
address, an email, a code or a token: from Better Auth's messages and unexpected errors it keeps
only the fixed words and the kind of error, such as `TypeError ECONNREFUSED`. The codes that a development server prints instead of
mailing them are the one exception. The edge proxy keeps no logs for this host.

### Routes

Of Better Auth's routes only the three the extension calls are served: asking for a sign-in code,
signing in with it, and signing out. The limits of five emails an hour to one address and ninety a
day in all are applied where mail is sent, so they hold for any route added later.

### Pages

Anyone may read these, with no sign-in. They are built at start, by
[src/pages/pages.ts](src/pages/pages.ts), run no script and load nothing.

| Page       | Is                                                                                 |
| ---------- | ---------------------------------------------------------------------------------- |
| `/pricing` | What Lander Plus costs and adds. Checkout leads back here when a person gives up   |
| `/terms`   | The terms of Lander Plus                                                           |
| `/thanks`  | Where checkout and the portal lead back to, whatever the person did there          |
| `/privacy` | The privacy policy, made from [PRIVACY.md](../PRIVACY.md) when the server is built |

While `SELLING_ENABLED` is not `true`, the first two say that Lander Plus is not on sale yet, and
search engines are told to leave these three out. They always leave `/thanks` out. `/privacy` is always
there, and leads to the first two only once it is on sale. The prices, days and
limits come from [plans.ts](../src/billing/shared/plans.ts).

Every word on the pages is in [src/pages/words.ts](src/pages/words.ts), and is the owner's. Agents
write suggestions, which may merge into a phase branch with `reviewed = false`. The owner edits them
there and sets `reviewed` to `true`. Until then `npm run words:check`, at the repository root, fails,
and so does CI for a pull request into `main` and for `main` itself. A string that is changed later
sets it back to `false`.

### The sync contract

Browser sync carries the same items as the account, late and in its own order, so a device can send
a value that is old. The server is what can tell, as every device sends to it.

The items are `background`, `favourites`, `layout`, `onboarding` and `settings`, and any number of
icons, which have [rules of their own](#icons).

`GET /v1/sync` answers `{rev, tag, items: {<item>: {v, value}}, icons: [<name>], entitlement, preview}`,
or 304 when `If-None-Match` holds the current `tag`, in quotes. The tag is the revision with a part
that is new at each start of the server, so after a restart every device reads in full once, and then
the count of the entitlement's changes, so a device hears of one when no item changed. Devices keep
the tag and send it back; they never read its parts. Each `/v1` answer has the server's time
in `Date`, which devices go by where their own clock could be wrong. `GET /v1/sync/:item` answers `{v, value}` for
one item or icon, or 404 `not_found` when the account has none. `PUT /v1/sync/:item` takes `{value}` and one of these beside it:

- `edit: {id, base?, replaced?}`: a person made this change on that device. `id` is the same however
  often it is sent. `base` is the last `rev` the device had heard of when it was made. `replaced`
  has the hashes, 50 at most, of contents that were on the device for a moment and never sent.
- Nothing: the value is an arrival, which came to the device by browser sync. `over` is the hash of
  the content it came over, when that had long been in place there.
- `dryRun: true`: answer as if, and change nothing.

A hash is the SHA-256, in hex, of `content(value)` in `src/sync/shapes/content.ts`.

| Answer                               | When                                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| 200 `{changed, rev}`                 | Taken, or (`changed: false`) the account holds the same already                                                             |
| 409 `{error: 'held_before'}`         | An arrival the account has held before, or that an edit replaced. It is taken all the same when `over` is what it holds now |
| 409 `{error: 'already_taken'}`       | An edit whose `id` was taken, or whose content came as another device's arrival after `base`, and the account has moved on  |
| 409 `{error: 'older_version'}`       | The account's is of a higher `v`; `storedV` says which                                                                      |
| 404, 413, 422 with an `error`        | An item this server does not keep, one over 8,192 bytes, and a value or a mark it cannot read                               |
| 401 `signed_out`, 403 `device_limit` | No session, and a device that waits for a place                                                                             |

After `held_before` and `already_taken` the device takes the account's value. An edit is taken even
if its content was held before, as a person may go back to an old page. Onboarding merges on the
device, so it is always taken.

#### Icons

An icon is the picture a person uploaded for a Quick dial: `{v: 1, data}`, with a PNG or WebP data URL
of 6,000 characters at most. Its name is `icon:<id>`, by a random id of eight lowercase letters and
digits. It is written once and never edited, so it needs no `edit` or `over`, and nothing of it is
remembered. The list has only the names; a device asks for the ones it lacks.

| Answer to `PUT /v1/sync/icon:<id>` | When                                                                               |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| 200 `{changed, rev}`               | Taken, or (`changed: false`) it is there already                                   |
| 409 `{error: 'other_content'}`     | There is another icon under that id                                                |
| 409 `{error: 'too_many_icons'}`    | The account has 32, and its Layout names them all                                  |
| 404, 413, 422 with an `error`      | A name of another shape, more than 8,192 bytes in all, and a value that is no icon |

A device sends an icon before the Layout that names it, and stores one before that Layout. It sends
no deletion. The server removes an icon once its id has been nowhere in the text of the account's
Layout for 7 days, which it checks at each Layout save and every night; at the limit of 32 those the
Layout does not name make room first, whatever their age. It looks for the id as text, as it
interprets no Widget's options. Each icon stored or removed raises `rev`, so a device whose Layout
still names one that has gone finds out, and sends it again.

After any refusal of an icon the device lets the Layout go, and tries the icon again only once its
Layout or the account's Layout or icons have changed.

#### What is remembered

For each account and item the server keeps the hashes of the last 50 contents it held and of 50 more
that edits replaced, and the last 500 edit ids: never a content. They go with the account, and the
export leaves them out. The two tables, and the one for icons, are added at start to a database that has none, and an older
server works on beside them.

### The entitlement

What an account has paid for (Entitlement in [CONTEXT.md](../CONTEXT.md)) is worked out from its rows
each time it is asked for, by `Entitlements` in [src/entitlements.ts](src/entitlements.ts).
`GET /v1/me` has it too. `preview` beside it says whether the account is a preview account. Four tables hold
it, and all their rows go with the account:

| Table                 | Holds                                                                                |
| --------------------- | ------------------------------------------------------------------------------------ |
| `subscription`        | Each Stripe subscription as last heard of, with a status of our own. No card details |
| `entitlement_grant`   | Each complimentary plan given, with its note, and when it was revoked                |
| `account_flag`        | The `preview` mark                                                                   |
| `entitlement_account` | `rev`, the count of changes to the three above. Writing the same again adds nothing  |

Where an account has several, active comes before past due, and past due before ended. Of two active,
a subscription comes before a complimentary plan, then the later period end; of two ended, the later
end. A subscription that is not paid yet counts for nothing, and a refunded one stays ended. The
entitlement goes by the rows and never by the time: a date that passes changes nothing until a write
says so.

### The reviewers' accounts

The stores' reviewers cannot read our mail, so two addresses sign in with one fixed code,
`REVIEWER_CODE`, and are sent no email. `REVIEWER_EMAIL` is a free account and `REVIEWER_PAID_EMAIL`
one with Lander Plus. The second needs the other two names, and must be another address. With none set
there are no such accounts.

- Signing in marks the account as a preview account, and gives the paid one a complimentary plan, with
  a note. Only what is missing is given, so signing in again changes nothing.
- They never have to choose a device: when the account is full, its oldest device is signed out.
- They are never deleted for being unused.

When the server starts, it takes back the mark and the plan from accounts that the settings no longer
name. A plan taken back is a Lapse. `by_setting` in `entitlement_grant` and `account_flag` says which
ones the settings gave. What you [give by hand](#account-requests) stays, also at one of these
addresses: it takes the place of what the settings gave. What you take away by hand from an address
that is still named comes back when it next signs in.

`reviewerKind` in [src/reviewers.ts](src/reviewers.ts) is the one place that says whether an address
is a reviewer's.

### Selling

With none of these set the server starts and sells nothing. A name with nothing after it is not set.

| Name                                          | Is                                                                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `STRIPE_SECRET_KEY`                           | The secret key, or a restricted one                                                                                                    |
| `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY` | The ids of the two prices. Set the key, both prices and the webhook secret together, or none                                           |
| `STRIPE_WEBHOOK_SECRET`                       | The signing secret of the [webhook endpoint](#stripes-events). Without it no payment would be heard of                                 |
| `STRIPE_MODE`                                 | `live`, the default, or `test`. The key must be of this mode, and production is always `live`                                          |
| `SELLING_ENABLED`                             | The switch: `true` sells to everyone. When it is `false`, the default, only preview accounts can buy                                   |
| `CHECKOUT_TAX_MODE`                           | `managed_payments`, the default, has Stripe sell the plan and see to the tax. `stripe_tax` has us sell it, and Stripe work the tax out |
| `FAKE_STRIPE`                                 | `true`, in development only, uses a Stripe in memory, with no key. The switch needs a real one, so mark a preview account to buy       |

The server speaks version `2026-12-16.endive` of Stripe's API, `STRIPE_API_VERSION` in
[src/stripeGateway.ts](src/stripeGateway.ts). Give the webhook endpoint in Stripe's dashboard the same
version, and change both together. An event of another version is still taken, and logged as an error.

After setting the prices, and before turning the switch on, check them:

```bash
docker compose run --rm server npm run billing-check
```

It prints what Stripe has for both prices, the mode and the API version, and never the key. It warns
when an amount, currency or interval is not what the page says, and when a product has no tax code.

`POST /v1/billing/checkout` takes `{plan}`, `monthly` or `yearly`, and answers `{url}`, the page at
Stripe where the person pays. Asked again within the same five minutes, for the same account and
plan, it gives the same page, which closes after about half an hour. It refuses for the first of these that holds:

| Answer                    | When                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| 401 `signed_out`          | No session                                                                                 |
| 403 `device_limit`        | A device that waits for a place                                                            |
| 403 `selling_off`         | The switch is off, and it is not a preview account                                         |
| 422 `bad_plan`            | Neither of the two plans                                                                   |
| 409 `already_subscribed`  | The account has Lander Plus, complimentary and past due included. After a Lapse it may buy |
| 429 `rate_limited`        | More than ten tries in an hour by the account, failed ones included                        |
| 503 `billing_unavailable` | Stripe is not configured, or failed. The log has the kind of failure alone                 |

`POST /v1/billing/portal` takes nothing and answers `{url}`, the person's own page at Stripe, where
they cancel, change their card and see their invoices. It leads back to `/thanks`. It works whatever
the switch says, and after a Lapse too. What the page offers is set in Stripe's dashboard, under
Billing, Customer portal; until that is saved there once, Stripe refuses.

| Answer                    | When                                                                            |
| ------------------------- | ------------------------------------------------------------------------------- |
| 401 and 403               | As for checkout                                                                 |
| 404 `no_billing_profile`  | The account has never paid, though it may have a complimentary plan             |
| 429 `rate_limited`        | More than thirty tries in an hour by the account                                |
| 503 `billing_unavailable` | Stripe is not configured, or failed. It also fails for a customer deleted there |

### Stripe's events

Stripe tells the server of each payment and change at `POST /v1/stripe/webhook`. In Stripe's dashboard,
make a webhook endpoint for `https://lander.logankuzyk.com/v1/stripe/webhook` with the API version
above, tick these events and no others, and put its signing secret in `STRIPE_WEBHOOK_SECRET`.

Also in Stripe's billing settings, have a subscription **cancelled when the retries of a failed
payment end**. Left past due there, its account would stay paid for good.

The events:

| Event                           | Comes when                                                        |
| ------------------------------- | ----------------------------------------------------------------- |
| `checkout.session.completed`    | Someone has paid: the account gets Lander Plus                    |
| `customer.subscription.created` | The same, by another way                                          |
| `customer.subscription.updated` | It renews, changes plan, is set to cancel, or a payment is late   |
| `customer.subscription.deleted` | It has ended: the Lapse                                           |
| `invoice.paid`                  | A payment came in: the period moves on                            |
| `invoice.payment_failed`        | A payment failed. The account stays paid while Stripe tries again |
| `charge.refunded`               | A payment was refunded, in part or in full                        |
| `charge.dispute.closed`         | A dispute was won or lost                                         |
| `customer.deleted`              | The customer was deleted at Stripe, which ends what they had      |

An event only says which subscription to ask Stripe about. `StripeEvents` in
[src/stripeEvents.ts](src/stripeEvents.ts) has `Subscriptions` in
[src/subscriptions.ts](src/subscriptions.ts) record it as it is then, so the order they come in does not
matter. The subscription's `accountId` metadata, which Checkout sets, says whose it is; one without
it is left alone, unless it is on record. The ids of handled events are in the table `stripe_event` for 30 days.

A full refund of the payment for the period now paid for is a Lapse, and so is a dispute that was
lost, whichever period it was over. The server then has Stripe cancel the subscription at once, and
nothing that comes later undoes it. A period that credit paid for does not count as paid for here. A
partial refund, the refund of an earlier period, and a dispute that is open or won change nothing.

| Answer                    | When                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| 200 `{ok: true}`          | Done, done before, or nothing to do                                                       |
| 400 `bad_signature`       | Stripe did not sign it with this secret, or did over five minutes ago                     |
| 413 `too_large`           | More than 256 KiB                                                                         |
| 500 `internal_error`      | A step failed, or a plan still going has neither of the two prices. Stripe sends it again |
| 503 `billing_unavailable` | The key, the prices or the webhook secret is not set                                      |

Lines in the log with `"source":"stripe"` and `"level":"error"` are for the owner to act on. They have
the event's id, by which Stripe's dashboard finds it. Those of the [reconcile](#the-reconcile-with-stripe)
have the type `reconcile` and the subscription's id instead, and come again each night until it is put right:

- `An account pays for more than one`: refund the last payment of one of the two that it names, in full,
  and the server has Stripe cancel it. The owner is also emailed about it, once, at `MAIL_REPLY_TO`.
- `The email about it failed`: it is tried again at the next event of either, or the next reconcile.
- `Asking Stripe to cancel, as the account was deleted`: refund what was paid.
- `Asking Stripe to cancel, after a refund or a lost dispute`: refund what was paid since, if anything.
- `Its accountId is gone`: its metadata was removed. Put the account's id back.
- `It is over, of an unknown price and not on record`: check its price. Nothing was recorded.
- `Not deleted, as Stripe did not cancel` and `Not deleted, as Stripe is not configured`: of the type
  `delete_account`, with the subscription's id. See [deleting an account](#deleting-an-account).
- `The account is neither here nor deleted`: a restored database may have lost it. Nothing was changed.
- `The subscription is on record for another account`: its metadata was changed. Nothing was recorded.
- `Failed`: with the kind of failure. `UNKNOWN_PRICE` is a plan still going, of a price that is in
  neither setting.
- `The list of new subscriptions failed`, `The list of lost disputes failed` and `What a lost dispute was
over could not be found`: only the reconcile says these, with the kind of failure.

### The reconcile with Stripe

Every night, and whenever the owner asks, the server asks Stripe afresh about each subscription on
record that is not closed there, and records the answer as it does after an event. It then goes
through the subscriptions made at Stripe in the last 35 days, and records those that name an account of
ours and are not on record. Last, it ends the plans that a dispute was lost over, of those opened in the
last 180 days. So it makes good an event that was missed, a payment made while the
webhook was down, a refund whose cancelling failed, and a database that was restored. It leaves a
second between subscriptions. When nothing changed it writes nothing that a device would hear of.

```bash
docker compose exec server npm run reconcile-stripe
docker compose exec server npm run reconcile-stripe -- person@example.com
```

The second is for one account. It prints how many were checked, how many of them changed and how many
failed, and exits with 1 when any failed. It can run while the server does.

### Deleting an account

`DELETE /v1/account`, and `npm run delete-account` for the owner, both go through `endAccount` in
[src/accountDeletion.ts](src/accountDeletion.ts). It first has Stripe cancel, at once, every
subscription on record that is not closed there, one that is unpaid or not paid yet included. Then it
deletes the account. Nothing is refunded. An account with no such subscription is deleted without
asking Stripe.

Its [own photos](#own-photos) go with its rows, in the same step, and their files right after. When R2
fails, or does not answer within five seconds, the person still has their answer and the account is
gone: nobody can open the files any more, and the sweep of each night deletes them once R2 answers.
The log then says `Files of deleted photos are left for the next sweep`, with how many.

| Answer                    | When                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| 204                       | Deleted                                                                                     |
| 401 `signed_out`          | No session, as after the account was deleted                                                |
| 403 `device_limit`        | A device that waits for a place                                                             |
| 503 `billing_unavailable` | Stripe did not cancel one, or is not configured while there is one. **Nothing was deleted** |

After a 503 the account and its devices are as they were, and asking again carries on. If Stripe
had cancelled one of several, that one stays cancelled. When it goes on failing, the log says of which
subscription and how. `HTTP_404` means that Stripe has no such subscription in this mode.

The server remembers a deletion for 30 days only. Within them, an event or the reconcile has a
subscription that names a deleted account cancelled. After them nothing here would, and the person would go on paying. So
the cancelling before the deletion is what counts: never delete an account's rows by hand.

### Google calendars

A person with Lander Plus can connect up to five Google accounts, each of which is a Connection (see
[CONTEXT.md](../CONTEXT.md)). The server keeps the Connection and gives the page access tokens that last an
hour. The page reads the events straight from Google: **no event ever reaches this server**.

| Name                   | Is                                                                                                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`     | The id of an OAuth client in Google Cloud, of the type Web application, with `https://lander.logankuzyk.com/google/callback` as an authorised redirect URI                                                             |
| `GOOGLE_CLIENT_SECRET` | Its secret                                                                                                                                                                                                             |
| `TOKEN_ENCRYPTION_KEY` | 64 hexadecimal digits, from `openssl rand -hex 32`. To change it, put a new one before the old with a comma between. **Without the key every person has to connect again**, so keep a copy where the other secrets are |

Set all three together, or none: without them no Google account can be connected. The Google Calendar API
has to be enabled in the same project, and the consent screen has to have both scopes of
[src/googleGateway.ts](src/googleGateway.ts), which only read.

| Request                      | Answer                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/google`             | `{limit, connections: [{id, account, calendarKey, connected, created, needsReconnect}]}`. `account` is the address of the Google account, and `connected` when the person last agreed to it |
| `POST /v1/google/connect`    | `{url}`, a page of this server to open in a tab                                                                                                                                             |
| `POST /v1/google/<id>/token` | `{accessToken, expiresAt}`, with at least five minutes left. `{fresh: true}` asks for another, after Google refused the last                                                                |
| `DELETE /v1/google/<id>`     | 204                                                                                                                                                                                         |

| Refused with             | When                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| 402 `not_paid`           | The account has no Lander Plus                                                              |
| 404 `not_found`          | It has no such Connection                                                                   |
| 409 `lapsed`             | Its plan ended less than 30 days ago. `revokeAt` says when the Connections go               |
| 409 `needs_reconnect`    | Google takes the token no more: the person ended it there, or did not use it for six months |
| 429 `rate_limited`       | 30 connects an hour for an account, 300 tokens an hour for a device                         |
| 503 `google_unavailable` | It is not set up, or Google does not answer                                                 |

**Connecting** goes through two pages of [src/googleRoutes.ts](src/googleRoutes.ts). The first, at
`/google/connect`, says which Lander account the calendars are for, and leads to Google. It leaves a cookie,
and its link to Google holds a secret that is nowhere else. Without both, `/google/callback` keeps nothing.
Otherwise someone could send another person past that first page, straight to Google, and then read that
person's calendars. A link works once and for ten
minutes, and not after a restart of the server.

**What is stored**, in `google_connection`: the account, the Google account's address, and Google's refresh token,
encrypted with AES-256-GCM. So a dump gives nobody a calendar. `calendarKey` is a random secret of the Connection,
encrypted in the same way. The devices scramble the ids of Google calendars with it before they store them in the
Layout, as the id of a colleague's calendar is their address. Without the key nobody can try addresses against what
the Layout holds: not the browser's sync, and not who has a dump. The running server could. Access tokens are in memory only.

**Revoking.** A Connection that is deleted, by the person, with the account, or 30 days after a Lapse, leaves its
encrypted token in `google_revocation` until Google has revoked it: at once, or in the sweep of each night
if Google does not answer. Google revokes everything that a Google account agreed to for Lander, so while
another account here has a working Connection to the same Google account, the token is only dropped, and that one's
ends it all later. One whose key is missing waits, so put the key back. After 180 days a token is dropped, as Google ends one that was not
used for six months.

**To turn Google off for good**, delete the Connections first and let a night pass: without the settings the
server cannot ask Google to revoke, and the tokens and addresses in `google_revocation` stay for 180 days.

`npm run delete-account` leaves its Google connections to that sweep, as only the server knows whether someone
is connecting the same Google account at that moment.

Lines in the log have `"source":"google"` and the Connection's id, and never an address or a token.

### The device limit

An account may have three devices, or ten with Lander Plus. `limit` in `GET /v1/me` and
`GET /v1/devices` says which. It comes from `capabilities` in
[src/billing/shared](../src/billing/shared/capabilities.ts), so a failed payment keeps ten until the
Lapse. A device that signs in when the account is full waits, for 15 minutes at most: it can read
those two routes and sign devices out, and everything else answers 403 `device_limit`.
`GET /v1/devices` answers `{devices, limit, mustRemove, pending}`. `mustRemove` is how many devices to
sign out before the one that asks is let in, and 0 for one that does not wait.

A Lapse signs nobody out. Devices over the limit stay until they are signed out or go unused for
60 days, and a new one waits until there are fewer than three. After a change that raises the limit,
`Devices.reconcile` lets in the devices that wait, oldest first, as many as fit;
`grant-complimentary` does this too, and so does each of Stripe's events.

### Own photos

An own photo is one that a person uploaded, shown only to them (see [CONTEXT.md](../CONTEXT.md)).
`Photos` in [src/photos.ts](src/photos.ts) keeps them, and [src/photoRoutes.ts](src/photoRoutes.ts) has the routes.

| Name                                                     | Is                                                                                                                                                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PHOTOS_R2_BUCKET`                                       | A second R2 bucket, never that of the dumps. Make it private, with no public address and no lifecycle rule. **Without it own photos are off in production**, as the log says at start |
| `PHOTOS_R2_ACCESS_KEY_ID`, `PHOTOS_R2_SECRET_ACCESS_KEY` | A key of its own, with Object Read & Write for that bucket only. Set all three together, or none. The account is `R2_ACCOUNT_ID`                                                      |
| `PHOTOS_TOTAL_GB`                                        | How much all accounts together may keep, 10 by default. A GB is 1,000,000,000 bytes, as R2 counts                                                                                     |
| `PHOTOS_DIR`                                             | In development only, the directory that takes the bucket's place: `data/photos` by default                                                                                            |

An account may have 100. Only one with Lander Plus adds any; after a Lapse it can still see, move and
delete those it has. A picture may be a JPEG, PNG, WebP or AVIF of 25 MB at most, and of as many
megapixels as `megapixelLimits` in [src/sharpImages.ts](src/sharpImages.ts) has for its format: 24 for
an AVIF and 60 for the others.
What it is goes by its bytes, never by its name, and no other format reaches a decoder. HEIC is
refused with a reason of its own. A moving picture becomes its first frame. Nobody looks at the
pictures, and nothing scans them.

| Request                         | Answer                                                                                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/photos`                | `{limit, photos: [{id, width, height, bytes, focus: {x, y}, created}]}`, oldest first, or 304 for its tag                                              |
| `PUT /v1/photos?upload=<name>`  | 201 with the photo, for a body that is the picture itself. The photo keeps the name as `upload`, by which a device finds one whose answer it never got |
| `GET /v1/photos/<id>`           | The photo, as WebP                                                                                                                                     |
| `GET /v1/photos/<id>/thumbnail` | Its thumbnail                                                                                                                                          |
| `PUT /v1/photos/<id>/focus`     | 200 `{focus}`, for the point to keep in view, `{x, y}` in percent. 422 `invalid` for any other                                                         |
| `DELETE /v1/photos/<id>`        | 204                                                                                                                                                    |

A photo that is not there, or is another account's, is 404 `not_found`. All need the session, as each
`/v1` route does: a photo has no address that works without it. None may be kept by the browser
(`no-store`), as signing out has to remove them all; the extension keeps its own copies.

| An upload is refused with                            | When                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| 402 `not_paid`                                       | The account has no Lander Plus, or it has lapsed                           |
| 403 `blocked`                                        | The owner [stopped it](#account-requests) from adding any                  |
| 409 `too_many_photos`                                | It has 100                                                                 |
| 413 `too_large`                                      | More than 25 MB. It is not read to its end                                 |
| 415 `heic`, 415 `unsupported_format`                 | It is a HEIC, or none of the four formats                                  |
| 422 `broken`, 422 `too_many_pixels`, 422 `too_heavy` | It cannot be read, has too many pixels, or takes too much memory           |
| 429 `rate_limited`                                   | 200 uploads of the account in an hour. For opening files it is 3,000       |
| 503 `busy`                                           | One of the account's is on its way, or three of all accounts. Try it again |
| 503 `photos_unavailable`                             | Own photos are off, or the bucket does not answer                          |
| 507 `storage_full`                                   | All accounts together are at `PHOTOS_TOTAL_GB`                             |

**The edge proxy refuses a body over 16 KB**, except for `/v1/photos`, which has a location of its own in
the vhost that `ops/stand-up.sh --print-vhost` prints. A server that was stood up before own photos needs
that location added.

What is kept, and where:

- In the bucket, two WebP files: `<id>.webp`, 2560 pixels wide and 3840 tall at most, and
  `<id>.thumbnail.webp`, 600 wide. They are upright, in sRGB and without any metadata, so without the
  place where the photo was taken. **The original is not kept.**
- In the database, `own_photo`: the id, the account, the size, the point to keep in view and the date.
  `own_photo_block` has the accounts that may add none.
- In `own_photo_file`, the ids of photos that have files and no row: an upload under way, or a deleted
  photo whose files are still to go. It does not say whose they were, and they count in the total.

A photo is in the database only after both its files are in the bucket, and its row goes before they
do. So a failure at any step leaves files without a photo, which nobody can open, and never the other
way round. A sweep each night deletes those that are due; an upload's are due after an hour.

After a restore the two may not agree: the database is older than the bucket. The same sweep compares
them, and deletes files that no photo has and photos that lack a file. When either would be more than
half of all, the bucket or the database is more likely the wrong one, so it deletes none of those and logs
`Most files are of no photo here` or `Most photos have no file`. If the settings are right, delete them by hand.

**There is no second backup of the photos.** The dumps have only the rows. A file that is deleted from
the bucket is gone for good.

#### The process of a conversion

Each picture is converted in a process of its own, which `createProcessProcessor` in
[src/imageProcess.ts](src/imageProcess.ts) starts and which ends with it. It gets the picture through a
pipe, and nothing of the server's environment. One runs at a time, two more pictures may wait, and the
next is refused as `busy`. libvips has one thread and no cache.

The process tells the kernel to end it first when the container's memory is full. When it is killed,
crashes, takes over 60 seconds or gives no sensible answer, the picture is refused as `too_heavy` and
the server goes on. The log then says `A conversion process gave no answer`, and in `ended` how it
ended: `SIGKILL` is most often the memory. At a shutdown it is killed at once and the picture is
refused as `busy`, and it also ends when the server is gone in any other way.

This is the most memory it takes, on an Apple silicon Mac, in MB. About 45 of it is Node's own.

| Picture                                       | 60 megapixels | 24 megapixels |
| --------------------------------------------- | ------------- | ------------- |
| JPEG                                          | 121           | 103           |
| JPEG, turned by its EXIF                      | 213           | 182           |
| JPEG, progressive and turned                  | 556           | 294           |
| PNG, 8-bit, turned                            | 147           | 131           |
| PNG, 16-bit with alpha                        | 272           | 181           |
| PNG, 16-bit with alpha, turned                | 407           | 330           |
| PNG, 16-bit with alpha, interlaced and turned | 815           | 485           |
| WebP, turned                                  | 530           | 382           |
| WebP, lossless with alpha, turned             | 754           | 476           |
| AVIF, 8-bit 4:2:0                             | 1,162         | 515           |
| AVIF, 8-bit 4:4:4, turned                     | 1,393         | 622           |
| AVIF, 12-bit 4:4:4 with alpha, turned         | 2,233         | 961           |

The container has 1 GB, of which the server itself takes about 130 MB and the pictures it holds up to 75.
That leaves about 820 in the table, so nearly all that is within the limits fits. **The rarest do not, or only just**:
a 12-bit AVIF with alpha at 24 megapixels, and an interlaced 16-bit PNG with alpha at 60. One that takes too much is
refused as `too_heavy`, and the server goes on.

To see what one picture takes, and that sharp works in the container:

```bash
docker compose exec -T server npm run --silent photo-check < picture.jpg
```

### Deploy

[ops/stand-up.sh](ops/stand-up.sh) guides the owner through all of the first deploy, from DNS to
the restore test. It prints the commands for the VPS and checks the results from outside; it runs
nothing there and asks for no secret. Stop it at any stage and go on with `--from <stage>`.
`--list` shows the stages, and `--print-vhost` prints the edge proxy's vhost.

[ops/plus.sh](ops/plus.sh) guides them in the same way through turning Lander Plus on: Stripe in its
sandbox, own photos, Google calendars, checks of the running server, then Stripe with real money, and
the sale last. Each stage names its tickets and says who sees what it does. It changes nothing by itself:
it prints the commands that do, and reads the server's pages and, over ssh, the names of its settings
and never a value. It takes `--list` and `--from <stage>` too.

By hand, once, in the service's directory on the host, with `compose.example.yaml` copied there as
`compose.yaml` and `.env` written:

```bash
docker compose pull
docker compose up -d
docker compose ps # the server turns healthy within a minute
```

While the package is private, `docker login ghcr.io` first, with a token that has `read:packages`.
Until phase 4 reaches `main` there is no `latest`, so end the `image:` line with `:phase-4`.

### Update

```bash
docker compose pull
docker compose up -d
```

### Roll back

End the `image:` line in `compose.yaml` with the tag of the last good build, such as
`ghcr.io/logankuzyk/lander-ntp-server:sha-1a2b3c4`, then run `docker compose up -d`. This changes
the server only, not the database. Remove the tag to follow `latest` again.

## Nightly database dumps

The server writes a compressed SQLite snapshot nightly at 03:17 UTC. It also makes a dump at
startup when the newest available dump is more than 24 hours old. Dumps older than 30 days are
removed. Set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` together
to store dumps in Cloudflare R2. Without those values, the server uses `OBJECT_STORE_DIR`, which
defaults to `data/objects` for local runs. Set `HEARTBEAT_URL` to ping an external monitor after a
successful dump.

## What runs each night

| At        | What                                                                                                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 03:17 UTC | Accounts that are [no longer used](#accounts-that-are-no-longer-used) and icons that no Layout names are removed, and then the database is [dumped](#nightly-database-dumps)                                                                                                                                 |
| 08:41 UTC | The sweeps, one after another: the [own photos](#own-photos) and their files are compared and deleted files go, when those are on, the Connections of [Google calendars](#google-calendars) that are due are revoked, and the [reconcile with Stripe](#the-reconcile-with-stripe), when Stripe is configured |

A sweep that fails is logged with `"source":"sweeps"`, its name and the kind of error, and the others
go on. One that a restart interrupts is done the next night. A new one is registered with `Sweeps` in
[src/sweeps.ts](src/sweeps.ts), and must be safe to do twice.

### Accounts that are no longer used

An account that no device has used for 12 months is deleted before the dump, and [a reviewer's](#the-reviewers-accounts) never.
One that is paid for, by a complimentary plan too, or that has a subscription still open at Stripe is
left alone. This job never asks Stripe, so it does the same without it. Once the reconcile
has recorded that the subscription is closed, the account goes on a later night. The files of its own
photos go with the sweeps, some hours later.

## Restore a database

The commands below are for the compose setup. In a checkout, stop the server and run
`npm run restore` in `server/` with the same arguments.

1. Stop the server so no process has the database open: `docker compose stop server`.
2. Keep a copy of the current database if you may need to return to it: `lander.sqlite`, with
   `lander.sqlite-wal` and `lander.sqlite-shm` if they are there.
3. Restore to a new file on the volume and check it:

   ```bash
   docker compose run --rm server npm run restore -- latest --to /data/restored.sqlite
   ```

   Replace `latest` with a full object key such as `dumps/lander-20260131T031700Z.db.gz` to select
   a particular dump. The restore verifies SQLite integrity and removes every user recorded in
   `deleted-ids.json` before writing the destination.

4. To replace the live database, pass its exact path and add `--replace`. The restore refuses while
   the server has the database open, removes the log an unclean stop left behind, and checks the
   database again once it is in place. If that fails, the old database stays as it was.

   The restore can tell that the server has the database open even when the file is damaged. It
   cannot tell when the file is empty: it then asks for `--server-stopped`, which you add once
   `docker compose ps` shows the server is not running. Nor does it see another tool, such as a
   `sqlite3` shell, that has the file open and is idle, so close those too.

   When it says that the new database is in place but a copy could not be removed, the restore
   worked. The copy, `lander.sqlite.old-<id>`, may hold deleted accounts: remove it. An interrupted
   restore can leave one too. The server names it in its log at each start, and the next restore
   that works removes it.

   ```bash
   docker compose run --rm server npm run restore -- latest --to /data/lander.sqlite --replace
   ```

5. Start the server with `docker compose up -d` and check that `docker compose ps` shows it
   healthy, which means `/health` answers.
6. If Lander Plus is sold, run `docker compose exec server npm run reconcile-stripe`: the dump has the
   subscriptions as they were then. Run it again if it says that any failed.

A restore takes everyone's page back to the dump's. Each device reads its account in full afterwards
and takes the older page, unless it has a change of its own that was not sent yet. What was changed
since the dump is lost, on the devices too.

A restored database cannot bring a deleted [own photo](#own-photos) back, as the dumps never had the
pictures. Its row does come back when the dump is from before the deletion: the photo is listed, and
does not open, until the person deletes it again. The log says `A photo has no file`. A photo that was
added after the dump is lost: its files are still in the bucket, and nothing knows whose they are.

The separate `deleted-ids.json` object is kept outside the database so deletion records survive
restoring an older dump. Entries contain only a random user id and its deletion time and are
pruned after 30 days. The restore needs none of Stripe's settings: those accounts' subscriptions were
cancelled when they were deleted.

## Account requests

Run account tools inside the server container with the account email:

```bash
docker compose exec server npm run export-account -- person@example.com
docker compose exec server npm run delete-account -- person@example.com
```

The export prints every synced item, the icons with their pictures included, a reduced device list,
the entitlement, the preview mark, what is on record of its Stripe subscriptions, its Google accounts, and what is on
record of the own photos, without the pictures. It does not include IP addresses, authentication tokens or the note
on a complimentary plan: tell someone who asks for all that is stored about them what the note says. Add `--silent` after `npm run` to save only the export to a
file. Deletion has Stripe [cancel what is still open](#deleting-an-account), removes the account and
publishes its id to `deleted-ids.json` for restored backups. When a subscription cannot be cancelled it
says that nothing was deleted, and exits with 1: put right what the line above says, and run it again.

These give an account Lander Plus without payment, or let it see the offer while that is closed for
everyone else:

```bash
docker compose exec server npm run grant-complimentary -- person@example.com "Why, for our records"
docker compose exec server npm run revoke-complimentary -- person@example.com
docker compose exec server npm run mark-preview -- person@example.com
docker compose exec server npm run unmark-preview -- person@example.com
docker compose exec server npm run show-entitlement -- person@example.com
```

The note may be left out. Each says so when nothing changed. A revoked plan is a Lapse from that
moment. The account's devices hear of a change at their next sync read, with no restart.

These delete all of an account's [own photos](#own-photos) for good and stop it from adding more, and
let it add again:

```bash
docker compose exec server npm run delete-photos -- person@example.com
docker compose exec server npm run allow-photos -- person@example.com
```

The first asks for no confirmation. The rest of the account stays as it is, and so does what it pays.
When files could not be deleted it says of how many photos: the server tries again each night.
