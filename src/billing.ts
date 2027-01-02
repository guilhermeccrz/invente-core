import { createHmac, timingSafeEqual } from "node:crypto";
import { addMonth, findPlan, grantCycle, PLANS, settlePlan, type PlanId, type PlanInterval } from "./plans.js";
import { findPack, listPackQuotes, quotePack, usdBrlRate, type TopupPackId } from "./topup.js";
import { notify } from "./email/notify.js";
import type { AppRequest, AppResponse, Deps } from "./app.js";
import type { User } from "./store.js";

type StripeObject = Record<string, unknown>;

export async function routeBilling(req: AppRequest, deps: Deps): Promise<AppResponse | null> {
  const { method, path } = req;
  if (method === "GET" && path === "/v1/billing/plans") return json(200, { credit_usd: 0.01, plans: PLANS, topup: await listPackQuotes() });
  if (method === "GET" && path === "/v1/billing/topup") return json(200, await listPackQuotes());
  if (method === "POST" && path === "/v1/billing/checkout") return checkout(req, deps);
  if (method === "POST" && path === "/v1/billing/topup") return topupCheckout(req, deps);
  if (method === "POST" && path === "/v1/billing/portal") return portal(req, deps);
  if (method === "POST" && path === "/v1/hooks/stripe") return stripeHook(req, deps);
  return null;
}

export async function prepareUser(user: User, deps: Deps): Promise<User> {
  if (settlePlan(user, deps.now())) await deps.store.saveUser(user);
  return user;
}

async function topupCheckout(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  if (!deps.config.stripeKey) return json(503, { error: "pagamento_nao_configurado" });
  if (user.billing_frozen) return json(409, { error: "cobranca_suspensa" });
  if (user.plan_status !== "active") return json(409, { error: "plano_necessario" });
  const pack = findPack(readString(req.body, "pack"));
  if (!pack) return json(400, { error: "dados_invalidos" });
  const quote = quotePack(pack.id, await usdBrlRate());
  const price = await ensureTopupPrice(deps, pack.id, pack.usd);
  const customer = await ensureCustomer(deps, user);
  const session = await stripe(deps.config.stripeKey, "checkout/sessions", {
    mode: "payment",
    customer,
    success_url: `${deps.config.publicAppUrl}/studio/billing?topup=1`,
    cancel_url: `${deps.config.publicAppUrl}/studio/billing`,
    client_reference_id: user.id,
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    "metadata[user_id]": user.id,
    "metadata[kind]": "topup",
    "metadata[pack]": pack.id,
    "metadata[credits]": String(quote.credits),
    "metadata[usd]": String(quote.usd),
    "metadata[usd_brl]": String(quote.usd_brl),
  });
  const url = typeof session.url === "string" ? session.url : "";
  if (!url) return json(502, { error: "checkout_indisponivel" });
  return json(200, { url, quote });
}

async function checkout(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  if (!deps.config.stripeKey) return json(503, { error: "pagamento_nao_configurado" });
  const plan = findPlan(readString(req.body, "plan"));
  const interval = readString(req.body, "interval") === "year" ? "year" : "month";
  if (!plan) return json(400, { error: "dados_invalidos" });
  const price = await ensurePrice(deps, plan.id, interval);
  const customer = await ensureCustomer(deps, user);
  const session = await stripe(deps.config.stripeKey, "checkout/sessions", {
    mode: "subscription",
    customer,
    success_url: `${deps.config.publicAppUrl}/studio/billing?ok=1`,
    cancel_url: `${deps.config.publicAppUrl}/pricing`,
    client_reference_id: user.id,
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    "metadata[user_id]": user.id,
    "metadata[plan]": plan.id,
    "metadata[interval]": interval,
    "subscription_data[metadata][user_id]": user.id,
    "subscription_data[metadata][plan]": plan.id,
    "subscription_data[metadata][interval]": interval,
  });
  const url = typeof session.url === "string" ? session.url : "";
  if (!url) return json(502, { error: "checkout_indisponivel" });
  return json(200, { url });
}

async function portal(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  if (!deps.config.stripeKey || !user.stripe_customer_id) return json(409, { error: "assinatura_ausente" });
  const session = await stripe(deps.config.stripeKey, "billing_portal/sessions", {
    customer: user.stripe_customer_id,
    return_url: `${deps.config.publicAppUrl}/studio/billing`,
  });
  const url = typeof session.url === "string" ? session.url : "";
  if (!url) return json(502, { error: "checkout_indisponivel" });
  return json(200, { url });
}

