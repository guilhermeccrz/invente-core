import assert from "node:assert/strict";
import test from "node:test";
import { handle, type Deps } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { resolveChoice } from "../src/pricing.js";
import { signSession } from "../src/session.js";
import type { Mail } from "../src/email/notify.js";
import { memoryStore } from "../src/store.js";

const now = new Date("2026-11-16T00:00:00.000Z");

export function makeDeps(patch: Partial<Deps> = {}): Deps & { sent: Mail[]; queued: string[]; saved: string[] } {
  const sent: Mail[] = [];
  const queued: string[] = [];
  const saved: string[] = [];
  const store = memoryStore();
  void store.savePlatform({
    providers: { runware: false, pod: true },
    routes: {},
    prices: {},
    checked_at: "2026-11-16T00:00:00.000Z",
  });
  const deps: Deps & { sent: Mail[]; queued: string[]; saved: string[] } = {
    config: loadConfig({
      ROLE: "api",
      SESSION_SECRET: "teste-sessao-secreta",
      PUBLIC_API_URL: "https://api.invente.ai",
      PUBLIC_APP_URL: "https://invente.ai",
      MEDIA_PREFIX: "invente.ai/",
      TASKS_QUEUE: "inventa-jobs",
      RESEND_API_KEY: "re_test",
      EMAIL_FROM: "Invente <nao-responda@invente.ai>",
    }),
    store,
    mailer: {
      async send(mail) {
        sent.push(mail);
      },
    },
    now: () => now,
    enqueue: async (jobId) => {
      queued.push(jobId);
      return "sent";
    },
    runPod: async () => ({
      bytes: Buffer.from("png"),
      contentType: "image/png",
      podPath: "/workspace/ComfyUI/output/z-image-turbo_00001_.png",
    }),
    readPodToken: async () => "token-de-teste",
    probePod: async () => true,
    loadMedia: async () => Buffer.from("entrada"),
    signMedia: async (name) => `https://signed.example/${name}`,
    deleteMedia: async (name) => {
      saved.push(`del:${name}`);
    },
    saveMedia: async (name) => {
      saved.push(name);
    },
    exchangeGoogleCode: async () => ({ sub: "google-sub", email: "ana@invente.ai" }),
    sent,
    queued,
    saved,
    ...patch,
  };
  return deps;
}

export function cookieOf(header: string | undefined): string {
  const match = header?.match(/invente_session=([^;]+)/);
  return match?.[1] || "";
}

test("cadastro manda e-mail pelo mailer e login exige confirmacao", async () => {
  const deps = makeDeps();
  const created = await handle(post("/v1/auth/register", { email: "Ana@Invente.ai", password: "senha-forte" }), deps);
  assert.equal(created.status, 201);
  assert.equal(deps.sent.length, 1);
  assert.equal(deps.sent[0].to, "ana@invente.ai");
  assert.match(deps.sent[0].subject, /invente\.ai/);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  const denied = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  assert.equal(denied.status, 403);
  const verified = await handle(post("/v1/auth/verify", { token }), deps);
  assert.equal(verified.status, 200);
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  assert.equal(logged.status, 200);
  const me = await handle(
    { method: "GET", path: "/v1/me", query: new URLSearchParams(), headers: {}, body: undefined, cookies: { invente_session: cookieOf(logged.headers["set-cookie"]) } },
    deps,
  );
  assert.equal(me.status, 200);
});

test("sem Resend o cadastro nao grava usuario", async () => {
  const deps = makeDeps();
  deps.mailer = {
    async send() {
      const { EmailNotConfigured } = await import("../src/email/notify.js");
      throw new EmailNotConfigured();
    },
  };
  const response = await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  assert.equal(response.status, 503);
  assert.equal(await deps.store.findUserByEmail("ana@invente.ai"), null);
});

test("esqueci a senha nao revela conta inexistente", async () => {
  const deps = makeDeps();
  const missing = await handle(post("/v1/auth/forgot", { email: "ninguem@invente.ai" }), deps);
  assert.equal(missing.status, 202);
  assert.equal(deps.sent.length, 0);
});

test("recuperar senha troca a senha pelo link de redefinir", async () => {
  const deps = makeDeps();
  await handle(post("/v1/auth/register", { email: "bia@invente.ai", password: "senha-forte" }), deps);
  const verify = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token: verify }), deps);
  const forgot = await handle(post("/v1/auth/forgot", { email: "bia@invente.ai" }), deps);
  assert.equal(forgot.status, 202);
  assert.match(deps.sent[1].text, /\/redefinir\?token=/);
  const token = deps.sent[1].text.match(/token=([^&\s]+)/)?.[1] || "";
  const short = await handle(post("/v1/auth/reset", { token, password: "curta" }), deps);
  assert.equal(short.status, 400);
  const reset = await handle(post("/v1/auth/reset", { token, password: "senha-nova" }), deps);
  assert.equal(reset.status, 200);
  const oldLogin = await handle(post("/v1/auth/login", { email: "bia@invente.ai", password: "senha-forte" }), deps);
  assert.equal(oldLogin.status, 401);
  const newLogin = await handle(post("/v1/auth/login", { email: "bia@invente.ai", password: "senha-nova" }), deps);
  assert.equal(newLogin.status, 200);
  const reused = await handle(post("/v1/auth/reset", { token, password: "outra-senha" }), deps);
  assert.equal(reused.status, 400);
});

