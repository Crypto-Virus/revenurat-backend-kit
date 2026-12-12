import { expect, test } from "bun:test";
import { RevenuRatClient, RevenuRatError, type FetchLike } from "../src/index.js";
import { BODIES } from "./fixtures.js";

interface Call {
  method: string;
  url: URL;
  auth: string | null;
  /** The request body as sent. */
  body: string | undefined;
}

/** A stand-in RevenuRat: `answer` gets each request and returns [status, JSON] (JSON undefined: no body, as a 204). */
function fakeRevenuRat(answer: (call: Call) => [number, unknown]) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = {
      method: init.method ?? "GET",
      url: new URL(url),
      auth: new Headers(init.headers).get("authorization"),
      body: init.body == null ? undefined : String(init.body),
    };
    calls.push(call);
    const [status, json] = answer(call);
    if (json === undefined) return new Response(null, { status });
    return new Response(JSON.stringify(json), { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, client: new RevenuRatClient({ baseUrl: "http://revenurat.test/", secretKey: "sk_test", fetch }) };
}

function feedItem(payload: unknown, n: number) {
  const p = payload as { id: string; type: string; app_user_id: string; created_at: string };
  return {
    id: p.id,
    api_version: "api_version" in p ? 2 : 1,
    type: p.type,
    app_user_id: p.app_user_id,
    created_at: p.created_at,
    delivery: { status: "dead", attempts: 9, last_status: 502, delivered_at: null, dead_at: p.created_at },
    cursor: `fc_${n}`,
    payload,
  };
}

test("eventsSince pages through the feed by next_after, from the start or a saved cursor", async () => {
  const all = Object.values(BODIES).map(feedItem);
  // Pages of three, as RevenuRat serves them: after = the last item's cursor.
  const { calls, client } = fakeRevenuRat(({ url }) => {
    const after = url.searchParams.get("after");
    const from = after ? Number(after.slice(3)) + 1 : 0;
    const page = all.slice(from, from + 3);
    return [200, { events: page, has_more: from + 3 < all.length, next_after: page.at(-1)?.cursor ?? after }];
  });

  const got = await Array.fromAsync(client.eventsSince());
  expect(got.map((e) => e.payload)).toEqual(Object.values(BODIES));
  expect(got.map((e) => e.cursor)).toEqual(all.map((e) => e.cursor));
  expect(calls.map((c) => `${c.method} ${c.url.pathname} after=${c.url.searchParams.get("after")}`)).toEqual([
    "GET /v1/events after=null",
    "GET /v1/events after=fc_2",
    "GET /v1/events after=fc_5",
  ]);
  expect(calls.every((c) => c.auth === "Bearer sk_test" && c.url.searchParams.get("limit") === "500")).toBe(true);

  // Resume after downtime from the last cursor saved: nothing before it again.
  calls.length = 0;
  const resumed = await Array.fromAsync(client.eventsSince("fc_4"));
  expect(resumed.map((e) => e.id)).toEqual(all.slice(5).map((e) => e.id));
  expect(calls).toHaveLength(1);
});

test("eventsSince passes on an event this library can't read, so it can be parked, and throws RevenuRat's errors", async () => {
  // A wall here would hold back every later event of every account until each app server upgrades.
  const unknown = { ...BODIES["customer.updated"], id: "evt_new", type: "customer.exploded" };
  const page = [BODIES["purchase.completed"], unknown, BODIES["purchase.refunded"]].map(feedItem);
  const { client } = fakeRevenuRat(() => [200, { events: page, has_more: false, next_after: "fc_2" }]);
  const got = await Array.fromAsync(client.eventsSince());
  expect(got.map((e) => e.cursor)).toEqual(["fc_0", "fc_1", "fc_2"]);

  // An event id instead of a cursor: RevenuRat's 400 with its code.
  const refused = fakeRevenuRat(() => [400, { error: "after takes next_after", code: "invalid_cursor" }]).client;
  const cursorErr = await Array.fromAsync(refused.eventsSince("evt_123")).catch((e) => e);
  expect(cursorErr).toBeInstanceOf(RevenuRatError);
  expect(cursorErr).toMatchObject({ code: "invalid_cursor", status: 400 });
});

const clientWith = (fetch: FetchLike, timeoutMs?: number) =>
  new RevenuRatClient({ baseUrl: "http://revenurat.test", secretKey: "sk_test", fetch, timeoutMs });

