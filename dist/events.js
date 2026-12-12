import { RevenuRatError } from "./error.js";
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v) => typeof v === "string";
function need(ok, what) {
    if (!ok)
        throw new RevenuRatError("invalid_event", `Not a RevenuRat event: ${what}`);
}
/**
 * Checks a webhook body or feed payload (parsed JSON) and types it. Checks the
 * fields a handler relies on, not every field. An unknown `type` throws
 * rather than being acknowledged unread: the webhook is retried, and a
 * catch-up parks it (docs/handle-event.md) until this library is updated, so
 * no purchase is skipped and no other event waits behind it.
 */
export function parseEvent(value) {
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
            return e;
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
            }
            else if (e.type !== "customer.updated") {
                const p = e.purchase;
                need(isObj(p) && isStr(p.id) && p.id !== "" && isStr(p.product_id) && isStr(p.status) && Number.isInteger(p.quantity), "missing purchase");
            }
            return e;
        }
        default:
            throw new RevenuRatError("invalid_event", `Unknown RevenuRat event type ${JSON.stringify(e.type)}: update revenurat-backend-kit`);
    }
}
