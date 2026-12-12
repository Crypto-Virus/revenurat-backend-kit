import type { RevenuRatEvent } from "../src/index.js";

// One webhook body per event type, as RevenuRat's own emitEvents wrote them
// (revenuerat src/services/outbox.ts at 4d9b348, run on a throwaway local
// database; v1 and v2 apps): the wire, not this library's interfaces. Recapture
// when RevenuRat changes a payload. The type makes the compiler demand a body
// for every event type this library knows.
export const BODIES: { [T in RevenuRatEvent["type"]]: Record<string, any> } = {
  "entitlement.updated": {
    "id": "evt_7514360f-9d55-40c1-b85d-d8a9462e8814",
    "type": "entitlement.updated",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "entitled": true,
    "subscription": {
      "product_id": "speed67_premium_weekly",
      "original_transaction_id": "2000000123456789",
      "status": "active",
      "expires_at": "2026-12-19T07:58:07.927Z",
      "updated_at": "2026-12-12T07:58:07.927Z"
    },
    "environment": "Production",
    "event": "RECEIPT_SUBMISSION",
    "created_at": "2026-12-12T07:58:07.930Z"
  },
  "entitlement.info": {
    "id": "evt_c3f52c62-8e40-4857-b900-e4974d460168",
    "type": "entitlement.info",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "entitled": true,
    "environment": "Sandbox",
    "event": "RECEIPT_SUBMISSION",
    "created_at": "2026-12-12T07:58:07.933Z"
  },
  "customer.updated": {
    "id": "evt_3d948354-68d7-4e97-87bc-2df4033c02e9",
    "api_version": 2,
    "type": "customer.updated",
    "created_at": "2026-12-12T07:58:07.936Z",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "environment": "Production",
    "customer": {
      "entitlements": {
        "pro": {
          "active": true,
          "expires_at": "2026-12-19T07:58:07.934Z",
          "product_id": "speed67_premium_weekly",
          "store": "app_store",
          "environment": "Production",
          "will_renew": null,
          "grace": false
        }
      }
    }
  },
  "purchase.completed": {
    "id": "evt_029cef2c-f432-477a-8f94-1783a4508a36",
    "api_version": 2,
    "type": "purchase.completed",
    "created_at": "2026-12-12T07:58:07.935Z",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "environment": "Production",
    "customer": {
      "entitlements": {
        "pro": {
          "active": true,
          "expires_at": "2026-12-19T07:58:07.934Z",
          "product_id": "speed67_premium_weekly",
          "store": "app_store",
          "environment": "Production",
          "will_renew": null,
          "grace": false
        }
      }
    },
    "purchase": {
      "id": "27099ffd-57c7-4661-bd0b-3b8511545739",
      "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
      "store": "app_store",
      "product_id": "speed67_gems_500",
      "type": "consumable",
      "transaction_id": "2000000987654321",
      "environment": "Production",
      "quantity": 1,
      "status": "completed",
      "purchased_at": "2026-12-12T07:58:07.934Z",
      "expires_at": null,
      "refunded_at": null,
      "delivered_at": null,
      "storefront": "USA",
      "currency": "USD",
      "price_milli": 4990
    }
  },
  "purchase.refunded": {
    "id": "evt_ce18ec6b-55dc-4737-a3df-3f48db014aae",
    "api_version": 2,
    "type": "purchase.refunded",
    "created_at": "2026-12-12T07:58:07.937Z",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "environment": "Production",
    "customer": {
      "entitlements": {
        "pro": {
          "active": true,
          "expires_at": "2026-12-19T07:58:07.934Z",
          "product_id": "speed67_premium_weekly",
          "store": "app_store",
          "environment": "Production",
          "will_renew": null,
          "grace": false
        }
      }
    },
    "purchase": {
      "id": "27099ffd-57c7-4661-bd0b-3b8511545739",
      "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
      "store": "app_store",
      "product_id": "speed67_gems_500",
      "type": "consumable",
      "transaction_id": "2000000987654321",
      "environment": "Production",
      "quantity": 1,
      "status": "refunded",
      "purchased_at": "2026-12-12T07:58:07.934Z",
      "expires_at": null,
      "refunded_at": "2026-12-12T07:58:07.936Z",
      "delivered_at": "2026-12-12T07:58:07.936Z",
      "storefront": "USA",
      "currency": "USD",
      "price_milli": 4990
    }
  },
  "purchase.refund_reversed": {
    "id": "evt_ed827beb-6087-4d40-b3e2-6e2f59855626",
    "api_version": 2,
    "type": "purchase.refund_reversed",
    "created_at": "2026-12-12T07:58:07.938Z",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "environment": "Production",
    "customer": {
      "entitlements": {
        "pro": {
          "active": true,
          "expires_at": "2026-12-19T07:58:07.934Z",
          "product_id": "speed67_premium_weekly",
          "store": "app_store",
          "environment": "Production",
          "will_renew": null,
          "grace": false
        }
      }
    },
    "purchase": {
      "id": "27099ffd-57c7-4661-bd0b-3b8511545739",
      "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
      "store": "app_store",
      "product_id": "speed67_gems_500",
      "type": "consumable",
      "transaction_id": "2000000987654321",
      "environment": "Production",
      "quantity": 1,
      "status": "completed",
      "purchased_at": "2026-12-12T07:58:07.934Z",
      "expires_at": null,
      "refunded_at": null,
      "delivered_at": "2026-12-12T07:58:07.936Z",
      "storefront": "USA",
      "currency": "USD",
      "price_milli": 4990
    }
  },
  "subscription.transferred": {
    "id": "evt_b682596d-7497-4676-9344-e236a3ca4cf4",
    "api_version": 2,
    "type": "subscription.transferred",
    "created_at": "2026-12-12T07:58:07.939Z",
    "app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
    "environment": "Production",
    "customer": {
      "entitlements": {
        "pro": {
          "active": true,
          "expires_at": "2026-12-19T07:58:07.934Z",
          "product_id": "speed67_premium_weekly",
          "store": "app_store",
          "environment": "Production",
          "will_renew": null,
          "grace": false
        }
      }
    },
    "transfer": {
      "id": "eb1fb8a8-c9f8-45fc-97c0-6e2b8cf4f235",
      "from_app_user_id": "11111111-2222-4333-8444-555555555555",
      "to_app_user_id": "6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6",
      "product_id": "speed67_premium_weekly",
      "store": "app_store",
      "original_transaction_id": "2000000223456789",
      "transferred_at": "2026-12-12T07:58:07.938Z"
    }
  }
};