test("a RevenuRat that never answers is a timeout RevenuRatError within timeoutMs, not a hang", async () => {
  // Node's fetch waits minutes for a wedged server; the caller (a restore spinner) waits with it.
  const signals: (AbortSignal | null | undefined)[] = [];
  const wedged: Record<string, FetchLike> = {
    // Honors the signal, as the global fetch does.
    "no headers": (_url, init) => {
      signals.push(init.signal);
      return new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
    },
    // Ignores it, as a hand-written fetch may.
    "ignores the signal": () => new Promise(() => {}),
    // Headers, then a body that never ends.
    "no body": async () => new Response(new ReadableStream({ start() {} }), { status: 200 }),
  };
  for (const [name, fetch] of Object.entries(wedged)) {
    const started = Date.now();
    const err = await clientWith(fetch, 50).getSubscriber("u1").catch((e) => e);
    expect({ name, isRevenuRatError: err instanceof RevenuRatError }).toEqual({ name, isRevenuRatError: true });
    expect({ name, code: err.code, status: err.status }).toEqual({ name, code: "timeout", status: undefined });
    expect(Date.now() - started).toBeLessThan(2_000);
  }
  expect(signals).toHaveLength(1);
  expect(signals[0]).toBeInstanceOf(AbortSignal);
  expect(signals[0]?.aborted).toBe(true);

  // 10 s unless set; a nonsense value is refused up front.
  expect(() => clientWith(wedged["ignores the signal"]!, 0)).toThrow(TypeError);
  expect(() => clientWith(wedged["ignores the signal"]!, Number.NaN)).toThrow(TypeError);
});

test("an import batch gets timeoutMs per item: RevenuRat reads each one from Apple before it answers", async () => {
  // 100 Apple reads take far longer than one call's limit; a batch cut off there could never finish.
  const slowImport: FetchLike = async (_url, init) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const { items } = JSON.parse(String(init.body)) as { items: object[] };
    return Response.json({ results: items.map((item) => ({ ...item, outcome: "claimed" })) });
  };
  const items = ["u1", "u2", "u3", "u4", "u5", "u6"].map((app_user_id) => ({ app_user_id, original_transaction_id: "1000" }));
  expect(await clientWith(slowImport, 50).importSubscriptions(items)).toHaveLength(6); // 150 ms > 50 ms, < 6 × 50 ms
});

test("an unreachable RevenuRat is a network RevenuRatError, so every failure is one", async () => {
  // What Node's fetch throws for a refused connection or DNS failure.
  const cause = new Error("connect ECONNREFUSED 127.0.0.1:443");
  const unreachable: FetchLike = async () => {
    throw new TypeError("fetch failed", { cause });
  };
  const err = await clientWith(unreachable).getSubscriber("u1").catch((e) => e);
  expect(err).toBeInstanceOf(RevenuRatError);
  expect(err).toMatchObject({ code: "network", status: undefined });
  expect(err.message).toContain("fetch failed");
  expect(err.cause).toBeInstanceOf(TypeError);

  // A connection dropped while the body streams in.
  const dropped: FetchLike = async () =>
    new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("terminated")) }), { status: 200 });
  const midBody = await clientWith(dropped).getSubscriber("u1").catch((e) => e);
  expect(midBody).toBeInstanceOf(RevenuRatError);
  expect(midBody).toMatchObject({ code: "network", status: undefined });
});

test("deleteSubscriber and recordOpen take RevenuRat's 204, a call that answers JSON still needs its object", async () => {
  // hxh's server: DELETE on every account deletion, POST /v1/usage once per user per day (refund defense).
  const { calls, client } = fakeRevenuRat(() => [204, undefined]);
  const id = "4f9c1b0e-8d2a-4c4e-9a63-2b7d0f1e5a10";
  expect(await client.deleteSubscriber(id)).toBeUndefined();
  expect(await client.deleteSubscriber(id)).toBeUndefined(); // repeatable: RevenuRat answers 204 again
  expect(await client.recordOpen(id)).toBeUndefined();
  expect(calls.map((c) => `${c.method} ${c.url.pathname} ${c.auth} ${c.body}`)).toEqual([
    `DELETE /v1/subscribers/${id} Bearer sk_test undefined`,
    `DELETE /v1/subscribers/${id} Bearer sk_test undefined`,
    // No session_seconds key: that form adds session time, and an explicit null is a 400.
    `POST /v1/usage Bearer sk_test {"app_user_id":"${id}"}`,
  ]);

  // Refusals still throw, with RevenuRat's status (its 400 for a non-UUID id carries no code).
  const refused = fakeRevenuRat(() => [400, { error: "app_user_id must be a valid UUID" }]).client;
  for (const call of [refused.deleteSubscriber("nope"), refused.recordOpen("nope")]) {
    const err = await call.catch((e) => e);
    expect(err).toBeInstanceOf(RevenuRatError);
    expect(err).toMatchObject({ code: "http_400", status: 400, message: "app_user_id must be a valid UUID" });
  }

  // A JSON call answered without a body is not taken for an answer.
  const empty = await client.getSubscriber(id).catch((e) => e);
  expect(empty).toBeInstanceOf(RevenuRatError);
  expect(empty).toMatchObject({ code: "invalid_response", status: 204 });
});
