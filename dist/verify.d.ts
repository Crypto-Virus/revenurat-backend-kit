import { type RevenuRatEvent } from "./events.js";
/** Fetch `Headers` (Hono, Bun, Workers) or Node's `req.headers` (Express). */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;
/**
 * Checks a RevenuRat webhook's signature and age, then returns its event.
 * Throws RevenuRatError (`missing_signature`, `bad_signature`,
 * `stale_timestamp`, `invalid_event`): answer it with a 4xx and RevenuRat
 * retries. A replay inside the tolerance passes: handle each event
 * idempotently (docs/handle-event.md).
 *
 * `rawBody` must be the bytes as received (Express: `express.raw({ type:
 * "application/json" })`; Hono: `await c.req.text()`): parsed and
 * re-serialised JSON no longer matches the signature.
 */
export declare function verifyWebhook(rawBody: string | Uint8Array, headers: WebhookHeaders, secret: string, options?: {
    toleranceSeconds?: number;
}): RevenuRatEvent;