test("conta do Google cria a primeira senha pelo mesmo link de redefinir", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, googleClientId: "google-client" };
  const start = await handle(get("/v1/auth/google/start"), deps);
  assert.equal(start.status, 302);
  const state = start.headers["set-cookie"]?.match(/invente_google_state=([^;]+)/)?.[1] || "";
  const created = await handle(get("/v1/auth/google/callback", { code: "ok", state }, { invente_google_state: state }), deps);
  assert.equal(created.status, 302);
  const googleUser = await deps.store.findUserByEmail("ana@invente.ai");
  assert.equal(googleUser?.password_hash, null);
  assert.equal(googleUser?.google_sub, "google-sub");
  const blocked = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "qualquer-senha" }), deps);
  assert.equal(blocked.status, 401);
  const forgot = await handle(post("/v1/auth/forgot", { email: "ana@invente.ai" }), deps);
  assert.equal(forgot.status, 202);
  assert.equal(deps.sent.length, 1);
  assert.equal(deps.sent[0].to, "ana@invente.ai");
  assert.match(deps.sent[0].text, /\/redefinir\?token=/);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  const reset = await handle(post("/v1/auth/reset", { token, password: "senha-nova" }), deps);
  assert.equal(reset.status, 200);
  const passwordLogin = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-nova" }), deps);
  assert.equal(passwordLogin.status, 200);
  const startAgain = await handle(get("/v1/auth/google/start"), deps);
  const stateAgain = startAgain.headers["set-cookie"]?.match(/invente_google_state=([^;]+)/)?.[1] || "";
  const googleAgain = await handle(get("/v1/auth/google/callback", { code: "ok", state: stateAgain }, { invente_google_state: stateAgain }), deps);
  assert.equal(googleAgain.status, 302);
  const after = await deps.store.findUserByEmail("ana@invente.ai");
  assert.ok(after?.password_hash);
  assert.equal(after?.google_sub, "google-sub");
});

