import type { Entitlement, Purchase, RevenuRatEvent } from "../src/index.js";

// One body per event type, shaped as RevenuRat's outbox writes them
// (revenuerat src/services/outbox.ts: WebhookPayloadV1, WebhookPayloadV2,
// purchaseDto). The Record type makes the compiler demand every type.

const user = "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6";

const pro: Entitlement = {
  active: true,
  expires_at: "2026-12-19T10:00:00.000Z",
  product_id: "speed67_premium_weekly",
  store: "app_store",
  environment: "Production",
  will_renew: true,
  grace: false,
};

const gems: Purchase = {
  id: "0b6c7c64-2f1e-4d55-9a0b-3c8e5f7d1a22",
  app_user_id: user,
  store: "app_store",
  product_id: "speed67_gems_500",
  type: "consumable",
  transaction_id: "2000000987654321",
  environment: "Production",
  quantity: 1,
  status: "completed",
  purchased_at: "2026-12-12T10:00:00.000Z",
  expires_at: null,
  refunded_at: null,
  delivered_at: null,
  storefront: "USA",
  currency: "USD",
  price_milli: 4990,
};

const v2 = (n: number) => ({
  id: `evt_00000000-0000-4000-8000-00000000000${n}`,
  api_version: 2 as const,
  created_at: `2026-12-12T10:00:0${n}.000Z`,
  app_user_id: user,
  environment: "Production",
  customer: { entitlements: { pro } },
});

export const EVENTS: { [T in RevenuRatEvent["type"]]: Extract<RevenuRatEvent, { type: T }> } = {
  "entitlement.updated": {
    id: "evt_00000000-0000-4000-8000-000000000001",
    type: "entitlement.updated",
    app_user_id: user,
    entitled: true,
    subscription: {
      product_id: "hxh_premium_monthly",
      original_transaction_id: "2000000123456789",
      status: "active",
      expires_at: "2027-01-12T10:00:00.000Z",
      updated_at: "2026-12-12T10:00:00.123Z",
    },
    environment: "Production",
    event: "RECEIPT_SUBMISSION",
    created_at: "2026-12-12T10:00:00.456Z",
  },
  // A consumable on a v1 app: no subscription, `entitled` from the account's other rows.
  "entitlement.info": {
    id: "evt_00000000-0000-4000-8000-000000000002",
    type: "entitlement.info",
    app_user_id: user,
    entitled: false,
    environment: "Sandbox",
    event: "RECEIPT_SUBMISSION",
    created_at: "2026-12-12T10:00:01.000Z",
  },
  "customer.updated": { ...v2(3), type: "customer.updated", reason: "purchase" },
  "purchase.completed": { ...v2(4), type: "purchase.completed", purchase: gems },
  "purchase.refunded": {
    ...v2(5),
    type: "purchase.refunded",
    purchase: { ...gems, status: "refunded", refunded_at: "2026-12-12T10:00:05.000Z", delivered_at: "2026-12-12T10:00:04.500Z" },
  },
  "purchase.refund_reversed": { ...v2(6), type: "purchase.refund_reversed", purchase: { ...gems, delivered_at: "2026-12-12T10:00:04.500Z" } },
  "subscription.transferred": {
    ...v2(7),
    type: "subscription.transferred",
    transfer: {
      id: "5d7e9f10-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
      from_app_user_id: "11111111-2222-4333-8444-555555555555",
      to_app_user_id: user,
      product_id: "speed67_premium_weekly",
      store: "app_store",
      original_transaction_id: "2000000111111111",
      transferred_at: "2026-12-12T10:00:07.000Z",
    },
  },
};
