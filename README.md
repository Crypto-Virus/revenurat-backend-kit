# revenurat-server

For app servers (game backends) that consume **RevenuRat**, the owner's own purchase backend (not RevenueCat).
TypeScript, zero runtime dependencies, Bun and Node 18+, ESM.

Use it when your server:
- receives RevenuRat webhooks (Pro status, gem purchases, refunds): `verifyWebhook`;
- was down, or saw webhooks die after 72 h: catch up from the feed with `eventsSince`;
- credits consumables: `markDelivered` once credited (RevenuRat's refund defense counts on it);
- reads a subscriber, grants or revokes Pro, or imports its existing subscribers once.

Devices don't use it: they talk to RevenuRat through the kit with the `pk_` key. This library takes the `sk_` key.

## Webhook route (Express)

```ts
import express from "express";
import { RevenuRatError, verifyWebhook } from "revenurat-server";
import { handleEvent } from "./revenurat"; // docs/handle-event.md

const app = express();

// The raw body: the signature covers the bytes as sent. Register it before any app-wide express.json().
app.post("/api/revenurat/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  try {
    const event = verifyWebhook(req.body, req.headers, process.env.REVENURAT_WEBHOOK_SECRET!);
    await handleEvent(event); // idempotent: delivery is at least once, in any order
    res.sendStatus(200);
  } catch (err) {
    // Any non-2xx: RevenuRat retries for up to 72 h, and the event stays in the feed.
    if (err instanceof RevenuRatError) return res.status(400).json({ error: err.code });
    console.error("revenurat webhook failed", err);
    res.sendStatus(500);
  }
});
```

Hono: `verifyWebhook(await c.req.text(), c.req.raw.headers, secret)`.

## API

- `verifyWebhook(rawBody, headers, secret, { toleranceSeconds = 300 })` checks `X-Signature`
  (`sha256=` + HMAC-SHA256 of `` `${X-Timestamp}.${body}` ``, constant-time) and the timestamp's age, then returns the
  typed event. Throws `RevenuRatError` with `code` `missing_signature`, `bad_signature`, `stale_timestamp` or
  `invalid_event`.
- `parseEvent(json)` types a body you already trust. `RevenuRatEvent` is a union on `type`: v1 `entitlement.updated`,
  `entitlement.info`; v2 `customer.updated` (optional `reason`: specified, not yet sent by RevenuRat), `purchase.completed`, `purchase.refunded`,
  `purchase.refund_reversed`, `subscription.transferred`. An unknown type throws, so nothing is acknowledged unread.
- `new RevenuRatClient({ baseUrl, secretKey, fetch? })`:
  - `getSubscriber(appUserId)`: `entitled`, `entitlements`, `subscription(s)`, `purchases`.
  - `eventsSince(cursor?)`: async iterator over the feed (`GET /v1/events`), paging for you. Save each item's
    `cursor` after handling it; pass it back to resume.
  - `markDelivered(purchaseId)`: idempotent.
  - `importSubscriptions(items)`: `{ app_user_id, original_transaction_id }[]`, sent 100 per request.
  - `grant(appUserId, { durationDays, productId? })`, `revoke(appUserId)`.
  - Failures throw `RevenuRatError` with RevenuRat's `status` and `code` (e.g. `invalid_cursor`, `purchase_not_found`).

How to credit exactly once and catch up after downtime: [docs/handle-event.md](docs/handle-event.md).

## Install and develop

Not published: depend on it by path, e.g. `"revenurat-server": "file:../revenurat-server"`. Bun reads `src/`
directly; Node needs `bun run build` (to `dist/`) first.

```sh
bun install
nice -n 10 bun --no-env-file test
bun run typecheck && bun run build
```
