import { createHmac, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { PROVIDERS, RUNWARE_MODELS, priceKey, type ProviderId } from "./aggregators.js";
import { quoteRunware } from "./offers.js";
import { loadSettings, saveSettings } from "./platform.js";
import { ensurePrices } from "./prices.js";
import type { AppRequest, AppResponse, Deps } from "./app.js";
import type { Rates } from "./pricing.js";

export async function routeAdmin(req: AppRequest, deps: Deps): Promise<AppResponse | null> {
  const { method, path } = req;
  if (method === "POST" && path === "/v1/admin/login") return adminLogin(req, deps);
  if (method === "POST" && path === "/v1/admin/logout") return adminLogout(req, deps);
  if (method === "GET" && path === "/v1/admin/dashboard") return adminDashboard(req, deps);
  if (method === "POST" && path === "/v1/admin/prices/refresh") return adminRefresh(req, deps);
  if (method === "POST" && path === "/v1/admin/providers") return adminProviders(req, deps);
  if (method === "POST" && path === "/v1/admin/routes") return adminRoutes(req, deps);
  if (method === "POST" && path.startsWith("/v1/admin/users/") && path.endsWith("/remove")) {
    return adminRemove(req, deps, path.slice("/v1/admin/users/".length, -"/remove".length));
  }
  if (method === "POST" && path === "/v1/tasks/prices") return priceTask(req, deps);
  return null;
}

async function adminLogin(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const password = readString(req.body, "password");
  if (!deps.config.adminPassword || !(await adminPasswordOk(password, deps.config.adminPassword))) return json(401, { error: "credenciais_invalidas" });
  const token = signAdmin(deps);
  return { status: 200, body: { ok: true }, headers: { "content-type": "application/json; charset=utf-8", "set-cookie": adminCookie(token, req, deps, 12 * 60 * 60) } };
}

async function adminLogout(req: AppRequest, deps: Deps): Promise<AppResponse> {
  return { status: 204, headers: { "set-cookie": adminCookie("", req, deps, 0) } };
}

async function adminDashboard(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (!adminOk(req, deps)) return json(401, { error: "sem_sessao" });
  const settings = await ensurePrices(deps.store, deps.now());
  const users = await deps.store.listUsers();
  const credits = new Set(await deps.store.listCreditUserIds());
  const jobs = await deps.store.listAllJobs();
  const spent = jobs.filter((job) => job.tokens_state === "spent");
  const revenue = spent.reduce((sum, job) => sum + (job.price_usd ?? job.token_cost * deps.config.tokenUsd), 0);
  const cost = spent.reduce((sum, job) => sum + (job.cost_usd ?? 0), 0);
  const rates: Rates = { podUsdPerHour: deps.config.podUsdPerHour, tokenUsd: deps.config.tokenUsd, margin: deps.config.tokenMargin };
  return json(200, {
    subscriptions: users.filter((user) => !user.deleted_at && (user.plan_status === "active" || credits.has(user.id))).length,
    active_accounts: users.filter((user) => !user.deleted_at).length,
    removed_accounts: users.filter((user) => Boolean(user.deleted_at)).length,
    accounts_with_balance: users.filter((user) => !user.deleted_at && (user.token_balance ?? 0) > 0).length,
    tokens_spent: spent.reduce((sum, job) => sum + job.token_cost, 0),
    revenue_usd: round(revenue),
    aggregator_cost_usd: round(cost),
    profit_usd: round(revenue - cost),
    prices_checked_at: settings.checked_at,
    markup: 4,
    providers: PROVIDERS.map((provider) => ({ ...provider, enabled: settings.providers[provider.id] === true })),
    models: RUNWARE_MODELS.map((model) => {
      const price = settings.prices[priceKey("runware", model.id)] || model.fallback;
      const quote = quoteRunware(model.id, rates, settings);
      return {
        id: model.id,
        label: model.label,
        kind: model.kind,
        provider: settings.routes[model.id] || "runware",
        offers: ["runware"],
        list_usd: price.list_usd,
        cost_usd: price.cost_usd,
        unit: price.unit,
        seconds: price.seconds,
        resolution: price.resolution,
        display: price.display,
        site_usd: quote.usd,
        tokens: quote.tokens,
      };
    }),
    users: users.map((user) => ({ id: user.id, email: user.email, token_balance: user.token_balance ?? 0, deleted_at: user.deleted_at || null, created_at: user.created_at })),
  });
}

async function adminRefresh(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (!adminOk(req, deps)) return json(401, { error: "sem_sessao" });
  const settings = await ensurePrices(deps.store, deps.now(), true);
  return json(200, { ok: true, prices_checked_at: settings.checked_at });
}

async function adminProviders(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (!adminOk(req, deps)) return json(401, { error: "sem_sessao" });
  const id = readString(req.body, "id") as ProviderId;
  const enabled = Boolean(req.body && typeof req.body === "object" && (req.body as { enabled?: unknown }).enabled);
  if (id !== "runware" && id !== "pod") return json(400, { error: "dados_invalidos" });
  const settings = await loadSettings(deps.store);
  settings.providers[id] = enabled;
  await saveSettings(deps.store, settings);
  return json(200, { ok: true, providers: settings.providers });
}

async function adminRoutes(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (!adminOk(req, deps)) return json(401, { error: "sem_sessao" });
  const model = readString(req.body, "model");
  const provider = readString(req.body, "provider") as ProviderId;
  if (!RUNWARE_MODELS.some((item) => item.id === model) || (provider !== "runware" && provider !== "pod")) return json(400, { error: "dados_invalidos" });
  if (provider === "pod") return json(400, { error: "provider_sem_modelo" });
  const settings = await loadSettings(deps.store);
  settings.routes[model] = provider;
  await saveSettings(deps.store, settings);
  return json(200, { ok: true, routes: settings.routes });
}

async function adminRemove(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  if (!adminOk(req, deps)) return json(401, { error: "sem_sessao" });
  const user = await deps.store.findUserById(id);
  if (!user) return json(404, { error: "nao_encontrado" });
  user.deleted_at = deps.now().toISOString();
  await deps.store.saveUser(user);
  return json(200, { ok: true });
}

async function priceTask(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (req.headers["x-inventa-cron"] !== "precos") return json(403, { error: "fila_invalida" });
  const settings = await ensurePrices(deps.store, deps.now(), true);
  return json(200, { ok: true, prices_checked_at: settings.checked_at });
}

async function adminPasswordOk(password: string, stored: string): Promise<boolean> {
  if (!password || !stored) return false;
  if (/^\$2[aby]\$/.test(stored)) return bcrypt.compare(password, stored.replace(/^\$2y\$/, "$2a$"));
  const left = Buffer.from(password);
  const right = Buffer.from(stored);
  return left.length === right.length && timingSafeEqual(left, right);
}

function adminOk(req: AppRequest, deps: Deps): boolean {
  const token = req.cookies.invente_admin;
  if (!token || !deps.config.sessionSecret) return false;
  const expected = signAdmin(deps);
  const left = Buffer.from(token);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function signAdmin(deps: Deps): string {
  return createHmac("sha256", deps.config.sessionSecret).update(`admin:${deps.config.adminPassword}`).digest("base64url");
}

function adminCookie(token: string, req: AppRequest, deps: Deps, maxAge: number): string {
  const proto = req.headers["x-forwarded-proto"];
  const secure = proto === "http" ? false : proto === "https" || deps.config.publicApiUrl.startsWith("https://");
  return `invente_admin=${token}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function readString(body: unknown, key: string): string {
  if (!body || typeof body !== "object" || !(key in body)) return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function json(status: number, body: unknown): AppResponse {
  return { status, body, headers: { "content-type": "application/json; charset=utf-8" } };
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
