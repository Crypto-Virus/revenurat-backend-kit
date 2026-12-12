# handleEvent: rules and recipe

One idempotent `handleEvent` serves the webhook route and the feed catch-up. Delivery is at least once and in any
order; the feed repeats what webhooks sent.

## Rules

1. **Newest wins.** `created_at` strictly increases per account: apply an event to a row only if it is newer than
   the last one applied there.
2. **Keep your own Pro projection** from each event's entitlements (`customer.entitlements`; v1: `entitled`), and
   read Pro from it.
3. **Credit once per purchase id** (`purchase.id`, never the event id). A purchase is worth
   `value × (quantity − refunded_quantity)` while `status` is `"completed"`, else 0: store what you credited and
   apply only the difference. A Google partial refund is a `purchase.refunded` whose `status` is still `"completed"`.
4. **Take back from the account credited**, at most what it still has.
5. **`markDelivered` only after the credit commits**, and again on each redelivery until it succeeds. Never confirm
   what wasn't credited: an unknown product or a missing account throws.
6. **Sandbox** (TestFlight, App Review) reaches the same webhook: value `environment: "Sandbox"` by your own rule.
7. **Catch up from the feed** on boot and every few minutes, from the saved feed `cursor` (never an event id). Park
   an event that fails and go on; retry parked ones each run. What stays parked needs a person.

## Recipe

Postgres (`pg`): Pro from the `pro` entitlement, gems into `wallets (user_id PRIMARY KEY, gems int CHECK (gems >= 0))`.

```sql
CREATE TABLE pro_status (
  user_id     text PRIMARY KEY,
  active      boolean NOT NULL,
  environment text,
  expires_at  timestamptz,
  event_at    timestamptz NOT NULL      -- created_at of the newest event applied
);
CREATE TABLE purchase_credits (
  purchase_id uuid PRIMARY KEY,
  user_id     text NOT NULL,            -- the account credited
  credited    boolean NOT NULL,         -- the newest event applied says completed
  gems        integer NOT NULL DEFAULT 0, -- what this purchase still counts on the account
  event_at    timestamptz NOT NULL
);
CREATE TABLE revenurat_feed (id int PRIMARY KEY, cursor text NOT NULL);
CREATE TABLE revenurat_parked (event_id text PRIMARY KEY, payload jsonb NOT NULL, error text NOT NULL);
```

