import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { handle } from "../src/app.js";
import { findPlan, settlePlan } from "../src/plans.js";
import { stripeSignatureOk } from "../src/billing.js";
import { makeDeps } from "./app.test.js";
import { createHmac } from "node:crypto";

test("planos publicos trazem Standard, Plus e Pro", async () => {
  const deps = makeDeps();
  const listed = await handle({ method: "GET", path: "/v1/billing/plans", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(listed.status, 200);
  const body = listed.body as { plans: { id: string; monthly_usd: number; credits: number }[]; topup: string };
  assert.deepEqual(body.plans.map((plan) => plan.id), ["standard", "plus", "pro"]);
  assert.equal(findPlan("standard")?.credits, 1900);
  assert.equal(findPlan("plus")?.monthly_usd, 49);
  assert.equal(findPlan("pro")?.credits, 9900);
  assert.equal(body.topup, "em_breve");
});

test("admin aceita hash bcrypt e credito do ciclo expira", async () => {
  const deps = makeDeps();
  const hash = bcrypt.hashSync("senha-admin", 4);
  deps.config = { ...deps.config, adminPassword: hash };
  const denied = await handle({ method: "POST", path: "/v1/admin/login", query: new URLSearchParams(), headers: {}, body: { password: "123mudar" }, cookies: {} }, deps);
  assert.equal(denied.status, 401);
  const logged = await handle({ method: "POST", path: "/v1/admin/login", query: new URLSearchParams(), headers: {}, body: { password: "senha-admin" }, cookies: {} }, deps);
  assert.equal(logged.status, 200);
  const user = {
    id: "user-plan",
    email: "bia@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: "2026-12-01T00:00:00.000Z",
    token_balance: 400,
    credit_unit: "usd_cent" as const,
    cycle_credits: 250,
    cycle_ends_at: "2026-12-20T00:00:00.000Z",
    plan: "standard" as const,
    plan_status: "canceled" as const,
  };
  assert.equal(settlePlan(user, new Date("2026-12-28T00:00:00.000Z")), true);
  assert.equal(user.token_balance, 150);
  assert.equal(user.cycle_credits, 0);
});

test("webhook do Stripe so entra com assinatura valida", () => {
  const payload = "{\"id\":\"evt_1\"}";
  const secret = "whsec_teste";
  const timestamp = "1710000000";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  assert.equal(stripeSignatureOk(payload, `t=${timestamp},v1=${signature}`, secret), true);
  assert.equal(stripeSignatureOk(payload, `t=${timestamp},v1=abcd`, secret), false);
});

test("assinatura nova avisa o e-mail de cobranca e a renovacao nao", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, stripeKey: "sk_test", stripeWebhookSecret: "whsec_teste", billingAlertEmail: "guilherme@wedisclaimer.com.br" };
  await deps.store.saveUser({
    id: "user-sub",
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: "2026-12-01T00:00:00.000Z",
    token_balance: 0,
    stripe_customer_id: "cus_1",
  });
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("/subscriptions/sub_1")) {
      return new Response(JSON.stringify({ id: "sub_1", metadata: { plan: "plus", interval: "month", user_id: "user-sub" }, current_period_end: 1800000000 }), { status: 200 });
    }
    return original(input);
  }) as typeof fetch;
  try {
    const created = await postStripe(deps, {
      id: "evt_create",
      type: "invoice.paid",
      data: { object: { customer: "cus_1", subscription: "sub_1", billing_reason: "subscription_create", amount_paid: 4900, currency: "usd" } },
    });
    assert.equal(created.status, 200);
    assert.equal(deps.sent.length, 1);
    assert.equal(deps.sent[0].to, "guilherme@wedisclaimer.com.br");
    assert.match(deps.sent[0].text, /ana@invente.ai/);
    assert.match(deps.sent[0].text, /Plus/);
    const renewed = await postStripe(deps, {
      id: "evt_cycle",
      type: "invoice.paid",
      data: { object: { customer: "cus_1", subscription: "sub_1", billing_reason: "subscription_cycle", amount_paid: 4900, currency: "usd" } },
    });
    assert.equal(renewed.status, 200);
    assert.equal(deps.sent.length, 1);
  } finally {
    globalThis.fetch = original;
  }
});

async function postStripe(deps: ReturnType<typeof makeDeps>, event: unknown) {
  const payload = JSON.stringify(event);
  const timestamp = "1710000000";
  const signature = createHmac("sha256", deps.config.stripeWebhookSecret).update(`${timestamp}.${payload}`).digest("hex");
  return handle({
    method: "POST",
    path: "/v1/hooks/stripe",
    query: new URLSearchParams(),
    headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
    body: event,
    rawBody: payload,
    cookies: {},
  }, deps);
}
