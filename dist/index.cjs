var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// src/index.ts
var exports_src = {};
__export(exports_src, {
  RevenuRatClient: () => RevenuRatClient,
  RevenuRatError: () => RevenuRatError,
  parseEvent: () => parseEvent,
  verifyWebhook: () => verifyWebhook
});
module.exports = __toCommonJS(exports_src);

// src/error.ts
class RevenuRatError extends Error {
  code;
  status;
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
    this.name = "RevenuRatError";
  }
}
// src/verify.ts
var import_node_crypto = require("node:crypto");

// src/events.ts
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStr = (v) => typeof v === "string";
function need(ok, what) {
  if (!ok)
    throw new RevenuRatError("invalid_event", `Not a RevenuRat event: ${what}`);
}
function parseEvent(value) {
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
      } else if (e.type !== "customer.updated") {
        const p = e.purchase;
        need(isObj(p) && isStr(p.id) && p.id !== "" && isStr(p.product_id) && isStr(p.status) && Number.isInteger(p.quantity), "missing purchase");
      }
      return e;
    }
    default:
      throw new RevenuRatError("invalid_event", `Unknown RevenuRat event type ${JSON.stringify(e.type)}: update revenurat-backend-kit`);
  }
}

// src/verify.ts
var SIGNATURE = /^sha256=([0-9a-f]{64})$/;
var TIMESTAMP = /^\d{1,12}$/;
function header(headers, name) {
  if (typeof headers.get === "function")
    return headers.get(name) ?? undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name)
      return Array.isArray(value) ? value[0] : value;
  }
  return;
}
function verifyWebhook(rawBody, headers, secret, options = {}) {
  if (!secret)
    throw new TypeError("verifyWebhook: the webhook secret is empty");
  const tolerance = options.toleranceSeconds ?? 300;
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
  const expected = import_node_crypto.createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
  if (!import_node_crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    throw new RevenuRatError("bad_signature", "X-Signature does not match the body and timestamp");
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > tolerance) {
    throw new RevenuRatError("stale_timestamp", `X-Timestamp is more than ${tolerance} s from now`);
  }
  let json;
  try {
    json = JSON.parse(typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody));
  } catch {
    throw new RevenuRatError("invalid_event", "The body is not JSON");
  }
  return parseEvent(json);
}
// src/client.ts
var IMPORT_BATCH = 100;
var subscriber = (appUserId) => `/v1/subscribers/${encodeURIComponent(appUserId)}`;
var isObj2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

class RevenuRatClient {
  baseUrl;
  secretKey;
  timeoutMs;
  fetchFn;
  constructor(options) {
    if (!options.baseUrl)
      throw new TypeError("RevenuRatClient: baseUrl is required");
    if (!options.secretKey?.startsWith("sk_"))
      throw new TypeError("RevenuRatClient: secretKey must be the app's sk_ key");
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.secretKey = options.secretKey;
    const timeoutMs = options.timeoutMs ?? 1e4;
    if (!(timeoutMs > 0 && Number.isFinite(timeoutMs)))
      throw new TypeError("RevenuRatClient: timeoutMs must be a positive number");
    this.timeoutMs = timeoutMs;
    this.fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
  }
  getSubscriber(appUserId) {
    return this.request("GET", subscriber(appUserId));
  }
  async* eventsSince(cursor) {
    let after = cursor || null;
    for (;; ) {
      const query = new URLSearchParams({ limit: "500" });
      if (after)
        query.set("after", after);
      const page = await this.request("GET", `/v1/events?${query}`);
      yield* page.events;
      if (!page.has_more || page.events.length === 0)
        return;
      after = page.next_after;
    }
  }
  async markDelivered(purchaseId) {
    const answer = await this.request("POST", `/v1/purchases/${encodeURIComponent(purchaseId)}/delivered`);
    return answer.purchase;
  }
  async importSubscriptions(items) {
    const results = [];
    for (let i = 0;i < items.length; i += IMPORT_BATCH) {
      const batch = items.slice(i, i + IMPORT_BATCH);
      const answer = await this.request("POST", "/v1/import", { items: batch }, this.timeoutMs * batch.length);
      results.push(...answer.results);
    }
    return results;
  }
  grant(appUserId, options) {
    return this.request("POST", `${subscriber(appUserId)}/grant`, {
      duration_days: options.durationDays,
      product_id: options.productId
    });
  }
  revoke(appUserId) {
    return this.request("POST", `${subscriber(appUserId)}/revoke`);
  }
  async deleteSubscriber(appUserId) {
    await this.send("DELETE", subscriber(appUserId));
  }
  async recordOpen(appUserId) {
    await this.send("POST", "/v1/usage", { app_user_id: appUserId });
  }
  async request(method, path, body, timeoutMs) {
    const { status, json } = await this.send(method, path, body, timeoutMs);
    if (!isObj2(json))
      throw new RevenuRatError("invalid_response", `RevenuRat answered ${status} without a JSON object`, status);
    return json;
  }
  async send(method, path, body, timeoutMs = this.timeoutMs) {
    const headers = { Authorization: `Bearer ${this.secretKey}`, Accept: "application/json" };
    if (body !== undefined)
      headers["Content-Type"] = "application/json";
    const signal = AbortSignal.timeout(Math.min(Math.ceil(timeoutMs), 2 ** 31 - 1));
    let res;
    let text;
    try {
      [res, text] = await Promise.race([
        (async () => {
          const r = await this.fetchFn(this.baseUrl + path, {
            method,
            headers,
            signal,
            ...body !== undefined ? { body: JSON.stringify(body) } : {}
          });
          return [r, await r.text()];
        })(),
        new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))
      ]);
    } catch (cause) {
      const err = signal.aborted ? new RevenuRatError("timeout", `RevenuRat didn't answer within ${timeoutMs} ms`) : new RevenuRatError("network", `RevenuRat unreachable: ${cause instanceof Error ? cause.message : String(cause)}`);
      err.cause = cause;
      throw err;
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    if (!res.ok) {
      const err = isObj2(json) ? json : {};
      throw new RevenuRatError(typeof err.code === "string" ? err.code : `http_${res.status}`, typeof err.error === "string" ? err.error : `RevenuRat answered HTTP ${res.status}`, res.status);
    }
    return { status: res.status, json };
  }
}