async function stripeHook(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (!deps.config.stripeWebhookSecret || !req.rawBody) return json(400, { error: "assinatura_invalida" });
  if (!stripeSignatureOk(req.rawBody, req.headers["stripe-signature"] || "", deps.config.stripeWebhookSecret)) {
    return json(400, { error: "assinatura_invalida" });
  }
  const event = req.body && typeof req.body === "object" ? req.body as StripeObject : null;
  const eventId = typeof event?.id === "string" ? event.id : "";
  const type = typeof event?.type === "string" ? event.type : "";
  if (!eventId || !type) return json(400, { error: "dados_invalidos" });
  if (await deps.store.hasBillingEvent(eventId)) return json(200, { ok: true, duplicate: true });
  const object = event?.data && typeof event.data === "object" ? (event.data as { object?: StripeObject }).object : undefined;
  if (type === "invoice.paid" && object) await onInvoicePaid(deps, object);
  if (type === "checkout.session.completed" && object) await onCheckoutPaid(deps, object);
  if ((type === "customer.subscription.updated" || type === "customer.subscription.deleted") && object) await onSubscription(deps, object, type === "customer.subscription.deleted");
  if ((type === "charge.refunded" || type === "charge.dispute.created") && object) await onReversal(deps, object);
  await deps.store.saveBillingEvent(eventId);
  return json(200, { ok: true });
}

async function onInvoicePaid(deps: Deps, invoice: StripeObject): Promise<void> {
  const customer = stringOf(invoice.customer);
  const subscriptionId = stringOf(invoice.subscription) || stringOf((invoice.parent as StripeObject | undefined)?.subscription_details && ((invoice.parent as StripeObject).subscription_details as StripeObject).subscription);
  const user = (customer ? await deps.store.findUserByStripeCustomer(customer) : null) ?? await userFromSubscription(deps, subscriptionId);
  if (!user) return;
  const subscription = subscriptionId ? await stripeGet(deps.config.stripeKey, `subscriptions/${subscriptionId}`) : null;
  const planId = stringOf(subscription?.metadata && (subscription.metadata as StripeObject).plan) || user.plan || "";
  const interval = (stringOf(subscription?.metadata && (subscription.metadata as StripeObject).interval) || user.plan_interval || "month") as PlanInterval;
  const plan = findPlan(planId);
  if (!plan) return;
  const previousSubscription = user.stripe_subscription_id || "";
  const now = deps.now().toISOString();
  user.plan = plan.id;
  user.plan_interval = interval;
  user.plan_status = "active";
  user.stripe_subscription_id = subscriptionId || user.stripe_subscription_id;
  user.billing_frozen = false;
  if (interval === "year") {
    grantCycle(user, plan.credits, addMonth(now));
    user.drips_left = 11;
    user.next_drip_at = addMonth(now);
  } else {
    const periodEnd = unixIso(subscription?.current_period_end) || addMonth(now);
    grantCycle(user, plan.credits, periodEnd);
    user.drips_left = 0;
    user.next_drip_at = null;
  }
  await deps.store.saveUser(user);
  await deps.store.adjustTokens({
    userId: user.id,
    delta: 0,
    at: now,
    reason: "assinatura",
    jobId: null,
    note: `${plan.id}:${interval}`,
  });
  const reason = stringOf(invoice.billing_reason);
  const isNew = reason === "subscription_create" || (!reason && Boolean(subscriptionId) && previousSubscription !== subscriptionId);
  if (isNew && deps.config.billingAlertEmail) {
    const paid = typeof invoice.amount_paid === "number" ? invoice.amount_paid : 0;
    const currency = stringOf(invoice.currency).toUpperCase() || "USD";
    const amount = `${currency} ${(paid / 100).toFixed(2)}`;
    try {
      await notify(deps.mailer, {
        kind: "subscription",
        to: deps.config.billingAlertEmail,
        email: user.email,
        plan: plan.label,
        interval,
        amount,
      });
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
    }
  }
}

async function onCheckoutPaid(deps: Deps, session: StripeObject): Promise<void> {
  if (stringOf(session.mode) !== "payment") return;
  if (stringOf(session.payment_status) && stringOf(session.payment_status) !== "paid") return;
  const metadata = session.metadata && typeof session.metadata === "object" ? session.metadata as StripeObject : {};
  if (stringOf(metadata.kind) !== "topup") return;
  const pack = findPack(stringOf(metadata.pack));
  const credits = Number(metadata.credits);
  const usd = Number(metadata.usd);
  if (!pack || !Number.isInteger(credits) || credits <= 0 || usd !== pack.usd) return;
  const paid = typeof session.amount_total === "number" ? session.amount_total : 0;
  if (paid && paid !== pack.usd * 100) return;
  const userId = stringOf(metadata.user_id) || stringOf(session.client_reference_id);
  const customer = stringOf(session.customer);
  const user = (userId ? await deps.store.findUserById(userId) : null) ?? (customer ? await deps.store.findUserByStripeCustomer(customer) : null);
  if (!user || user.deleted_at) return;
  await deps.store.adjustTokens({
    userId: user.id,
    delta: credits,
    at: deps.now().toISOString(),
    reason: "recarga",
    jobId: null,
    note: `${pack.id}:${credits}`,
  });
}

