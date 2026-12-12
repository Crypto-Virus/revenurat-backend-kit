# revenurat-backend-kit

Code for your app's server to talk to **RevenuRat**; it is not a server. You install it in your own backend
(a game server, an API), and it verifies RevenuRat's webhooks, parses their events and calls RevenuRat's API.

RevenuRat is our own in-app purchase backend. It is **not RevenueCat** (the name is not a typo), and this library
does not work with RevenueCat.

TypeScript, zero runtime dependencies, Bun and Node 18+, ESM and CommonJS.

Use it when your server:
- receives RevenuRat webhooks (Pro status, gem purchases, refunds): `verifyWebhook`;
- was down, or saw webhooks die after 72 h: catch up from the feed with `eventsSince`;
- credits consumables: `markDelivered` once credited (RevenuRat's refund defense counts on it);
- reads a subscriber, grants or revokes Pro, or imports its existing subscribers once.

Devices don't use it: they talk to RevenuRat through the kit with the `pk_` key. This library takes the `sk_` key.

## Webhook route (Express)

```ts
import express from "express";
import { verifyWebhook, type RevenuRatEvent } from "revenurat-backend-kit";
import { handleEvent } from "./revenurat"; // docs/handle-event.md

const app = express();

// The raw body: the signature covers the bytes as sent. Register it before any app-wide express.json().
app.post("/api/revenurat/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  let event: RevenuRatEvent;
  try {
    event = verifyWebhook(req.body, req.headers, process.env.REVENURAT_WEBHOOK_SECRET!);
  } catch (err) {
    console.warn("revenurat webhook refused", err); // bad signature, stale, or a type this version doesn't know
    return res.sendStatus(400);
  }
  try {
    await handleEvent(event); // idempotent: delivery is at least once, in any order
    res.sendStatus(200);
  } catch (err) {
    console.error("revenurat webhook failed", event.id, err); // e.g. RevenuRat down for markDelivered
    res.sendStatus(500); // RevenuRat retries for up to 72 h; the event stays in the feed for catchUp
  }
});
```

Hono: `verifyWebhook(await c.req.text(), c.req.raw.headers, secret)`.

## API

- `verifyWebhook(rawBody, headers, secret, { toleranceSeconds = 300 })` checks `X-Signature`
  (`sha256=` + HMAC-SHA256 of `` `${X-Timestamp}.${body}` ``, constant-time) and the timestamp's age, then returns the
  typed event. Throws `RevenuRatError` with `code` `missing_signature`, `bad_signature`, `stale_timestamp` or
  `invalid_event`; a `TypeError` for an empty secret or a tolerance that isn't a number (an unset env var).
- `parseEvent(json)` types a body you already trust. `RevenuRatEvent` is a union on `type`: v1 `entitlement.updated`,
  `entitlement.info`; v2 `customer.updated` (optional `reason`: specified, not yet sent by RevenuRat), `purchase.completed`, `purchase.refunded`,
  `purchase.refund_reversed`, `subscription.transferred`. An unknown type throws, so nothing is acknowledged unread.
- `new RevenuRatClient({ baseUrl, secretKey, fetch? })`:
  - `getSubscriber(appUserId)`: `entitled`, `entitlements`, `subscription(s)`, `purchases`.
  - `eventsSince(cursor?)`: async iterator over the feed (`GET /v1/events`), paging for you. Each item's `payload`
    is the webhook body unchecked: `parseEvent` it inside your per-event error handling, so one event you can't
    handle is parked rather than stopping the catch-up. Save each item's `cursor` after it; pass it back to resume.
  - `markDelivered(purchaseId)`: idempotent.
  - `importSubscriptions(items)`: `{ app_user_id, original_transaction_id }[]`, sent 100 per request (the spec's
    `POST /v1/import`, which RevenuRat doesn't serve yet).
  - `grant(appUserId, { durationDays, productId? })`, `revoke(appUserId)`.
  - Failures throw `RevenuRatError` with RevenuRat's `status` and `code` (e.g. `invalid_cursor`, `purchase_not_found`).

How to credit exactly once and catch up after downtime: [docs/handle-event.md](docs/handle-event.md).

## Install

From GitHub, pinned to a commit:

```json
"dependencies": {
  "revenurat-backend-kit": "github:Crypto-Virus/revenurat-backend-kit#<commit sha>"
}
```

`dist/` is committed, so the install builds nothing (Bun runs no install scripts for dependencies). `import` gets
ESM, `require` a CommonJS build (for a server compiled to CommonJS): both run on Node 18+ and Bun, with one set of
types.

## Develop

```sh
nice -n 10 bun --no-env-file test
bun run typecheck && bun run build
```

Commit `dist/` with every change to `src/`: installs from GitHub run it as committed. `test/dist.test.ts` fails
while `dist/` differs from a fresh build.
