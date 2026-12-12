import { RevenuRatError } from "./error.js";

// RevenuRat's webhook bodies, as its outbox writes them (revenuerat
// src/services/outbox.ts). An app registered with webhook_version 1 (hxh,
// pushup-warrior) gets v1 bodies, version 2 the v2 ones; GET /v1/events serves
// the same bodies. `type` tells every event apart.

/** One entitlement of an account (`customer.entitlements[name]`, GET /v1/subscribers `entitlements`). */
export interface Entitlement {
  active: boolean;
  expires_at: string | null;
  product_id: string;
  /** "app_store", "play_store", or "manual" for a grant. */
  store: string;
  /** "Production" or "Sandbox": the app server decides what a Sandbox purchase is worth. */
  environment: string;
  /** null until the store says. */
  will_renew: boolean | null;
  grace: boolean;
}

/** A one-time purchase (consumable, non-consumable or pass): a row of RevenuRat's ledger. */
export interface Purchase {
  /** RevenuRat's ledger id: the key to credit once, and the id for markDelivered. */
  id: string;
  app_user_id: string | null;
  store: string;
  product_id: string;
  type: "consumable" | "non_consumable" | "non_renewing";
  transaction_id?: string;
  environment: string;
  quantity: number;
  status: "completed" | "refunded" | "revoked";
  purchased_at: string | null;
  expires_at: string | null;
  refunded_at: string | null;
  delivered_at: string | null;
  storefront: string | null;
  currency: string | null;
  price_milli: number | null;
}

export interface Transfer {
  id: string;
  from_app_user_id: string;
  to_app_user_id: string;
  product_id: string;
  store: string;
  original_transaction_id: string;
  transferred_at: string;
}

/** v1's `subscription`. `expires_at` is "" when there is none. */
export interface V1Subscription {
  product_id: string;
  original_transaction_id: string;
  status: string;
  expires_at: string;
  updated_at: string;
}

// One interface per `type` (here and below), so `a.type === X || a.type === Y` narrows too.

/** v1 body. `entitled` is the account's state after the event. */
interface V1Body {
  id: string;
  app_user_id: string;
  entitled: boolean;
  subscription?: V1Subscription;
  environment?: string;
  /** The cause: RECEIPT_SUBMISSION, RESTORE, TRANSFER, an App Store notification type, … */
  event: string;
  created_at: string;
}

export interface EntitlementUpdatedEvent extends V1Body {
  type: "entitlement.updated";
}

/** News that changed no entitlement (a consumable bought). */
export interface EntitlementInfoEvent extends V1Body {
  type: "entitlement.info";
}

export type V1Event = EntitlementUpdatedEvent | EntitlementInfoEvent;

/** Why a v2 customer.updated was sent (spec 2026-12-12; absent from servers that predate it). */
export type CustomerUpdateReason =
  | "purchase"
  | "renewal"
  | "expiration"
  | "refund"
  | "revocation"
  | "billing_issue"
  | "grace_period"
  | "product_change"
  | "transfer_in"
  | "transfer_out"
  | "grant"
  | "grant_expired"
  | "pause"
  | "resume"
  | "other";

interface V2Base {
  id: string;
  api_version: 2;
  /** Strictly increasing per account: apply an event only if it is newer than the last one applied. */
  created_at: string;
  app_user_id: string;
  environment: string;
  /** Every entitlement of the account after the event. */
  customer: { entitlements: Record<string, Entitlement> };
}

export interface CustomerUpdatedEvent extends V2Base {
  type: "customer.updated";
  reason?: CustomerUpdateReason;
}

// Each purchase event is sent once per change, but delivery is at least
// once and unordered: key the credit on `purchase.id` (docs/handle-event.md).
interface PurchaseBody extends V2Base {
  purchase: Purchase;
}

/** Credit it. */
export interface PurchaseCompletedEvent extends PurchaseBody {
  type: "purchase.completed";
}

/** Take it back (a refund or a revocation). */
export interface PurchaseRefundedEvent extends PurchaseBody {
  type: "purchase.refunded";
}

/** Credit again what the refund took. */
export interface PurchaseRefundReversedEvent extends PurchaseBody {
  type: "purchase.refund_reversed";
}

export type PurchaseEvent = PurchaseCompletedEvent | PurchaseRefundedEvent | PurchaseRefundReversedEvent;

/** To the new owner of a moved subscription; the old owner gets customer.updated. */
export interface SubscriptionTransferredEvent extends V2Base {
  type: "subscription.transferred";
  transfer: Transfer;
}

export type RevenuRatEvent = V1Event | CustomerUpdatedEvent | PurchaseEvent | SubscriptionTransferredEvent;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";

function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw new RevenuRatError("invalid_event", `Not a RevenuRat event: ${what}`);
}

/**
 * Checks a webhook body or feed payload (parsed JSON) and types it. Checks the
 * fields a handler relies on, not every field. An unknown `type` throws
 * rather than being acknowledged unread: the webhook is retried, and a
 * catch-up parks it (docs/handle-event.md) until this library is updated, so
 * no purchase is skipped and no other event waits behind it.
 */
export function parseEvent(value: unknown): RevenuRatEvent {
  need(isObj(value), "not a JSON object");
  const e = value;
  need(isStr(e.id) && e.id !== "", "missing id");
  need(isStr(e.app_user_id), "missing app_user_id");
  need(isStr(e.created_at), "missing created_at");

  switch (e.type) {
    case "entitlement.updated":
    case "entitlement.info":
      need(typeof e.entitled === "boolean", "entitled is not a boolean");
      need(isStr(e.event), "missing event");
      need(e.subscription === undefined || isObj(e.subscription), "subscription is not an object");
      return e as unknown as V1Event;

    case "customer.updated":
    case "purchase.completed":
    case "purchase.refunded":
    case "purchase.refund_reversed":
    case "subscription.transferred": {
      need(e.api_version === 2, "api_version is not 2");
      need(isStr(e.environment), "missing environment");
      need(isObj(e.customer) && isObj(e.customer.entitlements), "missing customer.entitlements");
      if (e.type === "subscription.transferred") {
        const t = e.transfer;
        need(isObj(t) && isStr(t.id) && isStr(t.from_app_user_id) && isStr(t.to_app_user_id), "missing transfer");
      } else if (e.type !== "customer.updated") {
        const p = e.purchase;
        need(
          isObj(p) && isStr(p.id) && p.id !== "" && isStr(p.product_id) && isStr(p.status) && Number.isInteger(p.quantity),
          "missing purchase",
        );
      }
      return e as unknown as RevenuRatEvent;
    }

    default:
      throw new RevenuRatError(
        "invalid_event",
        `Unknown RevenuRat event type ${JSON.stringify(e.type)}: update revenurat-server`,
      );
  }
}
