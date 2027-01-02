import assert from "node:assert/strict";
import test from "node:test";
import { quotePack, TOPUP_CREDITS_PER_USD, TOPUP_PACKS } from "../src/topup.js";

test("pacote avulso rende menos credito que a assinatura e respeita o minimo", () => {
  assert.equal(TOPUP_PACKS[0].usd, 20);
  const pack = quotePack("p20", 5.72);
  assert.equal(pack.usd, 20);
  assert.ok(pack.credits <= 20 * TOPUP_CREDITS_PER_USD);
  assert.ok(pack.credits < pack.subscription_credits);
  assert.ok(pack.credit_usd > 0.01);
  assert.ok(pack.net_usd > 0);
  const bigger = quotePack("p100", 5.72);
  assert.ok(bigger.credits > pack.credits);
});