test("job fica na fila e o worker grava so em invente.ai", async () => {
  const deps = makeDeps();
  await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const account = await deps.store.findUserByEmail("ana@invente.ai");
  if (account) {
    account.token_balance = 10000;
    await deps.store.saveUser(account);
  }
  await deps.store.savePod({
    id: "a6000-sp-1",
    name: "a6000-sp-1",
    enabled: true,
    base_url: "https://pod.example",
    token_secret: "inventa-pod-a6000-sp-1-token",
    max_concurrent: 1,
    workflows: ["zimage_t2i", "flux2_t2i", "qwen_image_2_1_t2i", "minimax_i2v", "wan_animate"],
    image_timeout_seconds: 480,
    video_timeout_seconds: 900,
  });
  const job = await handle({ ...post("/v1/jobs", { prompt: "um gato" }), cookies }, deps);
  assert.equal(job.status, 202);
  assert.equal((job.body as { poll_after_ms: number }).poll_after_ms, 4000);
  assert.equal(deps.queued.length, 1);
  const body = job.body as { jobs: { id: string; progress: number; stage: string }[] };
  assert.equal(body.jobs[0].stage, "queued");
  assert.equal(body.jobs[0].progress, 0);
  deps.config = { ...deps.config, role: "worker" };
  const done = await handle(
    {
      method: "POST",
      path: "/v1/tasks/jobs",
      query: new URLSearchParams(),
      headers: { "x-cloudtasks-queuename": "inventa-jobs" },
      body: { jobId: body.jobs[0].id },
      cookies: {},
    },
    deps,
  );
  assert.equal(done.status, 200);
  assert.match(deps.saved[0], /^invente\.ai\/users\/.+\/images\/.+\.png$/);
  const stored = await deps.store.findJob(body.jobs[0].id);
  assert.equal(stored?.status, "done");
  assert.equal(stored?.progress, 100);
  assert.equal(stored?.pod_path, "/workspace/ComfyUI/output/z-image-turbo_00001_.png");
  const viewed = await handle(
    { method: "GET", path: `/v1/jobs/${body.jobs[0].id}`, query: new URLSearchParams(), headers: {}, body: undefined, cookies },
    deps,
  );
  const view = viewed.body as { result_url?: string; progress: number; stage_label: string };
  assert.equal(view.progress, 100);
  assert.equal(view.stage_label, "Pronto");
  assert.match(view.result_url || "", /^https:\/\/signed\.example\/invente\.ai\/users\/.+\/images\//);
  assert.equal(deps.sent.at(-1)?.subject.includes("pronta"), true);
  assert.match(deps.sent.at(-1)?.html || "", /invente\.ai/);
  const gallery = await handle(
    { method: "GET", path: "/v1/gallery", query: new URLSearchParams("kind=image"), headers: {}, body: undefined, cookies },
    deps,
  );
  const galleryBody = gallery.body as { items: { id: string; result_url?: string }[] };
  assert.equal(galleryBody.items.length, 1);
  assert.match(galleryBody.items[0].result_url || "", /signed\.example/);
  const removed = await handle(
    { method: "DELETE", path: `/v1/gallery/${galleryBody.items[0].id}`, query: new URLSearchParams(), headers: {}, body: undefined, cookies },
    deps,
  );
  assert.equal(removed.status, 204);
  const kept = await deps.store.listAssets(account?.id || "");
  assert.equal(kept.length, 1);
  assert.ok(kept[0].deleted_at);
  const after = await handle(
    { method: "GET", path: "/v1/gallery", query: new URLSearchParams("kind=image"), headers: {}, body: undefined, cookies },
    deps,
  );
  assert.equal((after.body as { items: unknown[] }).items.length, 0);
});

test("worker sem pod nao tenta de novo", async () => {
  const deps = makeDeps({
    runPod: async () => {
      throw new Error("pod_not_configured");
    },
  });
  deps.config = { ...deps.config, role: "worker" };
  const userId = "abc12345abc12345";
  await deps.store.saveUser({
    id: userId,
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: now.toISOString(),
    token_balance: 10,
    credit_unit: "usd_cent",
  });
  await deps.store.saveJob({
    id: "job12345job12345",
    user_id: userId,
    status: "queued",
    stage: "queued",
    progress: 0,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    started_at: null,
    timeout_seconds: 480,
    prompt: "um gato",
    workflow: "zimage_t2i",
    kind: "image",
    seed: 1,
    image_asset_id: null,
    video_asset_id: null,
    pod_id: null,
    asset_id: null,
    error: null,
    pod_path: null,
    mode: "manual",
    token_cost: 10,
    tokens_state: "held",
  });
  const response = await handle(
    {
      method: "POST",
      path: "/v1/tasks/jobs",
      query: new URLSearchParams(),
      headers: { "x-cloudtasks-queuename": "inventa-jobs" },
      body: { jobId: "job12345job12345" },
      cookies: {},
    },
    deps,
  );
  assert.equal(response.status, 200);
  assert.equal((await deps.store.findJob("job12345job12345"))?.error, "pod_not_configured");
  assert.equal((await deps.store.findJob("job12345job12345"))?.tokens_state, "refunded");
  assert.equal((await deps.store.findUserById(userId))?.token_balance, 20);
});

test("modo auto cobra a media e saldo curto nao entra na fila", async () => {
  const deps = makeDeps();
  const imageAuto = resolveChoice("image_auto")?.tokens || 0;
  const imageRun = resolveChoice("image_auto")?.workflow;
  const userId = "abc12345abc12345";
  await deps.store.saveUser({
    id: userId,
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: now.toISOString(),
    token_balance: imageAuto,
    credit_unit: "usd_cent",
  });
  await deps.store.savePod({
    id: "a6000-sp-1",
    name: "a6000-sp-1",
    enabled: true,
    base_url: "https://pod.example",
    token_secret: "inventa-pod-a6000-sp-1-token",
    max_concurrent: 1,
    workflows: ["zimage_t2i", "flux2_t2i", "qwen_image_2_1_t2i", "minimax_i2v"],
    image_timeout_seconds: 480,
    video_timeout_seconds: 900,
  });
  await deps.store.saveSession({ id: "sess1234sess1234", user_id: userId, expires_at: "2027-01-01T00:00:00.000Z" });
  const cookies = { invente_session: signSession({ sid: "sess1234sess1234", exp: Date.parse("2027-01-01T00:00:00.000Z") }, "teste-sessao-secreta") };
  const created = await handle({ ...post("/v1/generate", { items: [{ workflow: "image_auto", prompt: "um gato" }] }), cookies }, deps);
  assert.equal(created.status, 202);
  const body = created.body as { jobs: { workflow: string; token_cost: number; mode: string }[]; token_balance: number };
  assert.equal(body.jobs[0].mode, "auto");
  assert.equal(body.jobs[0].workflow, imageRun);
  assert.equal(body.jobs[0].token_cost, imageAuto);
  assert.equal(body.token_balance, 0);
  const denied = await handle({ ...post("/v1/generate", { items: [{ workflow: "video_auto", prompt: "um gato" }] }), cookies }, deps);
  assert.equal(denied.status, 402);
});

test("api publica nao executa task", async () => {
  const deps = makeDeps();
  const response = await handle(
    {
      method: "POST",
      path: "/v1/tasks/jobs",
      query: new URLSearchParams(),
      headers: { "x-cloudtasks-queuename": "inventa-jobs" },
      body: { jobId: "x" },
      cookies: {},
    },
    deps,
  );
  assert.equal(response.status, 404);
});

test("referencia fica no bucket do usuario e so ele le", async () => {
  const deps = makeDeps();
  const files = new Map<string, Buffer>();
  deps.saveMedia = async (name, bytes) => {
    files.set(name, bytes);
  };
  deps.loadMedia = async (name) => files.get(name) || Buffer.alloc(0);
  await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const uploaded = await handle({
    ...post("/v1/assets", { kind: "image", content_type: "image/png", data_base64: png.toString("base64") }),
    cookies,
  }, deps);
  assert.equal(uploaded.status, 201);
  const body = uploaded.body as { id: string; media_path: string };
  const savedName = [...files.keys()][0] || "";
  assert.match(savedName, /^invente\.ai\/users\/[a-f0-9]{32}\/images\/[a-f0-9]{32}\.png$/);
  const media = await handle({ method: "GET", path: body.media_path, query: new URLSearchParams(), headers: {}, body: undefined, cookies }, deps);
  assert.equal(media.status, 302);
  assert.equal(media.headers.location, `https://signed.example/${savedName}`);
  assert.match(String(media.headers["cache-control"] || ""), /max-age=60/);
  const stranger = await handle({ method: "GET", path: body.media_path, query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(stranger.status, 401);
  const local = await handle({
    method: "POST",
    path: "/v1/auth/login",
    query: new URLSearchParams(),
    headers: { "x-forwarded-proto": "http" },
    body: { email: "ana@invente.ai", password: "senha-forte" },
    cookies: {},
  }, deps);
  assert.equal(local.headers["set-cookie"]?.includes("Secure"), false);
  const grant = await handle({
    method: "POST",
    path: "/v1/assets/grant",
    query: new URLSearchParams(),
    headers: { origin: "https://invente.ai" },
    body: undefined,
    cookies,
  }, deps);
  assert.equal(grant.status, 200);
  assert.match(grant.headers["access-control-allow-headers"] || "", /authorization/);
  const uploadToken = (grant.body as { token: string }).token;
  const direct = await handle({
    ...post("/v1/assets", { kind: "image", content_type: "image/png", data_base64: png.toString("base64") }),
    headers: { authorization: `Bearer ${uploadToken}`, origin: "https://invente.ai" },
    cookies: {},
  }, deps);
  assert.equal(direct.status, 201);
  const forged = await handle({
    ...post("/v1/assets", { kind: "image", content_type: "image/png", data_base64: png.toString("base64") }),
    headers: { authorization: `Bearer ${cookies.invente_session}` },
    cookies: {},
  }, deps);
  assert.equal(forged.status, 401);
  const heavy = Buffer.alloc(5 * 1024 * 1024 + 1, 1);
  const tooBig = await handle({
    ...post("/v1/assets", { kind: "image", content_type: "image/jpeg", data_base64: heavy.toString("base64") }),
    cookies,
  }, deps);
  assert.equal(tooBig.status, 400);
  assert.equal((tooBig.body as { error: string }).error, "arquivo_grande");
});

test("apagar vai para a lixeira e some depois de dois dias", async () => {
  const deps = makeDeps();
  const userId = "25401d1539b28658f2c9d228180006d6";
  await deps.store.saveUser({
    id: userId,
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: "2026-11-16T00:00:00.000Z",
    token_balance: 0,
    credit_unit: "usd_cent",
  });
  await deps.store.saveSession({ id: "sess1234sess1234", user_id: userId, expires_at: "2027-01-01T00:00:00.000Z" });
  const cookies = { invente_session: signSession({ sid: "sess1234sess1234", exp: Date.parse("2027-01-01T00:00:00.000Z") }, "teste-sessao-secreta") };
  await deps.store.saveAsset({
    id: "asset1234asset1234",
    user_id: userId,
    created_at: "2026-11-16T00:00:00.000Z",
    object_name: "invente.ai/users/25401d1539b28658f2c9d228180006d6/images/asset1234asset1234.png",
    content_type: "image/png",
    job_id: "asset1234asset1234",
    kind: "image",
    workflow: "zimage_t2i",
    prompt: "um gato",
    mode: "manual",
  });
  const removed = await handle({ method: "DELETE", path: "/v1/gallery/asset1234asset1234", query: new URLSearchParams(), headers: {}, body: undefined, cookies }, deps);
  assert.equal(removed.status, 204);
  const visible = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams(), headers: {}, body: undefined, cookies }, deps);
  assert.equal((visible.body as { items: unknown[] }).items.length, 0);
  const trash = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams("trash=1"), headers: {}, body: undefined, cookies }, deps);
  assert.equal((trash.body as { items: { prompt: string }[] }).items[0].prompt, "um gato");
  deps.now = () => new Date("2026-11-19T00:00:00.000Z");
  const expired = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams("trash=1"), headers: {}, body: undefined, cookies }, deps);
  assert.equal((expired.body as { items: unknown[] }).items.length, 0);
  assert.equal(deps.saved.some((name) => name.startsWith("del:")), true);
});

