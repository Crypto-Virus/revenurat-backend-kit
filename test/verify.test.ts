import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createHmac } from "node:crypto";
import { RevenuRatError, verifyWebhook } from "../src/index.js";

// Signed by RevenuRat's own signWebhook (revenuerat src/services/webhook-delivery.ts)
// with this secret at this time: pins the wire format to the real sender.
const SECRET = "whsec_test_vector";
const SENT_AT = 1765533600;
const BODY =
  '{"id":"evt_00000000-0000-4000-8000-000000000001","type":"entitlement.updated","app_user_id":"6f1c2d3e-4b5a-4c6d-8e7f-a1b2c3d4e5f6","entitled":true,"event":"RECEIPT_SUBMISSION","created_at":"2026-12-12T10:00:00.456Z"}';
const SIGNATURE = "sha256=a9648676f4fd69965eeb71518fc7206ffdec7e0917fd7dc0b2691bfd94d78e44";
const HEADERS = { "x-signature": SIGNATURE, "x-timestamp": String(SENT_AT) };

const sign = (body: string, timestamp: number, secret = SECRET) =>
  "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof RevenuRatError) return err.code;
    throw err;
  }
  return "accepted";
}

afterEach(() => setSystemTime());

test("accepts RevenuRat's signature: string or bytes, Express or fetch headers", () => {
  setSystemTime(new Date((SENT_AT + 2) * 1000));
  expect(verifyWebhook(BODY, HEADERS, SECRET)).toEqual(JSON.parse(BODY));
  expect(verifyWebhook(Buffer.from(BODY), HEADERS, SECRET).id).toBe("evt_00000000-0000-4000-8000-000000000001");
  expect(verifyWebhook(new TextEncoder().encode(BODY), new Headers({ "X-Signature": SIGNATURE, "X-Timestamp": String(SENT_AT) }), SECRET).type).toBe(
    "entitlement.updated",
  );
  expect(verifyWebhook(BODY, { "X-Signature": SIGNATURE, "X-Timestamp": String(SENT_AT) }, SECRET).type).toBe("entitlement.updated");
});

test("rejects a tampered body, a re-stamped timestamp, another secret and a malformed signature", () => {
  setSystemTime(new Date(SENT_AT * 1000));
  const now = SENT_AT;
  expect(codeOf(() => verifyWebhook(BODY.replace('"entitled":true', '"entitled":false'), HEADERS, SECRET))).toBe("bad_signature");
  expect(codeOf(() => verifyWebhook(BODY + " ", HEADERS, SECRET))).toBe("bad_signature");
  // An old capture given a fresh timestamp: the signature covers the timestamp.
  expect(codeOf(() => verifyWebhook(BODY, { ...HEADERS, "x-timestamp": String(now + 1) }, SECRET))).toBe("bad_signature");
  expect(codeOf(() => verifyWebhook(BODY, { ...HEADERS, "x-signature": sign(BODY, now, "another secret") }, SECRET))).toBe("bad_signature");
  expect(codeOf(() => verifyWebhook(BODY, HEADERS, "another secret"))).toBe("bad_signature");
  for (const bad of [SIGNATURE.slice(7), SIGNATURE.toUpperCase(), "sha256=", SIGNATURE.slice(0, -1)]) {
    expect(codeOf(() => verifyWebhook(BODY, { ...HEADERS, "x-signature": bad }, SECRET))).toBe("missing_signature");
  }
  expect(codeOf(() => verifyWebhook(BODY, { "x-signature": SIGNATURE }, SECRET))).toBe("missing_signature");
  expect(codeOf(() => verifyWebhook(BODY, { ...HEADERS, "x-timestamp": "1765533600.5" }, SECRET))).toBe("missing_signature");
});

test("rejects a replay outside the tolerance, either side of now", () => {
  setSystemTime(new Date((SENT_AT + 301) * 1000));
  expect(codeOf(() => verifyWebhook(BODY, HEADERS, SECRET))).toBe("stale_timestamp");
  expect(codeOf(() => verifyWebhook(BODY, HEADERS, SECRET, { toleranceSeconds: 600 }))).toBe("accepted");
  setSystemTime(new Date((SENT_AT - 301) * 1000));
  expect(codeOf(() => verifyWebhook(BODY, HEADERS, SECRET))).toBe("stale_timestamp");
  setSystemTime(new Date((SENT_AT + 300) * 1000));
  expect(codeOf(() => verifyWebhook(BODY, HEADERS, SECRET))).toBe("accepted");
});

test("an unset env var never verifies: an empty secret, or a NaN tolerance that would accept any age", () => {
  setSystemTime(new Date(SENT_AT * 1000));
  expect(() => verifyWebhook(BODY, { ...HEADERS, "x-signature": sign(BODY, SENT_AT, "") }, "")).toThrow(TypeError);
  // A correctly signed capture, 25 years old.
  setSystemTime(new Date((SENT_AT + 25 * 365 * 86400) * 1000));
  for (const toleranceSeconds of [Number(undefined), -1]) {
    expect(() => verifyWebhook(BODY, HEADERS, SECRET, { toleranceSeconds })).toThrow(TypeError);
  }
});

test("a correctly signed body that is no RevenuRat event is refused, not acknowledged", () => {
  setSystemTime(new Date(SENT_AT * 1000));
  const body = JSON.stringify({ id: "evt_x", type: "purchase.exploded", app_user_id: "u", created_at: "2026-12-12T10:00:00Z" });
  expect(codeOf(() => verifyWebhook(body, { "x-signature": sign(body, SENT_AT), "x-timestamp": String(SENT_AT) }, SECRET))).toBe("invalid_event");
});
