# The handleEvent pattern

One idempotent `handleEvent` serves both the webhook route and the catch-up from the feed. Delivery is
**at least once** and **not in order**: RevenuRat retries for 72 h, several webhooks can be in flight, and the
feed returns events the webhooks also sent. So:

1. **Newest wins.** `created_at` strictly increases for each account. Apply an event to a row only if it is
   newer than the last one applied there. A duplicate or a late event then changes nothing, so order never matters.
2. **Credit once per purchase id.** Key value on `event.purchase.id` (RevenuRat's ledger id), never on the event id
   alone: a refund that overtakes its purchase must not be followed by a credit. A refund takes back from the
   account that was credited, and never more than it still has.
3. **Confirm delivery only for a committed credit.** `markDelivered(purchase.id)` after the commit, and never when
   nothing was credited: RevenuRat's refund defense then tells Apple the consumable was delivered. It is idempotent:
   call it again on every redelivery until it succeeds.
4. **Sandbox is free to buy.** TestFlight and App Review purchases reach the same webhook. Store `environment` and
   value Sandbox with your own rule.
5. **Catch up from the feed** on boot and every few minutes, from the last cursor saved. An event that fails is
   parked, not a wall in front of every later event of every account.

Postgres (`pg`), with Speed67's tables (`users`, and `wallets` created lazily with `CHECK (gems >= 0)`): Pro from the
`pro` entitlement, gems from one-time purchases.

```sql
CREATE TABLE pro_status (                    -- Speed67's stipend and coin bonus read it
  user_id     text PRIMARY KEY,
  active      boolean NOT NULL,
  environment text,                          -- value it with your Sandbox rule (Speed67: proValueActive)
  store       text,
  product_id  text,
  expires_at  timestamptz,
  event_id    text NOT NULL,
  event_at    timestamptz NOT NULL           -- created_at of the newest event applied
);
CREATE TABLE purchase_credits (
  purchase_id uuid PRIMARY KEY,              -- event.purchase.id
  user_id     text NOT NULL,                 -- the account credited: a refund takes back from it
  credited    boolean NOT NULL,              -- the newest event applied says completed
  gems        integer NOT NULL DEFAULT 0,    -- of this purchase, still counted to the account (spent or not)
  event_at    timestamptz NOT NULL
);
CREATE TABLE revenurat_feed (id int PRIMARY KEY, cursor text NOT NULL);
CREATE TABLE revenurat_parked (event_id text PRIMARY KEY, payload jsonb NOT NULL, error text NOT NULL);
```

```ts
import { Pool, type PoolClient } from "pg";
import { parseEvent, RevenuRatClient, type Purchase, type PurchaseEvent, type RevenuRatEvent } from "revenurat-backend-kit";
import { sandboxFullValue } from "./pro/policy"; // Speed67: APPLE_SANDBOX_VALUE, APPLE_SANDBOX_VALUE_USERS

const db = new Pool();
export const revenurat = new RevenuRatClient({
  baseUrl: process.env.REVENURAT_URL!,
  secretKey: process.env.REVENURAT_SECRET_KEY!,
});

/** Gems per one-time product. List every one (0 if it gives none): an unknown one throws, so it is never confirmed. */
const GEMS: Record<string, number> = { speed67_gems_500: 500, speed67_gems_1200: 1200 };

export async function handleEvent(event: RevenuRatEvent): Promise<void> {
  if (event.type === "entitlement.updated" || event.type === "entitlement.info") {
    // v1 apps: `entitled` is the account's state after the event; they get no purchase events.
    const s = event.subscription;
    return syncPro(event, event.entitled, { environment: event.environment, product_id: s?.product_id, expires_at: s?.expires_at || null });
  }
  // Every v2 event carries the account's entitlements after it.
  const pro = event.customer.entitlements.pro;
  await syncPro(event, pro?.active === true, pro ?? {});
  if (event.type === "purchase.completed" || event.type === "purchase.refunded" || event.type === "purchase.refund_reversed") {
    await syncPurchase(event);
  }
}

async function syncPro(
  event: RevenuRatEvent,
  active: boolean,
  pro: { environment?: string; store?: string; product_id?: string; expires_at?: string | null },
) {
  await db.query(
    `INSERT INTO pro_status (user_id, active, environment, store, product_id, expires_at, event_id, event_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (user_id) DO UPDATE SET active = EXCLUDED.active, environment = EXCLUDED.environment,
       store = EXCLUDED.store, product_id = EXCLUDED.product_id, expires_at = EXCLUDED.expires_at,
       event_id = EXCLUDED.event_id, event_at = EXCLUDED.event_at
      WHERE pro_status.event_at < EXCLUDED.event_at`,
    [event.app_user_id, active, pro.environment ?? null, pro.store ?? null, pro.product_id ?? null, pro.expires_at ?? null, event.id, event.created_at],
  );
}

async function syncPurchase(event: PurchaseEvent) {
  const p = event.purchase;
  const credit = p.status === "completed"; // refunded or revoked: take it back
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
      `SELECT user_id, credited, gems, event_at < $2 AS newer FROM purchase_credits WHERE purchase_id = $1 FOR UPDATE`,
      [p.id, event.created_at],
    );
    const row = rows[0];
    credited = row.credited;
    if (row.newer) {
      // row.user_id, not event.app_user_id: a restore can move a non-consumable without a purchase event,
      // and its refund then goes to the new owner, who was never credited.
      const moved = await moveGems(client, row.user_id, (credit ? gemsOf(p, row.user_id) : 0) - row.gems);
      await client.query(`UPDATE purchase_credits SET credited = $2, gems = gems + $3, event_at = $4 WHERE purchase_id = $1`, [
        p.id,
        credit,
        moved,
        event.created_at,
      ]);
      credited = credit;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err; // nothing credited, nothing confirmed: RevenuRat retries, and catchUp parks it
  } finally {
    client.release();
  }
  if (credited) await revenurat.markDelivered(p.id);
}

/** Sandbox (TestFlight, App Review) pays nothing: full value only where your rule says (Speed67: listed testers). */
function gemsOf(p: Purchase, userId: string): number {
  const each = GEMS[p.product_id];
  if (each === undefined) throw new Error(`revenurat: no gem value for ${p.product_id}`);
  return p.environment === "Production" || sandboxFullValue(userId) ? each * p.quantity : 0;
}

/** Changes the account's gems by `change`, a take-back by at most what is left. Returns the change made. */
async function moveGems(client: PoolClient, userId: string, change: number): Promise<number> {
  if (change === 0) return 0;
  // Speed67: openWallet. Wallets are created lazily: create it if the account exists, then lock it.
  await client.query(`INSERT INTO wallets (user_id) SELECT id FROM users WHERE id = $1 ON CONFLICT (user_id) DO NOTHING`, [userId]);
  const { rows } = await client.query(`SELECT gems FROM wallets WHERE user_id = $1 FOR UPDATE`, [userId]);
  if (!rows[0]) {
    // No account (deleted, or never saved): a credit throws instead of committing to nobody and confirming it.
    if (change > 0) throw new Error(`revenurat: no account ${userId} to credit`);
    return 0;
  }
  // A refund after the gems were spent would break gems >= 0 on every retry: take what is left. The rest stays
  // counted on the purchase, so a refund reversal gives back only what was taken.
  const made = Math.max(change, -rows[0].gems);
  await client.query(`UPDATE wallets SET gems = gems + $2 WHERE user_id = $1`, [userId, made]);
  return made;
}

// On boot and every few minutes. Overlap with webhooks or another instance is harmless.
export async function catchUp() {
  // Parked events first, once per run: whatever failed them (a missing account, a library update) may be fixed.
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

// One event that fails (one account's problem, a type this library doesn't know yet) is parked and the cursor
// moves on: stopping there would hold back every later event of every account. Safe, as order never matters.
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

Notes:
- Read Pro's value as `active` and your Sandbox rule on `environment` (Speed67: `proValueActive(environment, userId)`).
- App Review buys in Sandbox too. If the review must see gems arrive, list its account as a tester.
- What stays in `revenurat_parked` needs a person: an account with no users row, a product missing from `GEMS`.
- The feed cursor is the `cursor` of a feed item, never an event id (RevenuRat answers `400 invalid_cursor`).
  The feed keeps pending events until delivered, delivered ones 30 days, dead ones 90 days.
