import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { handle } from "../src/app.js";
import { findPlan, settlePlan } from "../src/plans.js";
import { stripeSignatureOk } from "../src/billing.js";
import { cookieOf, makeDeps } from "./app.test.js";
import { createHmac } from "node:crypto";

test("planos publicos trazem Standard, Plus e Pro", async () => {
  const deps = makeDeps();
  const listed = await handle({ method: "GET", path: "/v1/billing/plans", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(listed.status, 200);
  const body = listed.body as { plans: { id: string; monthly_usd: number; credits: number }[]; topup: { min_usd: number; packs: { id: string; usd: number; credits: number; subscription_credits: number }[] } };
  assert.deepEqual(body.plans.map((plan) => plan.id), ["standard", "plus", "pro"]);
  assert.equal(findPlan("standard")?.credits, 1900);
  assert.equal(findPlan("plus")?.monthly_usd, 49);
  assert.equal(findPlan("pro")?.credits, 9900);
  assert.equal(body.topup.min_usd, 20);
  assert.deepEqual(body.topup.packs.map((pack) => pack.id), ["p20", "p50", "p100"]);
  assert.equal(body.topup.packs[0].usd, 20);
  assert.ok(body.topup.packs[0].credits < body.topup.packs[0].subscription_credits);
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

test("pacote avulso so abre checkout com plano ativo e credita uma vez", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, stripeKey: "sk_test", stripeWebhookSecret: "whsec_teste" };
  await handle(post("/v1/auth/register", { email: "lia@invente.ai", password: "senha-forte" }), deps);
  const verify = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token: verify }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "lia@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const denied = await handle({ method: "POST", path: "/v1/billing/topup", query: new URLSearchParams(), headers: {}, body: { pack: "p20" }, cookies }, deps);
  assert.equal(denied.status, 409);
  const user = await deps.store.findUserByEmail("lia@invente.ai");
  if (!user) throw new Error("conta");
  user.plan = "plus";
  user.plan_status = "active";
  user.stripe_customer_id = "cus_topup";
  await deps.store.saveUser(user);
  await deps.store.savePlatform({ stripe_prices: { "topup:p20": "price_p20" } });
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("/prices/price_p20")) {
      return new Response(JSON.stringify({ id: "price_p20", type: "one_time", unit_amount: 2000, currency: "usd", recurring: null }), { status: 200 });
    }
    if (String(input).includes("/checkout/sessions")) {
      return new Response(JSON.stringify({ id: "cs_topup", url: "https://checkout.stripe.test/topup" }), { status: 200 });
    }
    return original(input);
  }) as typeof fetch;
  try {
    const opened = await handle({ method: "POST", path: "/v1/billing/topup", query: new URLSearchParams(), headers: {}, body: { pack: "p20" }, cookies }, deps);
    assert.equal(opened.status, 200);
    assert.equal((opened.body as { url: string }).url, "https://checkout.stripe.test/topup");
    const credits = (opened.body as { quote: { credits: number } }).quote.credits;
    const paid = await postStripe(deps, {
      id: "evt_topup",
      type: "checkout.session.completed",
      data: { object: { mode: "payment", payment_status: "paid", amount_total: 2000, customer: "cus_topup", client_reference_id: user.id, metadata: { kind: "topup", pack: "p20", credits: String(credits), usd: "20", user_id: user.id } } },
    });
    assert.equal(paid.status, 200);
    assert.equal((await deps.store.findUserById(user.id))?.token_balance, credits);
    const again = await postStripe(deps, {
      id: "evt_topup",
      type: "checkout.session.completed",
      data: { object: { mode: "payment", payment_status: "paid", amount_total: 2000, customer: "cus_topup", metadata: { kind: "topup", pack: "p20", credits: String(credits), usd: "20", user_id: user.id } } },
    });
    assert.equal((again.body as { duplicate?: boolean }).duplicate, true);
    assert.equal((await deps.store.findUserById(user.id))?.token_balance, credits);
    assert.equal((await deps.store.findUserById(user.id))?.cycle_credits ?? 0, 0);
  } finally {
    globalThis.fetch = original;
  }
});


test("pacote avulso cria Additional Package com preco unico", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, stripeKey: "sk_test", stripeWebhookSecret: "whsec_teste" };
  await handle(post("/v1/auth/register", { email: "nara@invente.ai", password: "senha-forte" }), deps);
  const verify = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token: verify }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "nara@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const user = await deps.store.findUserByEmail("nara@invente.ai");
  if (!user) throw new Error("conta");
  user.plan = "standard";
  user.plan_status = "active";
  user.stripe_customer_id = "cus_pack";
  await deps.store.saveUser(user);
  const calls: { url: string; body: string }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const raw = init?.body;
    const body = typeof raw === "string" ? raw : raw instanceof URLSearchParams ? raw.toString() : "";
    calls.push({ url, body });
    if (url.includes("/products")) {
      if ((init?.method || "GET") === "GET") return new Response(JSON.stringify({ data: [] }), { status: 200 });
      return new Response(JSON.stringify({ id: "prod_additional", name: "Additional Package" }), { status: 200 });
    }
    if (url.includes("/prices")) {
      if ((init?.method || "GET") === "GET") return new Response(JSON.stringify({ data: [] }), { status: 200 });
      return new Response(JSON.stringify({ id: "price_additional_p20", type: "one_time", unit_amount: 2000, currency: "usd" }), { status: 200 });
    }
    if (url.includes("/checkout/sessions")) {
      return new Response(JSON.stringify({ id: "cs_pack", url: "https://checkout.stripe.test/pack" }), { status: 200 });
    }
    return original(input, init);
  }) as typeof fetch;
  try {
    const opened = await handle({ method: "POST", path: "/v1/billing/topup", query: new URLSearchParams(), headers: {}, body: { pack: "p20" }, cookies }, deps);
    assert.equal(opened.status, 200);
    const product = calls.find((call) => call.url.endsWith("/products") && call.body.includes("name="));
    const price = calls.find((call) => call.url.endsWith("/prices") && call.body.includes("unit_amount="));
    const checkout = calls.find((call) => call.url.includes("/checkout/sessions"));
    assert.equal(Boolean(product?.body.includes("name=Additional+Package") || product?.body.includes("name=Additional%20Package")), true);
    assert.equal(price?.body.includes("recurring"), false);
    assert.equal(checkout?.body.includes("mode=payment"), true);
    assert.equal(checkout?.body.includes("mode=subscription"), false);
  } finally {
    globalThis.fetch = original;
  }
});

function post(path: string, body: unknown) {
  return { method: "POST", path, query: new URLSearchParams(), headers: {}, body, cookies: {} };
}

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
