import { expect, test } from "bun:test";
import { parseEvent, RevenuRatError } from "../src/index.js";
import { EVENTS } from "./fixtures.js";

test("parses every event type as sent", () => {
  for (const [type, event] of Object.entries(EVENTS)) {
    const parsed = parseEvent(JSON.parse(JSON.stringify(event)));
    expect(parsed.type).toBe(type as keyof typeof EVENTS);
    expect(parsed).toEqual(event);
  }
});

test("refuses what a handler would mis-credit: unknown types, missing keys, wrong version", () => {
  const { purchase: _p, ...noPurchase } = EVENTS["purchase.completed"];
  const { transfer: _t, ...noTransfer } = EVENTS["subscription.transferred"];
  const bad: unknown[] = [
    null,
    [],
    { ...EVENTS["customer.updated"], type: "purchase.exploded" },
    { ...EVENTS["customer.updated"], id: "" },
    { ...EVENTS["customer.updated"], api_version: 1 },
    { ...EVENTS["customer.updated"], customer: {} },
    noPurchase,
    { ...EVENTS["purchase.refunded"], purchase: { ...EVENTS["purchase.refunded"].purchase, id: undefined } },
    { ...EVENTS["purchase.completed"], purchase: { ...EVENTS["purchase.completed"].purchase, quantity: "1" } },
    noTransfer,
    // pushup-warrior and hxh need a JSON boolean
    { ...EVENTS["entitlement.updated"], entitled: "true" },
    { ...EVENTS["entitlement.updated"], app_user_id: undefined },
  ];
  for (const value of bad) {
    expect(() => parseEvent(value)).toThrow(RevenuRatError);
  }
});