async function onSubscription(deps: Deps, subscription: StripeObject, deleted: boolean): Promise<void> {
  const customer = stringOf(subscription.customer);
  const user = customer ? await deps.store.findUserByStripeCustomer(customer) : null;
  if (!user) return;
  const status = stringOf(subscription.status);
  user.stripe_subscription_id = stringOf(subscription.id) || user.stripe_subscription_id;
  user.plan = (findPlan(stringOf((subscription.metadata as StripeObject | undefined)?.plan))?.id || user.plan) ?? null;
  user.plan_interval = stringOf((subscription.metadata as StripeObject | undefined)?.interval) === "year" ? "year" : user.plan_interval || "month";
  if (deleted || status === "canceled" || status === "unpaid") user.plan_status = "canceled";
  else if (status === "past_due") user.plan_status = "past_due";
  else if (status === "active" || status === "trialing") user.plan_status = "active";
  await deps.store.saveUser(user);
}

async function onReversal(deps: Deps, charge: StripeObject): Promise<void> {
  const customer = stringOf(charge.customer);
  const user = customer ? await deps.store.findUserByStripeCustomer(customer) : null;
  if (!user) return;
  user.billing_frozen = true;
  const leftover = Math.max(0, user.cycle_credits ?? 0);
  if (leftover > 0) {
    await deps.store.adjustTokens({
      userId: user.id,
      delta: -Math.min(leftover, user.token_balance ?? 0),
      at: deps.now().toISOString(),
      reason: "estorno",
      jobId: null,
      note: "stripe_estorno",
    });
    user.cycle_credits = 0;
    user.token_balance = Math.max(0, (user.token_balance ?? 0) - leftover);
  }
  await deps.store.saveUser(user);
}

async function userFromSubscription(deps: Deps, subscriptionId: string): Promise<User | null> {
  if (!subscriptionId || !deps.config.stripeKey) return null;
  const subscription = await stripeGet(deps.config.stripeKey, `subscriptions/${subscriptionId}`);
  const userId = stringOf((subscription.metadata as StripeObject | undefined)?.user_id);
  return userId ? deps.store.findUserById(userId) : null;
}

async function ensureCustomer(deps: Deps, user: User): Promise<string> {
  if (user.stripe_customer_id) return user.stripe_customer_id;
  const created = await stripe(deps.config.stripeKey, "customers", {
    email: user.email,
    "metadata[user_id]": user.id,
  });
  const id = stringOf(created.id);
  if (!id) throw new Error("stripe_customer");
  user.stripe_customer_id = id;
  await deps.store.saveUser(user);
  return id;
}

const TOPUP_PRODUCT_NAME = "Additional Package";

async function ensureTopupPrice(deps: Deps, packId: TopupPackId, usd: number): Promise<string> {
  const platform = ((await deps.store.readPlatform()) || {}) as { stripe_prices?: Record<string, string> };
  const key = `topup:${packId}`;
  const cached = platform.stripe_prices?.[key];
  if (cached && await isOneTimeTopupPrice(deps, cached, usd)) return cached;
  const product = await ensureTopupProduct(deps);
  const priceId = await findOrCreateTopupPrice(deps, product, packId, usd);
  platform.stripe_prices = { ...(platform.stripe_prices || {}), [key]: priceId };
  await deps.store.savePlatform(platform);
  return priceId;
}

async function isOneTimeTopupPrice(deps: Deps, priceId: string, usd: number): Promise<boolean> {
  const price = await stripeGet(deps.config.stripeKey, `prices/${priceId}`);
  return stringOf(price.id) === priceId
    && stringOf(price.type) === "one_time"
    && !price.recurring
    && Number(price.unit_amount) === usd * 100
    && stringOf(price.currency) === "usd";
}

async function ensureTopupProduct(deps: Deps): Promise<string> {
  const products = await stripeList(deps.config.stripeKey, "products?limit=100&active=true");
  const found = products.find((item) => stringOf(item.name) === TOPUP_PRODUCT_NAME);
  const existing = found ? stringOf(found.id) : "";
  if (existing) return existing;
  const created = await stripe(deps.config.stripeKey, "products", {
    name: TOPUP_PRODUCT_NAME,
    "metadata[kind]": "topup",
  });
  const id = stringOf(created.id);
  if (!id) throw new Error("stripe_product");
  return id;
}