```ts
import { Pool, type PoolClient } from "pg";
import { parseEvent, RevenuRatClient, type Purchase, type PurchaseEvent, type RevenuRatEvent } from "revenurat-backend-kit";

const db = new Pool();
const revenurat = new RevenuRatClient({ baseUrl: process.env.REVENURAT_URL!, secretKey: process.env.REVENURAT_SECRET_KEY! });

/** Every one-time product (0 if it gives no gems). An unknown one throws, so it is never confirmed. */
const GEMS: Record<string, number> = { gems_500: 500, gems_1200: 1200 };
/** Your Sandbox rule, e.g. listed testers. */
const sandboxPays = (userId: string): boolean => false;

export async function handleEvent(event: RevenuRatEvent): Promise<void> {
  if (event.type === "entitlement.updated" || event.type === "entitlement.info") {
    return syncPro(event, event.entitled, event.environment, event.subscription?.expires_at || null); // v1
  }
  const pro = event.customer.entitlements.pro;
  await syncPro(event, pro?.active === true, pro?.environment, pro?.expires_at ?? null);
  if (event.type === "purchase.completed" || event.type === "purchase.refunded" || event.type === "purchase.refund_reversed") {
    await syncPurchase(event);
  }
}

async function syncPro(event: RevenuRatEvent, active: boolean, environment: string | undefined, expiresAt: string | null) {
  await db.query(
    `INSERT INTO pro_status (user_id, active, environment, expires_at, event_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET active = EXCLUDED.active, environment = EXCLUDED.environment,
       expires_at = EXCLUDED.expires_at, event_at = EXCLUDED.event_at
      WHERE pro_status.event_at < EXCLUDED.event_at`,
    [event.app_user_id, active, environment ?? null, expiresAt, event.created_at],
  );
}

async function syncPurchase(event: PurchaseEvent) {
  const p = event.purchase;
  const client = await db.connect();
  let credited: boolean;
  try {
    await client.query("BEGIN");
    // Insert, then lock: two deliveries at once can't both credit.
    await client.query(
      `INSERT INTO purchase_credits (purchase_id, user_id, credited, event_at) VALUES ($1, $2, false, '-infinity')
       ON CONFLICT (purchase_id) DO NOTHING`,
      [p.id, event.app_user_id],
    );
    const { rows } = await client.query(
      `SELECT user_id, credited, gems, event_at < $2 AS newer FROM purchase_credits WHERE purchase_id = $1 FOR UPDATE`,
      [p.id, event.created_at],
    );
    const row = rows[0];
    credited = row.credited;
    if (row.newer) {
      credited = p.status === "completed";
      const worth = credited ? gemsOf(p, row.user_id) : 0;
      const moved = await moveGems(client, row.user_id, worth - row.gems);
      await client.query(
        `UPDATE purchase_credits SET credited = $2, gems = gems + $3, event_at = $4 WHERE purchase_id = $1`,
        [p.id, credited, moved, event.created_at],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  if (credited) await revenurat.markDelivered(p.id);
}

/** What the purchase is worth now: refunded units (a Google partial refund) don't count. */
function gemsOf(p: Purchase, userId: string): number {
  const each = GEMS[p.product_id];
  if (each === undefined) throw new Error(`revenurat: no gem value for ${p.product_id}`);
  if (p.environment !== "Production" && !sandboxPays(userId)) return 0;
  const refunded = (p as Purchase & { refunded_quantity?: number }).refunded_quantity ?? 0; // not in the Purchase type
  return each * (p.quantity - refunded);
}

/** Adds `change` gems; a take-back stops at what is left. Returns the change made. */
async function moveGems(client: PoolClient, userId: string, change: number): Promise<number> {
  if (change === 0) return 0;
  const { rows } = await client.query(`SELECT gems FROM wallets WHERE user_id = $1 FOR UPDATE`, [userId]);
  if (!rows[0]) {
    if (change > 0) throw new Error(`revenurat: no account ${userId} to credit`);
    return 0;
  }
  const made = Math.max(change, -rows[0].gems);
  await client.query(`UPDATE wallets SET gems = gems + $2 WHERE user_id = $1`, [userId, made]);
  return made;
}

/** On boot and every few minutes. Overlap with webhooks or another instance is harmless. */
export async function catchUp() {
  const parked = await db.query(`SELECT event_id, payload FROM revenurat_parked`);
  for (const p of parked.rows) {
    if (await tryHandle(p.event_id, p.payload)) await db.query(`DELETE FROM revenurat_parked WHERE event_id = $1`, [p.event_id]);
  }
  const { rows } = await db.query(`SELECT cursor FROM revenurat_feed WHERE id = 1`);
  for await (const item of revenurat.eventsSince(rows[0]?.cursor)) {
    await tryHandle(item.id, item.payload);
    await db.query(
      `INSERT INTO revenurat_feed (id, cursor) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET cursor = EXCLUDED.cursor`,
      [item.cursor],
    );
  }
}

/** Parks a failing event so it never holds back later ones. */
async function tryHandle(eventId: string, payload: unknown): Promise<boolean> {
  try {
    await handleEvent(parseEvent(payload));
    return true;
  } catch (err) {
    console.error("revenurat: event parked", eventId, err);
    await db.query(
      `INSERT INTO revenurat_parked (event_id, payload, error) VALUES ($1, $2, $3)
       ON CONFLICT (event_id) DO UPDATE SET error = EXCLUDED.error`,
      [eventId, JSON.stringify(payload), String(err)],
    );
    return false;
  }
}
```
