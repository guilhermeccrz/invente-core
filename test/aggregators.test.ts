import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../src/app.js";
import { findRunwareModel, quoteFromPricing, tokensForCost } from "../src/aggregators.js";
import { quoteRunware } from "../src/offers.js";
import { defaultSettings } from "../src/aggregators.js";
import { makeDeps } from "./app.test.js";

const rates = { podUsdPerHour: 0.7, tokenUsd: 0.01, margin: 1.5 };

test("preco do site segue o markup de credito da tabela", () => {
  assert.equal(tokensForCost(0.03, 0.01, 4), 12);
  assert.equal(tokensForCost(0.33, 0.01, 1.7), 57);
  const settings = defaultSettings();
  const seedance = quoteRunware("seedance-2-6", rates, settings, { seconds: 5, resolution: "720p", audio: true });
  assert.equal(seedance.tokens, tokensForCost(seedance.cost_usd, 0.01, 1.7));
  assert.equal(seedance.markup, 1.7);
  const kling = quoteRunware("kling-4-5", rates, settings, { seconds: 5, resolution: "480p" });
  assert.equal(kling.cost_usd, 0.33);
  assert.equal(kling.tokens, 57);
});

test("preco padrao do Ideogram usa a qualidade media", () => {
  const model = findRunwareModel("ideogram-4-6");
  assert.ok(model);
  const quote = quoteFromPricing(model, {
    rates: [
      { amount: 0.008, unit: "output", label: "Text to image · Very low · Up to 2K (4.19 MP)" },
      { amount: 0.06, unit: "output", label: "Text to image · Medium · Up to 2K (4.19 MP)" },
    ],
  });
  assert.equal(quote.cost_usd, 0.06);
});

test("catalogo padrao lista Runware e esconde o pod", async () => {
  const deps = makeDeps();
  await deps.store.savePlatform(defaultSettings());
  const listed = await handle({ method: "GET", path: "/v1/workflows", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  const offers = (listed.body as { workflows: { id: string; badges?: string[]; settings?: { seconds?: number[]; resolutions?: string[]; last_frame?: boolean; reference_images?: number } }[] }).workflows;
  assert.equal(offers.some((item) => item.id === "zimage_t2i"), false);
  assert.equal(offers.some((item) => item.id === "seedance-2-6"), true);
  assert.equal(offers.some((item) => item.id === "kling-4-5"), true);
  const seedance = offers.find((item) => item.id === "seedance-2-6");
  assert.deepEqual(seedance?.settings?.resolutions, ["720p", "1080p", "4k"]);
  assert.equal(seedance?.settings?.last_frame, true);
  assert.equal(seedance?.settings?.reference_images, 9);
  const kling = findRunwareModel("kling-4-5");
  assert.deepEqual(kling?.seconds, [3, 5, 8, 10, 15, 20, 30, 45]);
  assert.deepEqual(kling?.resolutions, ["480p", "1080p"]);
  assert.deepEqual(offers.find((item) => item.id === "seedance-2-6")?.badges, ["TOP", "NEW"]);
  assert.deepEqual(offers.find((item) => item.id === "kling-4-5")?.badges, ["TOP", "NEW", "DRAFT"]);
  assert.equal(offers.some((item) => item.badges?.includes("FREE")), false);
});

test("admin entra com a senha e conta contas removidas", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, adminPassword: "123mudar" };
  const denied = await handle({ method: "POST", path: "/v1/admin/login", query: new URLSearchParams(), headers: {}, body: { password: "errada" }, cookies: {} }, deps);
  assert.equal(denied.status, 401);
  const logged = await handle({ method: "POST", path: "/v1/admin/login", query: new URLSearchParams(), headers: {}, body: { password: "123mudar" }, cookies: {} }, deps);
  assert.equal(logged.status, 200);
  const cookie = logged.headers["set-cookie"]?.match(/invente_admin=([^;]+)/)?.[1] || "";
  await deps.store.saveUser({
    id: "user-1",
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: "2026-11-16T00:00:00.000Z",
    token_balance: 10,
    credit_unit: "usd_cent",
  });
  const removed = await handle({ method: "POST", path: "/v1/admin/users/user-1/remove", query: new URLSearchParams(), headers: {}, body: {}, cookies: { invente_admin: cookie } }, deps);
  assert.equal(removed.status, 200);
  const dash = await handle({ method: "GET", path: "/v1/admin/dashboard", query: new URLSearchParams(), headers: {}, body: undefined, cookies: { invente_admin: cookie } }, deps);
  assert.equal(dash.status, 200);
  const body = dash.body as { active_accounts: number; removed_accounts: number; models: { id: string }[] };
  assert.equal(body.active_accounts, 0);
  assert.equal(body.removed_accounts, 1);
  assert.equal(body.models.some((item) => item.id === "kling-4-5"), true);
});
