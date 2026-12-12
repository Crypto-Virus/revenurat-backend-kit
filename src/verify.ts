import { createHmac, timingSafeEqual } from "node:crypto";
import { RevenuRatError } from "./error.js";
import { parseEvent, type RevenuRatEvent } from "./events.js";

/** Fetch `Headers` (Hono, Bun, Workers) or Node's `req.headers` (Express). */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

// RevenuRat signs each attempt (revenuerat src/services/webhook-delivery.ts,
// signWebhook): X-Timestamp = unix seconds, X-Signature = "sha256=" + hex
// HMAC-SHA256(webhook secret, `${X-Timestamp}.${raw body}`).
const SIGNATURE = /^sha256=([0-9a-f]{64})$/;
const TIMESTAMP = /^\d{1,12}$/;

/** RevenuRat's live consumers accept ±300 s too. */
const DEFAULT_TOLERANCE_SECONDS = 300;

function header(headers: WebhookHeaders, name: string): string | undefined {
  if (typeof headers.get === "function") return (headers as Headers).get(name) ?? undefined;
  for (const [key, value] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (key.toLowerCase() === name) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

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
export function verifyWebhook(
  rawBody: string | Uint8Array,
  headers: WebhookHeaders,
  secret: string,
  options: { toleranceSeconds?: number } = {},
): RevenuRatEvent {
  // An unset secret would accept an HMAC anyone can compute.
  if (!secret) throw new TypeError("verifyWebhook: the webhook secret is empty");
  // NaN (Number(an unset env var)) would compare false and accept any age: a replay of any capture.
  const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new TypeError(`verifyWebhook: toleranceSeconds must be a number of seconds, got ${tolerance}`);
  }
  if (typeof rawBody !== "string" && !(rawBody instanceof Uint8Array)) {
    throw new TypeError("verifyWebhook: pass the raw request body (a string or bytes), not parsed JSON");
  }

  const signature = SIGNATURE.exec(header(headers, "x-signature") ?? "")?.[1];
  const timestamp = header(headers, "x-timestamp") ?? "";
  if (!signature || !TIMESTAMP.test(timestamp)) {
    throw new RevenuRatError("missing_signature", "X-Signature or X-Timestamp is missing or malformed");
  }
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
  // Both are 64 hex characters (the regex), as timingSafeEqual needs.
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    throw new RevenuRatError("bad_signature", "X-Signature does not match the body and timestamp");
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > tolerance) {
    throw new RevenuRatError("stale_timestamp", `X-Timestamp is more than ${tolerance} s from now`);
  }

  let json: unknown;
  try {
    json = JSON.parse(typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody));
  } catch {
    throw new RevenuRatError("invalid_event", "The body is not JSON");
  }
  return parseEvent(json);
}
