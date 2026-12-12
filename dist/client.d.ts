import type { Entitlement, Purchase } from "./events.js";
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export interface RevenuRatClientOptions {
    /** RevenuRat's base URL, e.g. https://revenurat.example.com */
    baseUrl: string;
    /** The app's secret key (`sk_…`). Server-side only. */
    secretKey: string;
    /**
     * Each call's limit, from the request to the last byte of the answer; past it
     * the call fails with a `timeout` RevenuRatError. Default 10_000. An import
     * batch gets it per item: RevenuRat reads each one from Apple before answering.
     */
    timeoutMs?: number;
    /** Default: the global fetch. Pass one to add retries, or in tests; honor `init.signal` (the timeout). */
    fetch?: FetchLike;
}
/** A subscriptions row (auto-renewable, non-consumable, pass or manual grant) as RevenuRat answers it. */
export interface SubscriptionRow {
    product_id: string;
    status: string;
    expires_at: string | null;
    original_transaction_id: string;
    is_manual_grant: boolean;
    updated_at: string | null;
    store: string;
    environment: string;
    product_type: string | null;
}
/** GET /v1/subscribers/:id. An unknown account is `entitled: false`, `subscription: null`, never a 404. */
export interface Subscriber {
    entitled: boolean;
    entitlements: Record<string, Entitlement>;
    /** The entitling row, else the most relevant one. */
    subscription: SubscriptionRow | null;
    subscriptions: SubscriptionRow[];
    /** One-time purchases, newest first (the newest 500). */
    purchases: Purchase[];
}
export interface GrantResult {
    entitled: boolean;
    entitlements: Record<string, Entitlement>;
    subscription: Omit<SubscriptionRow, "updated_at">;
}
/**
 * One item of GET /v1/events. `payload` is the webhook body as sent, unchecked:
 * pass it to parseEvent inside your per-event error handling, so one event you
 * can't handle yet (a type this library doesn't know) is parked, not a wall in
 * front of every later one (docs/handle-event.md, catchUp).
 */
export interface FeedEvent {
    id: string;
    api_version: number;
    type: string;
    app_user_id: string | null;
    created_at: string;
    delivery: {
        status: "pending" | "delivered" | "dead";
        attempts: number;
        last_status: number | null;
        delivered_at: string | null;
        dead_at: string | null;
    };
    /** Save it once this event is handled: eventsSince(cursor) resumes right after it. */
    cursor: string;
    payload: unknown;
}
export interface ImportItem {
    app_user_id: string;
    /** The App Store subscription's original transaction id. */
    original_transaction_id: string;
}
/**
 * Per item: claimed, refreshed (already this account's), owned_elsewhere (never moved), invalid, …
 */
export interface ImportResult extends ImportItem {
    outcome: string;
}
/**
 * RevenuRat's server API (secret key). Every failure is a RevenuRatError: with
 * RevenuRat's status and code when it answered, else `timeout` or `network`.
 */
export declare class RevenuRatClient {
    private readonly baseUrl;
    private readonly secretKey;
    private readonly timeoutMs;
    private readonly fetchFn;
    constructor(options: RevenuRatClientOptions);
    getSubscriber(appUserId: string): Promise<Subscriber>;
    /**
     * The app's events after `cursor` (a FeedEvent's `cursor`; none: from the
     * oldest kept), oldest first, page after page until the feed is read. It
     * includes events also sent (or still to be sent) as webhooks: handle both
     * idempotently, and save each event's cursor after handling it.
     */
    eventsSince(cursor?: string | null): AsyncGenerator<FeedEvent>;
    /**
     * Confirms the app server credited a one-time purchase (`purchase.id`).
     * Idempotent. RevenuRat's refund defense tells Apple a consumable was
     * delivered only after this.
     */
    markDelivered(purchaseId: string): Promise<Purchase>;
    /**
     * Hands existing App Store subscribers to RevenuRat (a one-time migration),
     * 100 per request. Idempotent: after a failure, run it again with every item.
     */
    importSubscriptions(items: ImportItem[]): Promise<ImportResult[]>;
    /** A manual grant of `durationDays` (product id default "manual_grant"). */
    grant(appUserId: string, options: {
        durationDays: number;
        productId?: string;
    }): Promise<GrantResult>;
    /** Revokes the account's active manual grants; a 404 RevenuRatError when it has none. */
    revoke(appUserId: string): Promise<{
        entitled: boolean;
    }>;
    /**
     * On account deletion: RevenuRat deletes the account's subscriptions and
     * grants (getSubscriber then reads not entitled; when there were any, an
     * event says so). Repeatable.
     */
    deleteSubscriber(appUserId: string): Promise<void>;
    /**
     * Records today (UTC) as a day the account used the app: RevenuRat's answer
     * to Apple's refund requests (CONSUMPTION_REQUEST) counts these days. Once
     * per account per day is enough. A device's own entitlement read already
     * counts; this is for the app server.
     */
    recordOpen(appUserId: string): Promise<void>;
    /** A call answered with a JSON object. */
    private request;
    /** One call; anything but a 2xx throws. Resolves with the answer's JSON, null for none (a 204). */
    private send;
}
