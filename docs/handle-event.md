# The handleEvent pattern

One idempotent `handleEvent` serves both the webhook route and the catch-up from the feed. Delivery is
**at least once** and **not in order**: RevenuRat retries for 72 h, several webhooks can be in flight, and the
feed returns events the webhooks also sent. So:

1. **Newest wins, per account.** `created_at` strictly increases for each account. Apply an event only if it is
   newer than the last one applied. A duplicate or a late event then changes nothing.
2. **Credit once per purchase id.** Key value on `event.purchase.id` (RevenuRat's ledger id), never on the event id
   alone: a refund that overtakes its purchase must not be followed by a credit.
3. **Confirm delivery after the commit.** `markDelivered(purchase.id)` only once the credit is committed. It is
   idempotent: call it again on every redelivery until it succeeds. RevenuRat's refund defense tells Apple a
   consumable was delivered only after this call.
4. **Catch up from the feed** on boot and every few minutes, from the last cursor saved.

Postgres (`pg`), Speed67-style: Pro from the `pro` entitlement, gems from consumables.

```sql
CREATE TABLE pro_status (
  user_id  text PRIMARY KEY,
  active   boolean NOT NULL,
  event_at timestamptz NOT NULL            -- created_at of the newest event applied
);
CREATE TABLE purchase_credits (
  purchase_id uuid PRIMARY KEY,            -- event.purchase.id
  user_id     text NOT NULL,
  credited    boolean NOT NULL,            -- whether its value is in the balance now
  event_at    timestamptz NOT NULL
);
CREATE TABLE revenurat_feed (id int PRIMARY KEY, cursor text NOT NULL);
```

```ts
import { Pool } from "pg";
import { RevenuRatClient, type PurchaseEvent, type RevenuRatEvent } from "revenurat-server";

const db = new Pool();
export const revenurat = new RevenuRatClient({
  baseUrl: process.env.REVENURAT_URL!,
  secretKey: process.env.REVENURAT_SECRET_KEY!,
});

export async function handleEvent(event: RevenuRatEvent): Promise<void> {
  // v1 apps: `entitled` is the account's state after the event.
  if (event.type === "entitlement.updated" || event.type === "entitlement.info") {
    return syncPro(event.app_user_id, event.entitled, event.created_at);
  }
  // Every v2 event carries the account's entitlements after it.
  await syncPro(event.app_user_id, event.customer.entitlements.pro?.active === true, event.created_at);
  switch (event.type) {
    case "purchase.completed":
    case "purchase.refunded":
    case "purchase.refund_reversed":
      await syncPurchase(event);
  }
}

async function syncPro(userId: string, active: boolean, at: string) {
  await db.query(
    `INSERT INTO pro_status (user_id, active, event_at) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET active = EXCLUDED.active, event_at = EXCLUDED.event_at
      WHERE pro_status.event_at < EXCLUDED.event_at`,
    [userId, active, at],
  );
}

async function syncPurchase(event: PurchaseEvent) {
  const p = event.purchase;
  const credit = p.status === "completed"; // refunded or revoked: take the value back
  const client = await db.connect();
  let credited: boolean;
  try {
    await client.query("BEGIN");
    // Insert, then lock: two deliveries at once can't both find "no row" and both credit.
    await client.query(
      `INSERT INTO purchase_credits (purchase_id, user_id, credited, event_at)
       VALUES ($1, $2, false, '-infinity') ON CONFLICT (purchase_id) DO NOTHING`,
      [p.id, event.app_user_id],
    );
    const { rows } = await client.query(
      `SELECT credited, event_at < $2 AS newer FROM purchase_credits WHERE purchase_id = $1 FOR UPDATE`,
      [p.id, event.created_at],
    );
    credited = rows[0].credited;
    if (rows[0].newer) {
      await client.query(`UPDATE purchase_credits SET credited = $2, event_at = $3 WHERE purchase_id = $1`, [
        p.id,
        credit,
        event.created_at,
      ]);
      if (credit !== credited) {
        const gems = gemsFor(p.product_id) * p.quantity * (credit ? 1 : -1);
        await client.query(`UPDATE users SET gems = gems + $2 WHERE id = $1`, [event.app_user_id, gems]);
      }
      credited = credit;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err; // the route answers 500: RevenuRat retries
  } finally {
    client.release();
  }
  if (credited) await revenurat.markDelivered(p.id);
}

// On boot and every few minutes. Overlap with webhooks or another instance is harmless.
export async function catchUp() {
  const { rows } = await db.query(`SELECT cursor FROM revenurat_feed WHERE id = 1`);
  for await (const item of revenurat.eventsSince(rows[0]?.cursor)) {
    await handleEvent(item.payload);
    await db.query(
      `INSERT INTO revenurat_feed (id, cursor) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET cursor = EXCLUDED.cursor`,
      [item.cursor],
    );
  }
}
```

Notes:
- `gemsFor(productId)` is your price list. A refund after the gems were spent can take the balance below zero:
  clamp it or allow it, as your game decides.
- `environment` (`Production` | `Sandbox`) is on every event and purchase: decide what a Sandbox purchase is worth.
- The feed cursor is the `cursor` of a feed item, never an event id (RevenuRat answers `400 invalid_cursor`).
  The feed keeps pending events until delivered, delivered ones 30 days, dead ones 90 days.
- `eventsSince` stops with `invalid_event` at an event type this library doesn't know, without saving past it:
  update `revenurat-server`, and the next catch-up goes on from there.
