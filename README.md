# revenurat-backend-kit

Code for your app's server to talk to **RevenuRat**, our own in-app purchase backend (**not RevenueCat**). A library,
not a server. TypeScript, no dependencies, Node 18+ and Bun, ESM and CommonJS.

It uses the app's secret `sk_` key. Devices never use it: they talk to RevenuRat with the `pk_` key.

## Install

Pinned to a commit, in `dependencies`:

```json
"revenurat-backend-kit": "github:Crypto-Virus/revenurat-backend-kit#<commit sha>"
```

## Webhook

`verifyWebhook` needs the raw body (the signature covers the bytes as sent): register the route before any
app-wide `express.json()`.

```ts
import express from "express";
import { verifyWebhook, type RevenuRatEvent } from "revenurat-backend-kit";
import { handleEvent } from "./revenurat"; // docs/handle-event.md

app.post("/api/revenurat/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  let event: RevenuRatEvent;
  try {
    event = verifyWebhook(req.body, req.headers, process.env.REVENURAT_WEBHOOK_SECRET!);
  } catch (err) {
    console.warn("revenurat webhook refused", err); // bad signature, stale, or an unknown event type
    return res.sendStatus(400);
  }
  try {
    await handleEvent(event); // idempotent
    res.sendStatus(200);
  } catch (err) {
    console.error("revenurat webhook failed", event.id, err);
    res.sendStatus(500); // RevenuRat retries, and the feed keeps it for catch-up
  }
});
```

Hono: `verifyWebhook(await c.req.text(), c.req.raw.headers, secret)`.

`event.type`: v1 apps get `entitlement.updated`, `entitlement.info`; v2 apps get `customer.updated`,
`purchase.completed`, `purchase.refunded`, `purchase.refund_reversed`, `subscription.transferred`, each carrying the
account's entitlements after it (`customer.entitlements`). An unknown type throws, so nothing is acknowledged unread.

## Client

```ts
import { parseEvent, RevenuRatClient } from "revenurat-backend-kit";

const revenurat = new RevenuRatClient({
  baseUrl: process.env.REVENURAT_URL!,
  secretKey: process.env.REVENURAT_SECRET_KEY!,
  timeoutMs: 5_000, // per call, to the last byte; default 10 s
});

// Catch up on boot and every few minutes, from the last saved cursor.
for await (const item of revenurat.eventsSince(savedCursor)) {
  await handleEvent(parseEvent(item.payload)); // on failure, park it and go on (docs/handle-event.md)
  savedCursor = item.cursor; // persist it; a feed cursor, never an event id
}

// After the credit for a purchase (event.purchase.id) commits. Idempotent.
await revenurat.markDelivered(purchaseId);

const subscriber = await revenurat.getSubscriber(userId); // entitled, entitlements, subscriptions, purchases
await revenurat.grant(userId, { durationDays: 30 }); // a manual grant
await revenurat.revoke(userId); // ends manual grants; 404 when there are none
await revenurat.deleteSubscriber(userId); // on account deletion; repeatable
await revenurat.recordOpen(userId); // once per user per UTC day: usage days answer Apple's refund requests
await revenurat.importSubscriptions([{ app_user_id: userId, original_transaction_id }]); // one-time App Store migration; timeoutMs per item
```

Every failure throws `RevenuRatError` with a `code`. When RevenuRat answered: its own code (`invalid_cursor`, …),
`http_<status>` or `invalid_response`, and the HTTP `status`. When it didn't: `timeout` (no full answer within
`timeoutMs`) or `network` (refused, DNS, TLS, dropped), no `status`.

## Rules

- **Keep your own Pro projection**, updated from every event, and read Pro from it.
- **Newest wins.** Delivery is at least once and in any order: apply an event to a row only if its `created_at` is
  newer than the last one applied there.
- **Credit once per purchase id** (`purchase.id`, never the event id), take refunds back (a Google partial refund
  keeps `status: "completed"` and raises `refunded_quantity`), then `markDelivered`.

Rules in full and a recipe: [docs/handle-event.md](docs/handle-event.md).

## Develop

`bun run test`, `bun run typecheck`. Commit `dist/` (`bun run build`) with every change to `src/`: installs run it as
committed.