test("cron da lixeira apaga so o que passou do prazo", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, role: "worker" };
  await deps.store.saveAsset({
    id: "asset1234asset1234",
    user_id: "25401d1539b28658f2c9d228180006d6",
    created_at: "2026-11-01T00:00:00.000Z",
    deleted_at: "2026-11-10T00:00:00.000Z",
    object_name: "invente.ai/users/25401d1539b28658f2c9d228180006d6/images/asset1234asset1234.png",
    content_type: "image/png",
    job_id: "asset1234asset1234",
    kind: "image",
    workflow: "zimage_t2i",
    prompt: "um gato",
    mode: "manual",
  });
  const denied = await handle({
    method: "POST",
    path: "/v1/tasks/trash",
    query: new URLSearchParams(),
    headers: {},
    body: undefined,
    cookies: {},
  }, deps);
  assert.equal(denied.status, 403);
  const cleaned = await handle({
    method: "POST",
    path: "/v1/tasks/trash",
    query: new URLSearchParams(),
    headers: { "x-inventa-cron": "lixeira" },
    body: undefined,
    cookies: {},
  }, deps);
  assert.equal(cleaned.status, 200);
  assert.equal((cleaned.body as { removed: number }).removed, 1);
  assert.equal(await deps.store.findAsset("asset1234asset1234"), null);
});

