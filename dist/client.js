import { RevenuRatError } from "./error.js";
const IMPORT_BATCH = 100; // POST /v1/import's maximum
const subscriber = (appUserId) => `/v1/subscribers/${encodeURIComponent(appUserId)}`;
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
/**
 * RevenuRat's server API (secret key). Every failure is a RevenuRatError: with
 * RevenuRat's status and code when it answered, else `timeout` or `network`.
 */
export class RevenuRatClient {
    baseUrl;
    secretKey;
    timeoutMs;
    fetchFn;
    constructor(options) {
        if (!options.baseUrl)
            throw new TypeError("RevenuRatClient: baseUrl is required");
        // A pk_ key would read subscribers without their purchases and fail every write.
        if (!options.secretKey?.startsWith("sk_"))
            throw new TypeError("RevenuRatClient: secretKey must be the app's sk_ key");
        this.baseUrl = options.baseUrl.replace(/\/+$/, "");
        this.secretKey = options.secretKey;
        const timeoutMs = options.timeoutMs ?? 10_000;
        if (!(timeoutMs > 0 && Number.isFinite(timeoutMs)))
            throw new TypeError("RevenuRatClient: timeoutMs must be a positive number");
        this.timeoutMs = timeoutMs;
        this.fetchFn = options.fetch ?? ((url, init) => fetch(url, init));
    }
    getSubscriber(appUserId) {
        return this.request("GET", subscriber(appUserId));
    }
    /**
     * The app's events after `cursor` (a FeedEvent's `cursor`; none: from the
     * oldest kept), oldest first, page after page until the feed is read. It
     * includes events also sent (or still to be sent) as webhooks: handle both
     * idempotently, and save each event's cursor after handling it.
     */
    async *eventsSince(cursor) {
        let after = cursor || null;
        for (;;) {
            const query = new URLSearchParams({ limit: "500" }); // the feed's largest page
            if (after)
                query.set("after", after);
            const page = await this.request("GET", `/v1/events?${query}`);
            yield* page.events;
            // An empty page can't move the cursor: stop instead of spinning; the next call goes on.
            if (!page.has_more || page.events.length === 0)
                return;
            after = page.next_after;
        }
    }
    /**
     * Confirms the app server credited a one-time purchase (`purchase.id`).
     * Idempotent. RevenuRat's refund defense tells Apple a consumable was
     * delivered only after this.
     */
    async markDelivered(purchaseId) {
        const answer = await this.request("POST", `/v1/purchases/${encodeURIComponent(purchaseId)}/delivered`);
        return answer.purchase;
    }
    /**
     * Hands existing App Store subscribers to RevenuRat (a one-time migration),
     * 100 per request. Idempotent: after a failure, run it again with every item.
     */
    async importSubscriptions(items) {
        const results = [];
        for (let i = 0; i < items.length; i += IMPORT_BATCH) {
            const batch = items.slice(i, i + IMPORT_BATCH);
            const answer = await this.request("POST", "/v1/import", { items: batch }, this.timeoutMs * batch.length);
            results.push(...answer.results);
        }
        return results;
    }
    /** A manual grant of `durationDays` (product id default "manual_grant"). */
    grant(appUserId, options) {
        return this.request("POST", `${subscriber(appUserId)}/grant`, {
            duration_days: options.durationDays,
            product_id: options.productId,
        });
    }
    /** Revokes the account's active manual grants; a 404 RevenuRatError when it has none. */
    revoke(appUserId) {
        return this.request("POST", `${subscriber(appUserId)}/revoke`);
    }
    /**
     * On account deletion: RevenuRat deletes the account's subscriptions and
     * grants (getSubscriber then reads not entitled; when there were any, an
     * event says so). Repeatable.
     */
    async deleteSubscriber(appUserId) {
        await this.send("DELETE", subscriber(appUserId));
    }
    /**
     * Records today (UTC) as a day the account used the app: RevenuRat's answer
     * to Apple's refund requests (CONSUMPTION_REQUEST) counts these days. Once
     * per account per day is enough. A device's own entitlement read already
     * counts; this is for the app server.
     */
    async recordOpen(appUserId) {
        // No session_seconds key: that form adds session time, and null is a 400.
        await this.send("POST", "/v1/usage", { app_user_id: appUserId });
    }
    /** A call answered with a JSON object. */
    async request(method, path, body, timeoutMs) {
        const { status, json } = await this.send(method, path, body, timeoutMs);
        if (!isObj(json))
            throw new RevenuRatError("invalid_response", `RevenuRat answered ${status} without a JSON object`, status);
        return json;
    }
    /** One call; anything but a 2xx throws. Resolves with the answer's JSON, null for none (a 204). */
    async send(method, path, body, timeoutMs = this.timeoutMs) {
        const headers = { Authorization: `Bearer ${this.secretKey}`, Accept: "application/json" };
        if (body !== undefined)
            headers["Content-Type"] = "application/json";
        // Node takes whole ms up to 2^31 - 1 (about 24.8 days): it throws on a fraction and fires at once past the top.
        const signal = AbortSignal.timeout(Math.min(Math.ceil(timeoutMs), 2 ** 31 - 1));
        let res;
        let text;
        try {
            // Raced against the signal too, so the limit holds for a fetch that ignores it.
            [res, text] = await Promise.race([
                (async () => {
                    const r = await this.fetchFn(this.baseUrl + path, {
                        method,
                        headers,
                        signal,
                        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                    });
                    return [r, await r.text()];
                })(),
                new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
            ]);
        }
        catch (cause) {
            const err = signal.aborted
                ? new RevenuRatError("timeout", `RevenuRat didn't answer within ${timeoutMs} ms`)
                : new RevenuRatError("network", `RevenuRat unreachable: ${cause instanceof Error ? cause.message : String(cause)}`);
            err.cause = cause;
            throw err;
        }
        let json = null;
        try {
            json = JSON.parse(text);
        }
        catch { } // empty or not JSON: null
        if (!res.ok) {
            const err = isObj(json) ? json : {};
            throw new RevenuRatError(typeof err.code === "string" ? err.code : `http_${res.status}`, typeof err.error === "string" ? err.error : `RevenuRat answered HTTP ${res.status}`, res.status);
        }
        return { status: res.status, json };
    }
}