async function findOrCreateTopupPrice(deps: Deps, productId: string, packId: TopupPackId, usd: number): Promise<string> {
  const prices = await stripeList(deps.config.stripeKey, `prices?product=${encodeURIComponent(productId)}&limit=100&active=true`);
  const found = prices.find((item) => {
    const metadata = item.metadata && typeof item.metadata === "object" ? item.metadata as StripeObject : {};
    return stringOf(item.type) === "one_time"
      && !item.recurring
      && Number(item.unit_amount) === usd * 100
      && stringOf(item.currency) === "usd"
      && stringOf(metadata.pack) === packId;
  });
  const existing = found ? stringOf(found.id) : "";
  if (existing) return existing;
  const created = await stripe(deps.config.stripeKey, "prices", {
    product: productId,
    currency: "usd",
    unit_amount: String(usd * 100),
    nickname: `${TOPUP_PRODUCT_NAME} US$ ${usd}`,
    "metadata[kind]": "topup",
    "metadata[pack]": packId,
  });
  if (created.recurring || (stringOf(created.type) && stringOf(created.type) !== "one_time")) throw new Error("stripe_price");
  const priceId = stringOf(created.id);
  if (!priceId) throw new Error("stripe_price");
  return priceId;
}

async function ensurePrice(deps: Deps, planId: PlanId, interval: PlanInterval): Promise<string> {
  const plan = findPlan(planId);
  if (!plan) throw new Error("plano_invalido");
  const platform = ((await deps.store.readPlatform()) || {}) as { stripe_prices?: Record<string, string> };
  const key = `${planId}:${interval}`;
  if (platform.stripe_prices?.[key]) return platform.stripe_prices[key];
  const product = await stripe(deps.config.stripeKey, "products", {
    name: `Invente.ai ${plan.label}`,
    "metadata[plan]": plan.id,
  });
  const price = await stripe(deps.config.stripeKey, "prices", {
    product: stringOf(product.id),
    currency: "usd",
    unit_amount: String((interval === "year" ? plan.annual_usd : plan.monthly_usd) * 100),
    "recurring[interval]": interval,
    "metadata[plan]": plan.id,
    "metadata[interval]": interval,
  });
  const priceId = stringOf(price.id);
  if (!priceId) throw new Error("stripe_price");
  platform.stripe_prices = { ...(platform.stripe_prices || {}), [key]: priceId };
  await deps.store.savePlatform(platform);
  return priceId;
}

async function stripe(key: string, path: string, params: Record<string, string>): Promise<StripeObject> {
  const body = new URLSearchParams(params);
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = await response.json() as StripeObject;
  if (!response.ok) throw new Error(typeof json.error === "object" && json.error && "message" in (json.error as StripeObject) ? String((json.error as StripeObject).message) : "stripe_falhou");
  return json;
}

async function stripeGet(key: string, path: string): Promise<StripeObject> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, { headers: { authorization: `Bearer ${key}` } });
  return await response.json() as StripeObject;
}

async function stripeList(key: string, path: string): Promise<StripeObject[]> {
  const json = await stripeGet(key, path);
  return Array.isArray(json.data) ? json.data as StripeObject[] : [];
}

export function stripeSignatureOk(payload: string, header: string, secret: string): boolean {
  const parts = Object.fromEntries(header.split(",").map((item) => {
    const [name, ...rest] = item.split("=");
    return [name.trim(), rest.join("=")];
  }));
  const timestamp = parts.t || "";
  const signature = parts.v1 || "";
  if (!timestamp || !signature) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

async function currentUser(req: AppRequest, deps: Deps): Promise<User | null> {
  const token = req.cookies.invente_session;
  if (!token) return null;
  const { readSession } = await import("./session.js");
  const payload = readSession(token, deps.config.sessionSecret, deps.now().getTime());
  if (!payload) return null;
  const session = await deps.store.findSession(payload.sid);
  if (!session || session.expires_at <= deps.now().toISOString()) return null;
  const user = await deps.store.findUserById(session.user_id);
  if (!user || user.deleted_at) return null;
  return prepareUser(user, deps);
}

function readString(body: unknown, key: string): string {
  if (!body || typeof body !== "object" || !(key in body)) return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function unixIso(value: unknown): string | null {
  return typeof value === "number" ? new Date(value * 1000).toISOString() : null;
}

function json(status: number, body: unknown): AppResponse {
  return { status, body, headers: { "content-type": "application/json; charset=utf-8" } };
}