test("placa ocupada devolve 503 se nao conseguir remarcar o job", async () => {
  const deps = makeDeps({
    enqueue: async () => "skipped",
  });
  await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const account = await deps.store.findUserByEmail("ana@invente.ai");
  if (account) {
    account.token_balance = 10000;
    await deps.store.saveUser(account);
  }
  await deps.store.savePod({
    id: "a6000-sp-1",
    name: "a6000-sp-1",
    enabled: true,
    base_url: "https://pod.example",
    token_secret: "inventa-pod-a6000-sp-1-token",
    max_concurrent: 1,
    workflows: ["zimage_t2i"],
    image_timeout_seconds: 480,
    video_timeout_seconds: 900,
  });
  const created = await handle({ ...post("/v1/jobs", { prompt: "um gato", workflow: "zimage_t2i" }), cookies }, deps);
  const jobId = (created.body as { jobs: { id: string }[] }).jobs[0].id;
  const stored = await deps.store.findJob(jobId);
  if (!stored) throw new Error("job ausente");
  stored.status = "running";
  stored.pod_id = "a6000-sp-1";
  await deps.store.saveJob(stored);
  const second = await handle({ ...post("/v1/jobs", { prompt: "outro gato", workflow: "zimage_t2i" }), cookies }, deps);
  const waitingId = (second.body as { jobs: { id: string }[] }).jobs[0].id;
  deps.config = { ...deps.config, role: "worker" };
  const response = await handle({
    method: "POST",
    path: "/v1/tasks/jobs",
    query: new URLSearchParams(),
    headers: { "x-cloudtasks-queuename": "inventa-jobs" },
    body: { jobId: waitingId },
    cookies: {},
  }, deps);
  assert.equal(response.status, 503);
  assert.equal((await deps.store.findJob(waitingId))?.status, "queued");
});

test("flux sem foto entra na mesma maquina e nao vira outro modelo na lista", async () => {
  const deps = makeDeps();
  const userId = "abc12345abc12345";
  await deps.store.saveUser({
    id: userId,
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: now.toISOString(),
    token_balance: 10000,
    credit_unit: "usd_cent",
  });
  await deps.store.savePod({
    id: "a6000-sp-1",
    name: "a6000-sp-1",
    enabled: true,
    base_url: "https://pod.example",
    token_secret: "inventa-pod-a6000-sp-1-token",
    max_concurrent: 1,
    workflows: ["flux2_t2i"],
    image_timeout_seconds: 480,
    video_timeout_seconds: 900,
  });
  await deps.store.saveSession({ id: "sess1234sess1234", user_id: userId, expires_at: "2027-01-01T00:00:00.000Z" });
  const cookies = { invente_session: signSession({ sid: "sess1234sess1234", exp: Date.parse("2027-01-01T00:00:00.000Z") }, "teste-sessao-secreta") };
  const listed = await handle({ method: "GET", path: "/v1/workflows", query: new URLSearchParams(), headers: {}, body: undefined, cookies }, deps);
  const offers = (listed.body as { workflows: { id: string; label: string }[] }).workflows;
  assert.equal(offers.filter((item) => item.label === "Flux 2 FP8").length, 1);
  assert.equal(offers.some((item) => item.id === "flux2_text_t2i"), false);
  const created = await handle({ ...post("/v1/generate", { items: [{ workflow: "flux2_text_t2i", prompt: "um gato", kind: "image" }] }), cookies }, deps);
  assert.equal(created.status, 202);
  const body = created.body as { jobs: { workflow: string; token_cost: number }[] };
  assert.equal(body.jobs[0].workflow, "flux2_text_t2i");
  assert.equal(body.jobs[0].token_cost, resolveChoice("flux2_t2i")?.tokens);
  const prompted: { class_type: string }[] = [];
  deps.runPod = async (input) => {
    prompted.push(...Object.values(input.prompt));
    return { bytes: Buffer.from("png"), contentType: "image/png", podPath: "/workspace/ComfyUI/output/Flux2_dev_00001_.png" };
  };
  deps.config = { ...deps.config, role: "worker" };
  const done = await handle({
    method: "POST",
    path: "/v1/tasks/jobs",
    query: new URLSearchParams(),
    headers: { "x-cloudtasks-queuename": "inventa-jobs" },
    body: { jobId: body.jobs[0].id },
    cookies: {},
  }, deps);
  assert.equal(done.status, 200);
  assert.equal(prompted.some((node) => node.class_type === "LoadImage"), false);
  assert.equal(prompted.some((node) => node.class_type === "UNETLoader"), true);
});

