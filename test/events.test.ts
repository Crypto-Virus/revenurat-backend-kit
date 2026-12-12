import { expect, test } from "bun:test";
import { parseEvent, RevenuRatError } from "../src/index.js";
import { BODIES } from "./fixtures.js";

test("reads the body RevenuRat sends for every event type", () => {
  for (const [type, body] of Object.entries(BODIES)) {
    expect(parseEvent(JSON.parse(JSON.stringify(body))).type).toBe(type as keyof typeof BODIES);
  }
});

test("refuses what a handler would mis-credit: unknown types, missing keys, wrong version", () => {
  const { purchase: _p, ...noPurchase } = BODIES["purchase.completed"];
  const { transfer: _t, ...noTransfer } = BODIES["subscription.transferred"];
  const bad: unknown[] = [
    null,
    [],
    { ...BODIES["customer.updated"], type: "purchase.exploded" },
    { ...BODIES["customer.updated"], id: "" },
    { ...BODIES["customer.updated"], api_version: 1 },
    { ...BODIES["customer.updated"], customer: {} },
    noPurchase,
    { ...BODIES["purchase.refunded"], purchase: { ...BODIES["purchase.refunded"].purchase, id: undefined } },
    { ...BODIES["purchase.completed"], purchase: { ...BODIES["purchase.completed"].purchase, quantity: "1" } },
    noTransfer,
    // pushup-warrior and hxh need a JSON boolean
    { ...BODIES["entitlement.updated"], entitled: "true" },
    { ...BODIES["entitlement.updated"], app_user_id: undefined },
  ];
  for (const value of bad) {
    expect(() => parseEvent(value)).toThrow(RevenuRatError);
  }
});
