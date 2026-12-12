import { expect, test } from "bun:test";
import { RevenuRatClient, RevenuRatError, type FeedEvent, type FetchLike, type ImportItem } from "../src/index.js";
import { EVENTS } from "./fixtures.js";

interface Call {
  method: string;
  url: URL;
  auth: string | null;
  body: unknown;
}

/** A stand-in RevenuRat: `answer` gets each request and returns [status, JSON]. */
function fakeRevenuRat(answer: (call: Call) => [number, unknown]) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = {
      method: init.method ?? "GET",
      url: new URL(url),
      auth: new Headers(init.headers).get("authorization"),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const [status, json] = answer(call);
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

async function collect(events: AsyncIterable<FeedEvent>, into: FeedEvent[]) {
  for await (const event of events) into.push(event);
}

test("eventsSince pages through the feed by next_after, from the start or a saved cursor", async () => {
  const all = Object.values(EVENTS).map(feedItem);
  // Pages of three, as RevenuRat serves them: after = the last item's cursor.
  const { calls, client } = fakeRevenuRat(({ url }) => {
    const after = url.searchParams.get("after");
    const from = after ? Number(after.slice(3)) + 1 : 0;
    const page = all.slice(from, from + 3);
    return [200, { events: page, has_more: from + 3 < all.length, next_after: page.at(-1)?.cursor ?? after }];
  });

  const got: FeedEvent[] = [];
  await collect(client.eventsSince(), got);
  expect(got.map((e) => e.payload)).toEqual(Object.values(EVENTS));
  expect(got.map((e) => e.cursor)).toEqual(all.map((e) => e.cursor));
  expect(calls.map((c) => `${c.method} ${c.url.pathname} after=${c.url.searchParams.get("after")}`)).toEqual([
    "GET /v1/events after=null",
    "GET /v1/events after=fc_2",
    "GET /v1/events after=fc_5",
  ]);
  expect(calls.every((c) => c.auth === "Bearer sk_test" && c.url.searchParams.get("limit") === "500")).toBe(true);

  // Resume after downtime from the last cursor saved: nothing before it again.
  calls.length = 0;
  const resumed: FeedEvent[] = [];
  await collect(client.eventsSince("fc_4"), resumed);
  expect(resumed.map((e) => e.id)).toEqual(all.slice(5).map((e) => e.id));
  expect(calls).toHaveLength(1);
});

test("eventsSince stops at an event it can't read and at RevenuRat's errors, never skipping past them", async () => {
  const unknown = { ...EVENTS["customer.updated"], id: "evt_new", type: "customer.exploded" };
  const page = [EVENTS["purchase.completed"], unknown, EVENTS["purchase.refunded"]].map(feedItem);
  const { client } = fakeRevenuRat(() => [200, { events: page, has_more: false, next_after: "fc_2" }]);
  const got: FeedEvent[] = [];
  const err = await collect(client.eventsSince(), got).catch((e) => e);
  expect(err).toBeInstanceOf(RevenuRatError);
  expect(err.code).toBe("invalid_event");
  expect(got.map((e) => e.cursor)).toEqual(["fc_0"]);

  // An event id instead of a cursor: RevenuRat's 400 with its code.
  const refused = fakeRevenuRat(() => [400, { error: "after takes next_after", code: "invalid_cursor" }]).client;
  const cursorErr = await collect(refused.eventsSince("evt_123"), []).catch((e) => e);
  expect(cursorErr).toMatchObject({ code: "invalid_cursor", status: 400 });
});

test("importSubscriptions sends every item in batches of 100 and returns every outcome", async () => {
  const items: ImportItem[] = Array.from({ length: 250 }, (_, i) => ({
    app_user_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    original_transaction_id: String(2000000000000000 + i),
  }));
  const { calls, client } = fakeRevenuRat(({ body }) => {
    const sent = (body as { items: ImportItem[] }).items;
    return [200, { results: sent.map((item) => ({ ...item, outcome: "claimed" })) }];
  });
  const results = await client.importSubscriptions(items);
  expect(calls.map((c) => [c.method, c.url.pathname, (c.body as { items: unknown[] }).items.length])).toEqual([
    ["POST", "/v1/import", 100],
    ["POST", "/v1/import", 100],
    ["POST", "/v1/import", 50],
  ]);
  expect(results.map((r) => r.original_transaction_id)).toEqual(items.map((i) => i.original_transaction_id));
});