test("a home mostra as tres criacoes mais novas, imagem ou video", async () => {
  const deps = makeDeps();
  const base = {
    user_id: "pessoa",
    content_type: "image/png",
    job_id: "job",
    kind: "image" as const,
    workflow: "zimage_t2i",
    mode: "manual" as const,
    prompt: "cena",
  };
  await deps.store.saveAsset({ ...base, id: "velha", created_at: "2026-11-01T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/velha.png" });
  await deps.store.saveAsset({ ...base, id: "um", created_at: "2026-11-16T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/um.png", prompt: "um" });
  await deps.store.saveAsset({ ...base, id: "dois", user_id: "outra", created_at: "2026-11-17T00:00:00.000Z", object_name: "invente.ai/users/outra/images/dois.png", prompt: "dois" });
  await deps.store.saveAsset({ ...base, id: "tres", created_at: "2026-11-18T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/tres.png", prompt: "tres" });
  await deps.store.saveAsset({ ...base, id: "quatro", created_at: "2026-11-19T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/quatro.png", prompt: "quatro" });
  await deps.store.saveAsset({ ...base, id: "video", kind: "video", content_type: "video/mp4", created_at: "2026-11-20T00:00:00.000Z", object_name: "invente.ai/users/pessoa/videos/video.mp4" });
  await deps.store.saveAsset({ ...base, id: "ref", workflow: "referencia", created_at: "2026-11-21T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/ref.png" });
  await deps.store.saveAsset({ ...base, id: "lixo", created_at: "2026-11-22T00:00:00.000Z", deleted_at: "2026-11-22T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/lixo.png" });
  await deps.store.saveAsset({ ...base, id: "arquivo", created_at: "2026-11-23T00:00:00.000Z", archived_at: "2026-11-23T00:00:00.000Z", featured_at: "2026-11-25T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/arquivo.png", prompt: "arquivo" });
  await deps.store.saveAsset({ ...base, id: "destaque", created_at: "2026-11-02T00:00:00.000Z", featured_at: "2026-11-24T00:00:00.000Z", object_name: "invente.ai/users/pessoa/images/destaque.png", prompt: "destaque" });
  const response = await handle({ method: "GET", path: "/v1/community", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(response.status, 200);
  const items = (response.body as { items: { id: string; kind: string; result_url: string }[] }).items;
  assert.deepEqual(items.map((item) => item.id), ["destaque", "video", "quatro"]);
  assert.equal(items[0].result_url, "/v1/community/destaque");
  assert.equal(items[1].kind, "video");
  const image = await handle({ method: "GET", path: "/v1/community/quatro", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(image.status, 302);
  assert.match(String(image.headers.location || ""), /^https:\/\/signed\.example\//);
  const clip = await handle({ method: "GET", path: "/v1/community/video", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(clip.status, 302);
  assert.match(String(clip.headers.location || ""), /^https:\/\/signed\.example\//);
  const hidden = await handle({ method: "GET", path: "/v1/community/velha", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(hidden.status, 404);
  const archived = await handle({ method: "GET", path: "/v1/community/arquivo", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(archived.status, 404);
});

test("o worker usa o pod saudavel e espera quando todos estao fora", async () => {
  const deps = makeDeps();
  deps.config = { ...deps.config, role: "worker" };
  const used: string[] = [];
  deps.runPod = async (input) => {
    used.push(input.baseUrl);
    return { bytes: Buffer.from("png"), contentType: "image/png", podPath: "/out.png" };
  };
  deps.probePod = async (pod) => pod.id === "h100-1";
  const pod = {
    name: "pod",
    enabled: true,
    token_secret: "segredo",
    max_concurrent: 1,
    workflows: ["zimage_t2i"],
    image_timeout_seconds: 480,
    video_timeout_seconds: 900,
  };
  await deps.store.savePod({ ...pod, id: "a6000-sp-1", base_url: "https://a6000.example" });
  await deps.store.savePod({ ...pod, id: "h100-1", base_url: "https://h100.example" });
  await deps.store.saveUser({
    id: "user1234user1234",
    email: "ana@invente.ai",
    password_hash: null,
    google_sub: null,
    email_verified: true,
    created_at: now.toISOString(),
    token_balance: 20,
    credit_unit: "usd_cent",
  });
  await deps.store.saveJob({
    id: "jobsaudavel12345",
    user_id: "user1234user1234",
    status: "queued",
    stage: "queued",
    progress: 0,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    started_at: null,
    timeout_seconds: 480,
    prompt: "um gato",
    workflow: "zimage_t2i",
    kind: "image",
    seed: 1,
    image_asset_id: null,
    video_asset_id: null,
    width: null,
    height: null,
    duration_seconds: null,
    aspect_ratio: null,
    pod_id: null,
    asset_id: null,
    error: null,
    pod_path: null,
    mode: "manual",
    token_cost: 10,
    tokens_state: "held",
  });
  const done = await handle(task("jobsaudavel12345"), deps);
  assert.equal(done.status, 200);
  assert.deepEqual(used, ["https://h100.example"]);
  assert.equal((await deps.store.findJob("jobsaudavel12345"))?.pod_id, "h100-1");
  deps.probePod = async () => false;
  await deps.store.saveJob({
    ...(await deps.store.findJob("jobsaudavel12345"))!,
    id: "jobfora123456789",
    status: "queued",
    stage: "queued",
    progress: 0,
    pod_id: null,
    asset_id: null,
    error: null,
    tokens_state: "held",
  });
  const waited = await handle(task("jobfora123456789"), deps);
  assert.equal(waited.status, 200);
  assert.equal((waited.body as { delayed?: boolean }).delayed, true);
  assert.equal((await deps.store.findJob("jobfora123456789"))?.status, "queued");
});

test("a galeria guarda tag e move varias imagens de pasta", async () => {
  const deps = makeDeps();
  await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const account = await deps.store.findUserByEmail("ana@invente.ai");
  if (!account) throw new Error("conta ausente");
  const asset = {
    user_id: account.id,
    content_type: "image/png",
    job_id: "job",
    kind: "image" as const,
    workflow: "zimage_t2i",
    mode: "manual" as const,
    prompt: "um barco vermelho no lago ao amanhecer",
    created_at: now.toISOString(),
    object_name: "invente.ai/users/ana/images/um.png",
  };
  await deps.store.saveAsset({ ...asset, id: "imgumimgumimgum1" });
  await deps.store.saveAsset({ ...asset, id: "imgdoisimgdois12", object_name: "invente.ai/users/ana/images/dois.png" });
  const tagged = await handle({ ...post("/v1/gallery/imgumimgumimgum1", {}), method: "PATCH", body: { tags: ["barco", "amanhecer"] }, cookies }, deps);
  assert.equal(tagged.status, 200);
  const organized = await handle({ method: "POST", path: "/v1/gallery/organize", query: new URLSearchParams(), headers: {}, body: { ids: ["imgumimgumimgum1", "imgdoisimgdois12"], folder: "Campanha" }, cookies }, deps);
  assert.equal(organized.status, 200);
  assert.deepEqual((organized.body as { ids: string[]; folder: string }).ids, ["imgumimgumimgum1", "imgdoisimgdois12"]);
  const listed = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams(), headers: {}, body: undefined, cookies }, deps);
  const items = (listed.body as { items: { id: string; tags: string[]; folder: string | null; prompt: string }[] }).items;
  const first = items.find((item) => item.id === "imgumimgumimgum1");
  assert.deepEqual(first?.tags, ["barco", "amanhecer"]);
  assert.equal(first?.folder, "Campanha");
  assert.match(first?.prompt || "", /barco vermelho/);
  const page = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams("limit=1"), headers: {}, body: undefined, cookies }, deps);
  const pageBody = page.body as { items: { id: string }[]; next_cursor: string | null; folders: string[]; total: number };
  assert.equal(pageBody.items.length, 1);
  assert.equal(pageBody.total, 2);
  assert.equal(pageBody.next_cursor, pageBody.items[0].id);
  assert.deepEqual(pageBody.folders, ["Campanha"]);
  const next = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams(`limit=1&cursor=${pageBody.next_cursor}`), headers: {}, body: undefined, cookies }, deps);
  const nextBody = next.body as { items: { id: string }[]; next_cursor: string | null };
  assert.equal(nextBody.items.length, 1);
  assert.notEqual(nextBody.items[0].id, pageBody.items[0].id);
  assert.equal(nextBody.next_cursor, null);
  const folderPage = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams("folder=Campanha"), headers: {}, body: undefined, cookies }, deps);
  assert.equal((folderPage.body as { items: unknown[] }).items.length, 2);
});

test("arquivar tira a imagem da galeria ativa e da vitrine da comunidade", async () => {
  const deps = makeDeps();
  await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token }), deps);
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const cookies = { invente_session: cookieOf(logged.headers["set-cookie"]) };
  const account = await deps.store.findUserByEmail("ana@invente.ai");
  if (!account) throw new Error("conta ausente");
  await deps.store.saveAsset({
    id: "imgpublicaimgpub",
    user_id: account.id,
    content_type: "image/png",
    job_id: "job",
    kind: "image",
    workflow: "zimage_t2i",
    mode: "manual",
    prompt: "um farol",
    created_at: now.toISOString(),
    object_name: "invente.ai/users/ana/images/farol.png",
  });
  const communityBefore = await handle({ method: "GET", path: "/v1/community", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.deepEqual((communityBefore.body as { items: { id: string }[] }).items.map((item) => item.id), ["imgpublicaimgpub"]);
  const archived = await handle({ ...post("/v1/gallery/imgpublicaimgpub", {}), method: "PATCH", body: { archived: true }, cookies }, deps);
  assert.equal(archived.status, 200);
  assert.equal((archived.body as { archived: boolean }).archived, true);
  const active = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams(), headers: {}, body: undefined, cookies }, deps);
  assert.equal((active.body as { items: unknown[] }).items.length, 0);
  const file = await handle({ method: "GET", path: "/v1/gallery", query: new URLSearchParams("archived=1"), headers: {}, body: undefined, cookies }, deps);
  const filed = (file.body as { items: { id: string; archived: boolean }[] }).items;
  assert.deepEqual(filed.map((item) => item.id), ["imgpublicaimgpub"]);
  assert.equal(filed[0].archived, true);
  const communityAfter = await handle({ method: "GET", path: "/v1/community", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.deepEqual((communityAfter.body as { items: unknown[] }).items, []);
  const hidden = await handle({ method: "GET", path: "/v1/community/imgpublicaimgpub", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(hidden.status, 404);
  const restored = await handle({ ...post("/v1/gallery/imgpublicaimgpub", {}), method: "PATCH", body: { archived: false }, cookies }, deps);
  assert.equal((restored.body as { archived: boolean }).archived, false);
  const communityRestored = await handle({ method: "GET", path: "/v1/community", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.deepEqual((communityRestored.body as { items: { id: string }[] }).items.map((item) => item.id), ["imgpublicaimgpub"]);
  await deps.store.saveAsset({
    id: "imgoutrairmagem1",
    user_id: account.id,
    content_type: "image/png",
    job_id: "job",
    kind: "image",
    workflow: "zimage_t2i",
    mode: "manual",
    prompt: "outra",
    created_at: "2026-11-16T00:00:01.000Z",
    object_name: "invente.ai/users/ana/images/outra.png",
  });
  const featured = await handle({ ...post("/v1/gallery/imgpublicaimgpub", {}), method: "PATCH", body: { featured: true }, cookies }, deps);
  assert.equal((featured.body as { featured: boolean }).featured, true);
  const front = await handle({ method: "GET", path: "/v1/community", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.deepEqual((front.body as { items: { id: string }[] }).items.map((item) => item.id), ["imgpublicaimgpub", "imgoutrairmagem1"]);
  const cleared = await handle({ ...post("/v1/gallery/imgpublicaimgpub", {}), method: "PATCH", body: { featured: false }, cookies }, deps);
  assert.equal((cleared.body as { featured: boolean }).featured, false);
  const back = await handle({ method: "GET", path: "/v1/community", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.deepEqual((back.body as { items: { id: string }[] }).items.map((item) => item.id), ["imgoutrairmagem1", "imgpublicaimgpub"]);
});

test("originais da home listam os tres filmes e redirecionam para o storage", async () => {
  const deps = makeDeps();
  const listed = await handle({ method: "GET", path: "/v1/originals", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(listed.status, 200);
  assert.deepEqual((listed.body as { items: { id: string; title: string; video_url: string }[] }).items.map((item) => item.id), ["cyberpunk", "new-lands", "order-in-hell"]);
  assert.equal((listed.body as { items: { title: string }[] }).items[0].title, "The last mission");
  const video = await handle({ method: "GET", path: "/v1/originals/cyberpunk", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(video.status, 302);
  assert.equal(video.headers.location, "https://signed.example/invente.ai/originals/cyberpunk.mp4");
  const poster = await handle({ method: "GET", path: "/v1/originals/new-lands/poster", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(poster.status, 302);
  assert.equal(poster.headers.location, "https://signed.example/invente.ai/originals/new-lands.jpg");
  const missing = await handle({ method: "GET", path: "/v1/originals/nao-existe", query: new URLSearchParams(), headers: {}, body: undefined, cookies: {} }, deps);
  assert.equal(missing.status, 404);
});

function task(jobId: string) {
  return {
    method: "POST",
    path: "/v1/tasks/jobs",
    query: new URLSearchParams(),
    headers: { "x-cloudtasks-queuename": "inventa-jobs" },
    body: { jobId },
    cookies: {},
  };
}

function post(path: string, body: unknown) {
  return { method: "POST", path, query: new URLSearchParams(), headers: {}, body, cookies: {} };
}

function get(path: string, query: Record<string, string> = {}, cookies: Record<string, string> = {}) {
  return { method: "GET", path, query: new URLSearchParams(query), headers: {}, body: undefined, cookies };
}
