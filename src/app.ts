import { randomInt } from "node:crypto";
import type { Config } from "./config.js";
import { executionWorkflow, findWorkflow, loadWorkflow, podRuns } from "./catalog.js";
import { pricingHeader, type Rates } from "./pricing.js";
import { findRunwareModel } from "./aggregators.js";
import type { PlatformSettings } from "./aggregators.js";
import { routeAdmin } from "./admin.js";
import { publicOffers, quoteRunware, resolveOffer } from "./offers.js";
import { ensurePrices } from "./prices.js";
import { mediaFromRunware, pollRunwareOnce, runRunware, runwareHookOk, runwareHookToken, submitRunware, type RunwareAck } from "./runware.js";
import { prepareUser, routeBilling } from "./billing.js";
import { uploadToComfy, type PodResult, type PodRun } from "./comfy.js";
import { EmailNotConfigured, notify, type Mailer } from "./email/notify.js";
import { objectName } from "./mediaPath.js";
import { hashPassword, verifyPassword } from "./password.js";
import { POLL_AFTER_MS, generatingProgress } from "./progress.js";
import { hashToken, newId, newToken, readSession, readUpload, signSession, signUpload } from "./session.js";
import { docsHtml, openApiSpec } from "./openapi.js";
import type { Asset, Job, JobStage, Pod, Store, User } from "./store.js";
import { applyCharacterMentions, finishShotJob, routeStudio } from "./studio.js";
import type { PlannedShot } from "./planner.js";
import { swaggerFile } from "./swagger.js";
import { applyFlux3References, applyFlux3Settings, applyFrameSize, applyLtxSettings, applyMinimaxSettings, allowedFlux3Cfg, allowedFlux3Steps, allowedFrame, allowedLtxFps, allowedLtxFrame, allowedLtxSeconds, allowedMinimaxAspect, allowedMinimaxSeconds, FLUX3_REFERENCE_LIMIT, IMAGE_FRAMES, MINIMAX_IMAGE_LIMIT, MINIMAX_VIDEO_LIMIT, patchWorkflow } from "./workflow.js";

const ALLOWED_ORIGINS = new Set(["https://invente.ai", "https://www.invente.ai", "http://localhost:3000"]);
const MAX_ITEMS = 6;
const MAX_ACTIVE = 8;
const IMAGE_HOUR = 30;
const VIDEO_HOUR = 24;
const TRASH_MS = 2 * 24 * 60 * 60 * 1000;
const STAGE_LABEL: Record<JobStage, string> = {
  queued: "Na fila",
  preparing: "Preparando",
  generating: "Gerando",
  saving: "Salvando",
  done: "Pronto",
  error: "Falhou",
};

export type AppRequest = {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: unknown;
  rawBody?: string;
  cookies: Record<string, string>;
};

export type AppResponse = {
  status: number;
  body?: unknown;
  headers: Record<string, string>;
  raw?: string | Buffer;
};

export type { PodResult };

export type Deps = {
  config: Config;
  store: Store;
  mailer: Mailer;
  now: () => Date;
  enqueue: (jobId: string, delaySeconds?: number) => Promise<"sent" | "skipped">;
  runPod: (input: PodRun) => Promise<PodResult>;
  readPodToken: (secretName: string) => Promise<string>;
  probePod: (pod: Pod, token: string) => Promise<boolean>;
  loadMedia: (name: string) => Promise<Buffer>;
  signMedia: (name: string, ttlMs?: number) => Promise<string>;
  deleteMedia: (name: string) => Promise<void>;
  saveMedia: (name: string, bytes: Buffer, contentType: string) => Promise<void>;
  exchangeGoogleCode: (code: string) => Promise<{ sub: string; email: string }>;
  planShots?: (input: { premise: string; style: string; aspect: string; characters: { name: string; visual_description: string }[] }) => Promise<PlannedShot[]>;
  extractLastFrame?: (video: Buffer) => Promise<Buffer>;
  stitchClips?: (clips: Buffer[]) => Promise<Buffer>;
};

export async function handle(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const origin = req.headers.origin || "";
  const cors = corsHeaders(origin, deps.config.publicAppUrl);
  if (req.method === "OPTIONS") return { status: 204, headers: cors };
  try {
    const response = await route(req, deps);
    return { ...response, headers: { ...cors, ...response.headers } };
  } catch (error) {
    if (error instanceof EmailNotConfigured) return json(503, { error: "email_not_configured" }, cors);
    if (error instanceof Error && error.message === "senha curta") return json(400, { error: "senha_curta" }, cors);
    console.error(error instanceof Error ? error.message : error);
    return json(500, { error: "erro_interno" }, cors);
  }
}

async function route(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const { method, path } = req;
  if (method === "GET" && path === "/health") return json(200, { ok: true, role: deps.config.role });
  if (method === "GET" && path === "/openapi.json") {
    return json(200, openApiSpec(deps.config.publicApiUrl));
  }
  if (method === "GET" && path === "/docs") {
    return { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, raw: docsHtml };
  }
  if (method === "GET" && path.startsWith("/docs/")) {
    const file = swaggerFile(path.slice("/docs/".length));
    if (!file) return json(404, { error: "nao_encontrado" });
    return { status: 200, headers: { "content-type": file.type }, raw: file.body };
  }
  if (method === "POST" && path === "/v1/auth/register") return register(req, deps);
  if ((method === "POST" || method === "GET") && path === "/v1/auth/verify") return verifyEmail(req, deps);
  if (method === "POST" && path === "/v1/auth/login") return login(req, deps);
  if (method === "POST" && path === "/v1/auth/logout") return logout(req, deps);
  if (method === "POST" && path === "/v1/auth/forgot") return forgot(req, deps);
  if (method === "POST" && path === "/v1/auth/reset") return resetPassword(req, deps);
  if (method === "GET" && path === "/v1/auth/google/start") return googleStart(req, deps);
  if (method === "GET" && path === "/v1/auth/google/callback") return googleCallback(req, deps);
  if (method === "GET" && path === "/v1/me") return me(req, deps);
  if (method === "GET" && path === "/v1/workflows") return listWorkflows(deps);
  if (method === "GET" && path === "/v1/gallery") return listGallery(req, deps);
  if (method === "POST" && path === "/v1/gallery/organize") return organizeGallery(req, deps);
  if (method === "PATCH" && path.startsWith("/v1/gallery/")) return patchGalleryItem(req, deps, path.slice("/v1/gallery/".length));
  if (method === "GET" && path === "/v1/community") return listCommunity(deps);
  if (method === "GET" && path.startsWith("/v1/community/")) return readCommunityImage(deps, path.slice("/v1/community/".length));
  if (method === "GET" && path === "/v1/originals") return listOriginals();
  if (method === "GET" && path.startsWith("/v1/originals/")) return readOriginal(deps, path.slice("/v1/originals/".length));
  if (method === "POST" && path.startsWith("/v1/gallery/") && path.endsWith("/restore")) return restoreGalleryItem(req, deps, path.slice("/v1/gallery/".length, -"/restore".length));
  if (method === "POST" && path === "/v1/assets/grant") return uploadGrant(req, deps);
  if (method === "POST" && path === "/v1/assets") return uploadReference(req, deps);
  if (method === "GET" && path.startsWith("/v1/media/")) return readMedia(req, deps, path.slice("/v1/media/".length));
  if (method === "DELETE" && path.startsWith("/v1/gallery/")) return deleteGalleryItem(req, deps, path.slice("/v1/gallery/".length));
  if (method === "POST" && path === "/v1/generate") return createJobs(req, deps);
  if (method === "POST" && path === "/v1/jobs") return createJobs(req, deps);
  if (method === "GET" && path === "/v1/jobs") return listJobs(req, deps);
  if (method === "GET" && path.startsWith("/v1/jobs/")) return getJob(req, deps, path.slice("/v1/jobs/".length));
  if (method === "POST" && path === "/v1/tasks/jobs") return runTask(req, deps);
  if (method === "POST" && path === "/v1/tasks/trash") return runTrash(req, deps);
  if (method === "POST" && path === "/v1/hooks/runware") return runwareHook(req, deps);
  const billing = await routeBilling(req, deps);
  if (billing) return billing;
  const admin = await routeAdmin(req, deps);
  if (admin) return admin;
  const studio = await routeStudio(req, deps);
  if (studio) return studio;
  return json(404, { error: "nao_encontrado" });
}

async function runTrash(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (deps.config.role !== "worker") return json(404, { error: "nao_encontrado" });
  const fromQueue = req.headers["x-cloudtasks-queuename"] === deps.config.tasksQueue;
  const fromCron = req.headers["x-inventa-cron"] === "lixeira";
  if (!fromQueue && !fromCron) return json(403, { error: "fila_invalida" });
  const before = new Date(deps.now().getTime() - TRASH_MS).toISOString();
  const expired = await deps.store.listExpiredAssets(before);
  for (const asset of expired) {
    await deps.deleteMedia(asset.object_name);
    await deps.store.deleteAsset(asset.id);
  }
  return json(200, { removed: expired.length });
}

async function register(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const email = readEmail(req.body);
  const password = readString(req.body, "password");
  if (!email || !password) return json(400, { error: "dados_invalidos" });
  if (await deps.store.findUserByEmail(email)) return json(409, { error: "email_em_uso" });
  const user: User = {
    id: newId(),
    email,
    password_hash: await hashPassword(password),
    google_sub: null,
    email_verified: false,
    created_at: deps.now().toISOString(),
    token_balance: 0,
    credit_unit: "usd_cent",
  };
  const token = newToken();
  const tokenDoc = {
    id: newId(),
    user_id: user.id,
    token_hash: hashToken(token),
    expires_at: new Date(deps.now().getTime() + 24 * 60 * 60 * 1000).toISOString(),
  };
  await deps.store.saveUser(user);
  await deps.store.saveToken("email_verify", tokenDoc);
  try {
    await notify(deps.mailer, { kind: "verify", to: email, link: `${deps.config.publicApiUrl}/v1/auth/verify?token=${token}` });
  } catch (error) {
    await deps.store.deleteUser(user.id);
    await deps.store.deleteToken("email_verify", tokenDoc.id);
    throw error;
  }
  return json(201, { id: user.id, email });
}

async function verifyEmail(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const token = readString(req.body, "token") || req.query.get("token") || "";
  if (!token) return json(400, { error: "token_ausente" });
  const doc = await deps.store.findToken("email_verify", hashToken(token));
  if (!doc || doc.expires_at <= deps.now().toISOString()) return json(400, { error: "token_invalido" });
  const user = await deps.store.findUserById(doc.user_id);
  if (!user) return json(400, { error: "token_invalido" });
  user.email_verified = true;
  await deps.store.saveUser(user);
  await deps.store.deleteToken("email_verify", doc.id);
  return json(200, { ok: true });
}

async function login(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const email = readEmail(req.body);
  const password = readString(req.body, "password");
  const user = email ? await deps.store.findUserByEmail(email) : null;
  if (!user?.password_hash || !password || !(await verifyPassword(password, user.password_hash))) {
    return json(401, { error: "credenciais_invalidas" });
  }
  if (user.deleted_at) return json(401, { error: "credenciais_invalidas" });
  if (!user.email_verified) return json(403, { error: "email_nao_confirmado" });
  return openSession(user, req, deps);
}

async function logout(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const session = await currentSession(req, deps);
  if (session) await deps.store.deleteSession(session.id);
  return { status: 204, headers: { "set-cookie": sessionCookie("", req, deps, 0) } };
}

async function forgot(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const email = readEmail(req.body);
  if (!email) return json(400, { error: "dados_invalidos" });
  const user = await deps.store.findUserByEmail(email);
  if (!user) return json(202, { ok: true });
  const token = newToken();
  const tokenDoc = {
    id: newId(),
    user_id: user.id,
    token_hash: hashToken(token),
    expires_at: new Date(deps.now().getTime() + 60 * 60 * 1000).toISOString(),
  };
  await deps.store.saveToken("password_reset", tokenDoc);
  try {
    await notify(deps.mailer, { kind: "reset", to: email, link: `${deps.config.publicAppUrl}/redefinir?token=${token}` });
  } catch (error) {
    await deps.store.deleteToken("password_reset", tokenDoc.id);
    throw error;
  }
  return json(202, { ok: true });
}

async function resetPassword(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const token = readString(req.body, "token");
  const password = readString(req.body, "password");
  if (!token || !password) return json(400, { error: "dados_invalidos" });
  const doc = await deps.store.findToken("password_reset", hashToken(token));
  if (!doc || doc.expires_at <= deps.now().toISOString()) return json(400, { error: "token_invalido" });
  const user = await deps.store.findUserById(doc.user_id);
  if (!user) return json(400, { error: "token_invalido" });
  user.password_hash = await hashPassword(password);
  await deps.store.saveUser(user);
  await deps.store.deleteToken("password_reset", doc.id);
  return json(200, { ok: true });
}

function googleStart(req: AppRequest, deps: Deps): AppResponse {
  if (!deps.config.googleClientId) return json(503, { error: "google_nao_configurado" });
  const state = newToken();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", deps.config.googleClientId);
  url.searchParams.set("redirect_uri", `${deps.config.publicAppUrl}/v1/auth/google/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  const secure = req.headers["x-forwarded-proto"] === "https" || deps.config.publicAppUrl.startsWith("https://");
  return {
    status: 302,
    headers: {
      location: url.toString(),
      "set-cookie": `invente_google_state=${state}; HttpOnly; Path=/; Max-Age=600; SameSite=Lax${secure ? "; Secure" : ""}`,
    },
  };
}

async function googleCallback(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const code = req.query.get("code") || "";
  const state = req.query.get("state") || "";
  if (!code || !state || state !== req.cookies.invente_google_state) return json(400, { error: "state_invalido" });
  const profile = await deps.exchangeGoogleCode(code);
  const email = profile.email.trim().toLowerCase();
  let user = (await deps.store.findUserByGoogleSub(profile.sub)) ?? (await deps.store.findUserByEmail(email));
  if (!user) {
    user = {
      id: newId(),
      email,
      password_hash: null,
      google_sub: profile.sub,
      email_verified: true,
      created_at: deps.now().toISOString(),
      token_balance: 0,
      credit_unit: "usd_cent",
    };
  }
  if (user.deleted_at) {
    return { status: 302, headers: { location: `${deps.config.publicAppUrl}/login` } };
  }
  user.token_balance = user.token_balance ?? 0;
  user.google_sub = profile.sub;
  user.email_verified = true;
  await deps.store.saveUser(user);
  const response = await openSession(user, req, deps);
  response.status = 302;
  response.headers.location = deps.config.publicAppUrl;
  return response;
}

async function me(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  return json(200, {
    id: user.id,
    email: user.email,
    token_balance: user.token_balance ?? 0,
    plan: user.plan || null,
    plan_status: user.plan_status || null,
    plan_interval: user.plan_interval || null,
    cycle_ends_at: user.cycle_ends_at || null,
  });
}

async function listWorkflows(deps: Deps): Promise<AppResponse> {
  const rates = ratesOf(deps.config);
  const settings = await ensurePrices(deps.store, deps.now());
  return json(200, {
    ...pricingHeader(rates),
    workflows: publicOffers(await deps.store.listPods(), rates, settings),
    poll_after_ms: POLL_AFTER_MS,
    frames: IMAGE_FRAMES,
  });
}

async function createJobs(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  if (user.billing_frozen) return json(402, { error: "cobranca_suspensa" });
  const settings = await ensurePrices(deps.store, deps.now());
  const parsed = parseItems(req.body, req.path === "/v1/jobs", ratesOf(deps.config), settings);
  if ("error" in parsed) return json(parsed.status, { error: parsed.error });
  for (const item of parsed.items) {
    const mentioned = await applyCharacterMentions(deps.store, user.id, item.prompt, item.image_asset_id, item.reference_asset_ids || []);
    if ("error" in mentioned) return json(400, { error: mentioned.error });
    item.prompt = mentioned.prompt;
    item.image_asset_id = mentioned.image_asset_id;
    item.reference_asset_ids = mentioned.reference_asset_ids.length ? mentioned.reference_asset_ids : null;
  }
  const pods = (await deps.store.listPods()).filter((pod) => pod.enabled);
  for (const item of parsed.items) {
    if (item.provider !== "runware" && !pods.some((pod) => podRuns(pod.workflows, item.workflow))) return json(409, { error: "workflow_indisponivel" });
    const assetError = await validateAssets(deps, user.id, item);
    if (assetError) return json(400, { error: assetError });
  }
  const latest = await deps.store.listJobs(user.id);
  const active = latest.filter((job) => job.status === "queued" || job.status === "running");
  if (active.length + parsed.items.length > MAX_ACTIVE) return json(429, { error: "fila_cheia" });
  const since = new Date(deps.now().getTime() - 60 * 60 * 1000).toISOString();
  const recent = latest.filter((job) => job.created_at >= since);
  const images = recent.filter((job) => job.kind === "image").length + parsed.items.filter((item) => item.kind === "image").length;
  const videos = recent.filter((job) => job.kind === "video").length + parsed.items.filter((item) => item.kind === "video").length;
  if (images > IMAGE_HOUR) return json(429, { error: "cota_imagem" });
  if (videos > VIDEO_HOUR) return json(429, { error: "cota_video" });
  const total = parsed.items.reduce((sum, item) => sum + item.tokens, 0);
  const charged = await deps.store.adjustTokens({
    userId: user.id,
    delta: -total,
    at: deps.now().toISOString(),
    reason: "geracao",
    jobId: null,
    note: parsed.items.map((item) => item.requested).join(","),
  });
  if ("error" in charged) return json(402, { error: "saldo_insuficiente", token_balance: user.token_balance ?? 0 });
  const jobs = [];
  try {
    for (const item of parsed.items) {
      const now = deps.now().toISOString();
      const job: Job = {
        id: newId(),
        user_id: user.id,
        status: "queued",
        stage: "queued",
        progress: 0,
        created_at: now,
        updated_at: now,
        started_at: null,
        timeout_seconds: item.kind === "video" ? 900 : 480,
        prompt: item.prompt,
        workflow: item.workflow,
        kind: item.kind,
        seed: item.seed ?? randomInt(1, 2 ** 47),
        image_asset_id: item.image_asset_id,
        video_asset_id: item.video_asset_id,
        video_asset_ids: item.video_asset_ids,
        width: item.width,
        height: item.height,
        duration_seconds: item.duration_seconds,
        aspect_ratio: item.aspect_ratio,
        last_image_asset_id: item.last_image_asset_id,
        reference_asset_ids: item.reference_asset_ids,
        fps: item.fps,
        steps: item.steps,
        cfg: item.cfg,
        upsampler: item.upsampler,
        pod_id: null,
        asset_id: null,
        error: null,
        pod_path: null,
        mode: item.mode,
        token_cost: item.tokens,
        tokens_state: "held",
        project_id: item.project_id,
        shot_id: item.shot_id,
        provider: item.provider,
        remote_model: item.remote_model,
        cost_usd: item.cost_usd,
        price_usd: item.price_usd,
        resolution: item.resolution,
        quality: item.quality,
        render_mode: item.render_mode,
        audio: item.audio,
        output_format: item.output_format,
      };
      await deps.store.saveJob(job);
      const delivery = await deps.enqueue(job.id);
      jobs.push({ ...present(job, deps.now()), delivery });
    }
  } catch (error) {
    await deps.store.adjustTokens({
      userId: user.id,
      delta: total,
      at: deps.now().toISOString(),
      reason: "estorno",
      jobId: null,
      note: "fila_nao_gravou",
    });
    throw error;
  }
  return json(202, { jobs, poll_after_ms: POLL_AFTER_MS, token_balance: charged.balance });
}

async function listJobs(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const jobs = await deps.store.listJobs(user.id);
  return json(200, { jobs: jobs.map((job) => present(job, deps.now())), poll_after_ms: POLL_AFTER_MS });
}

async function getJob(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const job = await deps.store.findJob(id);
  if (!job || job.user_id !== user.id) return json(404, { error: "nao_encontrado" });
  if (job.provider === "runware" && job.status === "running" && job.remote_task_id && deps.now().getTime() - Date.parse(job.updated_at) > 20_000) {
    await deps.enqueue(job.id);
  }
  if (job.status === "queued" && deps.now().getTime() - Date.parse(job.updated_at) > 60_000) {
    const again = await deps.enqueue(job.id);
    if (again === "sent") {
      job.updated_at = deps.now().toISOString();
      await deps.store.saveJob(job);
    }
  }
  let resultUrl: string | undefined;
  if (job.status === "done" && job.asset_id) {
    const asset = await deps.store.findAsset(job.asset_id);
    if (asset) {
      try {
        resultUrl = await deps.signMedia(asset.object_name);
      } catch {
        resultUrl = undefined;
      }
    }
  }
  return json(200, { ...present(job, deps.now()), result_url: resultUrl });
}

async function claimReadyPod(job: Job, deps: Deps): Promise<Pod | "none" | "down" | "busy" | "skip"> {
  const pods = (await deps.store.listPods())
    .filter((item) => item.enabled && podRuns(item.workflows, job.workflow))
    .sort((left, right) => left.id.localeCompare(right.id));
  if (pods.length === 0) return "none";
  const checks = await Promise.all(
    pods.map(async (pod) => {
      const token = await deps.readPodToken(pod.token_secret);
      return token && (await deps.probePod(pod, token)) ? pod : null;
    }),
  );
  const ready = checks.filter((pod): pod is Pod => pod !== null).sort((left, right) => left.id.localeCompare(right.id));
  if (ready.length === 0) return "down";
  for (const pod of ready) {
    const claim = await deps.store.claimJob(job.id, pod.id, pod.max_concurrent);
    if (claim === "claimed") return pod;
    if (claim !== "busy") return "skip";
  }
  return "busy";
}

async function runTask(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (deps.config.role !== "worker") return json(404, { error: "nao_encontrado" });
  if (req.headers["x-cloudtasks-queuename"] !== deps.config.tasksQueue) return json(403, { error: "fila_invalida" });
  const jobId = readString(req.body, "jobId");
  const job = jobId ? await deps.store.findJob(jobId) : null;
  if (!job || job.status === "done" || job.status === "error") return json(200, { ok: true, ignored: true });
  if (job.status === "running" && !(job.provider === "runware" && job.remote_task_id)) return json(200, { ok: true, ignored: true });
  if (job.workflow === "montagem") return runMontage(job, deps);
  if (job.provider === "runware") return runRemoteJob(job, deps);
  const pod = await claimReadyPod(job, deps);
  if (pod === "none") return failJob(job, deps, "pod_not_configured", true);
  if (pod === "down" || pod === "busy") {
    const again = await deps.enqueue(job.id, 30);
    if (again !== "sent") return json(503, { error: "fila_ocupada" });
    return json(200, { ok: true, delayed: true });
  }
  if (pod === "skip") return json(200, { ok: true, ignored: true });
  job.status = "running";
  job.stage = "preparing";
  job.progress = 15;
  job.pod_id = pod.id;
  const user = await deps.store.findUserById(job.user_id);
  try {
    const result = await generate(job, pod, deps);
    job.stage = "saving";
    job.progress = 95;
    job.updated_at = deps.now().toISOString();
    await deps.store.saveJob(job);
    const assetId = newId();
    const name = objectName(deps.config.mediaPrefix, job.user_id, job.kind, assetId, extOf(result.contentType, result.podPath));
    await deps.saveMedia(name, result.bytes, result.contentType);
    const asset: Asset = {
      id: assetId,
      user_id: job.user_id,
      created_at: deps.now().toISOString(),
      object_name: name,
      content_type: result.contentType,
      job_id: job.id,
      kind: job.kind,
      workflow: job.workflow,
      prompt: job.prompt,
      mode: job.mode,
    };
    await deps.store.saveAsset(asset);
    let lastFrameId: string | null = null;
    if (job.kind === "video" && deps.extractLastFrame) {
      try {
        const frame = await deps.extractLastFrame(result.bytes);
        lastFrameId = newId();
        const frameName = objectName(deps.config.mediaPrefix, job.user_id, "image", lastFrameId, "png");
        await deps.saveMedia(frameName, frame, "image/png");
        await deps.store.saveAsset({
          id: lastFrameId,
          user_id: job.user_id,
          created_at: deps.now().toISOString(),
          object_name: frameName,
          content_type: "image/png",
          job_id: job.id,
          kind: "image",
          workflow: "ultimo_quadro",
          prompt: job.prompt,
          mode: job.mode,
          parent_asset_id: assetId,
        });
        asset.last_frame_asset_id = lastFrameId;
        await deps.store.saveAsset(asset);
      } catch {
        lastFrameId = null;
      }
    }
    await finishShotJob(deps, job.id, assetId, job.kind, lastFrameId);
    job.status = "done";
    job.stage = "done";
    job.progress = 100;
    job.asset_id = assetId;
    job.pod_path = result.podPath;
    job.error = null;
    job.tokens_state = "spent";
    job.updated_at = deps.now().toISOString();
    await deps.store.saveJob(job);
    if (user) {
      try {
        await notify(deps.mailer, { kind: "job_ready", to: user.email, jobId: job.id, link: `${deps.config.publicAppUrl}/jobs/${job.id}` });
      } catch {
        // O arquivo já está no bucket. O aviso não desfaz a geração.
      }
    }
    return json(200, { ok: true, asset_id: assetId });
  } catch (error) {
    const reason = safeReason(error);
    const retry = Number(req.headers["x-cloudtasks-taskretrycount"] || "0");
    const giveUp = terminal(reason) || retry >= 2;
    return failJob(job, deps, reason, giveUp, user);
  }
}

async function runRemoteJob(job: Job, deps: Deps): Promise<AppResponse> {
  const user = await deps.store.findUserById(job.user_id);
  const media = {
    key: deps.config.runwareKey,
    webhookUrl: job.kind === "video" ? `${deps.config.publicApiUrl}/v1/hooks/runware?token=${encodeURIComponent(runwareHookToken(deps.config.sessionSecret))}&job=${encodeURIComponent(job.id)}` : undefined,
    loadAsset: async (assetId: string) => {
      const asset = await deps.store.findAsset(assetId);
      if (!asset || asset.user_id !== job.user_id) throw new Error("asset_ausente");
      return { bytes: await deps.loadMedia(asset.object_name), contentType: asset.content_type };
    },
  };
  try {
    if (job.remote_result_url) return finishRemoteJob(job, deps, user, { taskUUID: job.remote_task_id || "", videoURL: job.kind === "video" ? job.remote_result_url : undefined, imageURL: job.kind === "image" ? job.remote_result_url : undefined, cost: job.remote_cost ?? undefined });
    if (job.kind === "video") {
      if (!job.remote_task_id) {
        job.status = "running";
        job.stage = "generating";
        job.progress = 35;
        job.started_at = job.started_at || deps.now().toISOString();
        job.updated_at = deps.now().toISOString();
        await deps.store.saveJob(job);
        const submitted = await submitRunware(job, media);
        job.remote_task_id = submitted.taskUUID;
        job.updated_at = deps.now().toISOString();
        await deps.store.saveJob(job);
        if (submitted.videoURL) return finishRemoteJob(job, deps, user, submitted);
        const delivery = await deps.enqueue(job.id, 12);
        if (delivery === "skipped") {
          const ready = await waitForRunware(deps.config.runwareKey, submitted.taskUUID);
          return finishRemoteJob(job, deps, user, ready);
        }
        return json(200, { ok: true, waiting: true });
      }
      const row = await pollRunwareOnce(deps.config.runwareKey, job.remote_task_id);
      if (row.status === "error") throw new Error(String(row.error || "runware_falhou"));
      if (row.videoURL || row.status === "success") return finishRemoteJob(job, deps, user, row);
      job.updated_at = deps.now().toISOString();
      await deps.store.saveJob(job);
      await deps.enqueue(job.id, 8);
      return json(200, { ok: true, waiting: true });
    }
    job.status = "running";
    job.stage = "generating";
    job.progress = 35;
    job.started_at = deps.now().toISOString();
    job.updated_at = job.started_at;
    await deps.store.saveJob(job);
    const result = await runRunware(job, media);
    return finishRemoteJob(job, deps, user, { taskUUID: job.remote_task_id || "", imageURL: result.url, cost: result.cost ?? undefined }, result);
  } catch (error) {
    return failJob(job, deps, safeReason(error), true, user);
  }
}

async function waitForRunware(key: string, taskUUID: string): Promise<RunwareAck> {
  const started = Date.now();
  let wait = 2000;
  while (Date.now() - started < 15 * 60_000) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(8000, wait + 1000);
    const row = await pollRunwareOnce(key, taskUUID);
    if (row.status === "success" || row.videoURL || row.imageURL) return row;
    if (row.status === "error") throw new Error(String(row.error || "runware_falhou"));
  }
  throw new Error("runware_timeout");
}

async function finishRemoteJob(job: Job, deps: Deps, user: User | null, ready: RunwareAck, downloaded?: { bytes: Buffer; contentType: string; url: string; cost: number | null }): Promise<AppResponse> {
  const result = downloaded ?? await mediaFromRunware(job, ready);
  if (typeof result.cost === "number") job.cost_usd = result.cost;
  job.stage = "saving";
  job.progress = 95;
  job.updated_at = deps.now().toISOString();
  await deps.store.saveJob(job);
  const assetId = newId();
  const name = objectName(deps.config.mediaPrefix, job.user_id, job.kind, assetId, extOf(result.contentType, result.url));
  await deps.saveMedia(name, result.bytes, result.contentType);
  const asset: Asset = {
    id: assetId,
    user_id: job.user_id,
    created_at: deps.now().toISOString(),
    object_name: name,
    content_type: result.contentType,
    job_id: job.id,
    kind: job.kind,
    workflow: job.workflow,
    prompt: job.prompt,
    mode: job.mode,
  };
  await deps.store.saveAsset(asset);
  await finishShotJob(deps, job.id, assetId, job.kind, null);
  job.status = "done";
  job.stage = "done";
  job.progress = 100;
  job.asset_id = assetId;
  job.error = null;
  job.tokens_state = "spent";
  job.updated_at = deps.now().toISOString();
  await deps.store.saveJob(job);
  if (user) {
    try {
      await notify(deps.mailer, { kind: "job_ready", to: user.email, jobId: job.id, link: `${deps.config.publicAppUrl}/jobs/${job.id}` });
    } catch {
      // O arquivo já está no bucket.
    }
  }
  return json(200, { ok: true, asset_id: assetId });
}

async function runwareHook(req: AppRequest, deps: Deps): Promise<AppResponse> {
  if (!runwareHookOk(req.query.get("token") || "", deps.config.sessionSecret)) return json(401, { error: "nao_autorizado" });
  const body = req.body && typeof req.body === "object" ? req.body as { data?: RunwareAck[]; errors?: { taskUUID?: string; message?: string }[] } : {};
  const row = body.data?.[0];
  const failed = body.errors?.[0];
  const taskUUID = row?.taskUUID || failed?.taskUUID || "";
  const jobId = req.query.get("job") || "";
  const job = (jobId ? await deps.store.findJob(jobId) : null) ?? (taskUUID ? await deps.store.findJobByRemoteTask(taskUUID) : null);
  if (!job || job.status === "done" || job.status === "error") return json(200, { ok: true });
  if (failed && !row?.videoURL && !row?.imageURL) {
    const user = await deps.store.findUserById(job.user_id);
    return failJob(job, deps, failed.message || "runware_falhou", true, user);
  }
  const url = row?.videoURL || row?.imageURL;
  if (!url) return json(200, { ok: true, waiting: true });
  job.remote_task_id = job.remote_task_id || taskUUID;
  job.remote_result_url = url;
  job.remote_cost = typeof row?.cost === "number" ? row.cost : null;
  job.updated_at = deps.now().toISOString();
  await deps.store.saveJob(job);
  await deps.enqueue(job.id);
  return json(200, { ok: true });
}

async function runMontage(job: Job, deps: Deps): Promise<AppResponse> {
  if (!job.project_id || !deps.stitchClips) return failJob(job, deps, "ffmpeg_ausente", true);
  const shots = await deps.store.listShots(job.project_id);
  try {
    const clips = [];
    for (const shot of shots) {
      if (!shot.video_asset_id) throw new Error("plano_sem_video");
      const asset = await deps.store.findAsset(shot.video_asset_id);
      if (!asset) throw new Error("plano_sem_video");
      clips.push(await deps.loadMedia(asset.object_name));
    }
    const bytes = await deps.stitchClips(clips);
    const assetId = newId();
    const name = objectName(deps.config.mediaPrefix, job.user_id, "video", assetId, "mp4");
    await deps.saveMedia(name, bytes, "video/mp4");
    await deps.store.saveAsset({
      id: assetId,
      user_id: job.user_id,
      created_at: deps.now().toISOString(),
      object_name: name,
      content_type: "video/mp4",
      job_id: job.id,
      kind: "video",
      workflow: "montagem",
      prompt: job.prompt,
      mode: "auto",
      project_id: job.project_id,
    });
    const project = await deps.store.findProject(job.project_id);
    if (project) {
      project.final_asset_id = assetId;
      project.status = "done";
      project.updated_at = deps.now().toISOString();
      await deps.store.saveProject(project);
    }
    job.status = "done";
    job.stage = "done";
    job.progress = 100;
    job.asset_id = assetId;
    job.updated_at = deps.now().toISOString();
    await deps.store.saveJob(job);
    return json(200, { ok: true, asset_id: assetId });
  } catch (error) {
    return failJob(job, deps, error instanceof Error ? error.message : "montagem_falhou", true);
  }
}

async function generate(job: Job, pod: Pod, deps: Deps): Promise<PodResult> {
  const graph = executionWorkflow(job.workflow, Boolean(job.image_asset_id));
  const spec = findWorkflow(graph);
  if (!spec) throw new Error("workflow_invalido");
  const loaded = loadWorkflow(graph);
  const token = await deps.readPodToken(pod.token_secret);
  if (!token) throw new Error("pod_not_configured");
  let imageName: string | null = null;
  let videoName: string | null = null;
  let lastImageName: string | null = null;
  if (job.image_asset_id && loaded.manifest.load_image) {
    imageName = await uploadAsset(deps, pod, token, job.user_id, job.image_asset_id);
  }
  const minimax = graph === "minimax_i2v" || graph === "minimax_i2v_bf16";
  if (job.video_asset_id && (loaded.manifest.load_video || minimax)) {
    videoName = await uploadAsset(deps, pod, token, job.user_id, job.video_asset_id);
  }
  if (job.last_image_asset_id && (spec.last_frame || minimax)) {
    lastImageName = await uploadAsset(deps, pod, token, job.user_id, job.last_image_asset_id);
  }
  const referenceNames: string[] = [];
  if (imageName) referenceNames.push(imageName);
  for (const assetId of job.reference_asset_ids || []) {
    referenceNames.push(await uploadAsset(deps, pod, token, job.user_id, assetId));
  }
  if (lastImageName && minimax) referenceNames.push(lastImageName);
  const videoNames: string[] = [];
  if (videoName && minimax) videoNames.push(videoName);
  if (minimax) {
    for (const assetId of job.video_asset_ids || []) {
      videoNames.push(await uploadAsset(deps, pod, token, job.user_id, assetId));
    }
  }
  const prompt = patchWorkflow(loaded.prompt, loaded.manifest, {
    prompt: job.prompt,
    seed: job.seed,
    imageName,
    videoName,
    disconnectImage: spec.drops_image === true && !job.image_asset_id,
  });
  if (job.width && job.height) applyFrameSize(prompt, graph, job.width, job.height);
  if (minimax) {
    applyMinimaxSettings(prompt, {
      seconds: job.duration_seconds || 5,
      aspect: job.aspect_ratio || "1:1 (Square)",
      imageNames: referenceNames,
      videoNames,
    });
  }
  if (graph === "ltx2_3_i2v") {
    applyLtxSettings(prompt, {
      seconds: job.duration_seconds || 5,
      fps: job.fps || 25,
      width: job.width || 1280,
      height: job.height || 720,
    });
  }
  if (graph === "flux3_klein_edit" && referenceNames.length > 1) applyFlux3References(prompt, referenceNames);
  if ((graph === "flux3_klein_t2i" || graph === "flux3_klein_edit") && (job.steps || job.cfg || job.upsampler != null)) {
    applyFlux3Settings(prompt, {
      steps: job.steps || 50,
      cfg: job.cfg || 3.5,
      upsampler: job.upsampler ?? true,
    });
  }
  const timeoutMs = (job.kind === "video" ? pod.video_timeout_seconds : pod.image_timeout_seconds) * 1000;
  return deps.runPod({
    baseUrl: pod.base_url,
    token,
    prompt,
    timeoutMs,
    outputNode: loaded.manifest.output_node,
    onAccepted: async () => {
      job.stage = "generating";
      job.progress = 35;
      job.started_at = deps.now().toISOString();
      job.timeout_seconds = job.kind === "video" ? pod.video_timeout_seconds : pod.image_timeout_seconds;
      job.updated_at = job.started_at;
      await deps.store.saveJob(job);
    },
  });
}

async function failJob(job: Job, deps: Deps, reason: string, giveUp: boolean, user?: User | null): Promise<AppResponse> {
  const account = user === undefined ? await deps.store.findUserById(job.user_id) : user;
  job.pod_id = null;
  job.updated_at = deps.now().toISOString();
  if (!giveUp) {
    job.status = "queued";
    job.stage = "queued";
    job.progress = 0;
    job.error = null;
    await deps.store.saveJob(job);
    return json(503, { error: "falha_transitiva" });
  }
  job.status = "error";
  job.stage = "error";
  job.error = reason;
  if (job.tokens_state === "held" && job.token_cost > 0) {
    const refund = await deps.store.adjustTokens({
      userId: job.user_id,
      delta: job.token_cost,
      at: deps.now().toISOString(),
      reason: "estorno",
      jobId: job.id,
      note: reason,
    });
    if (!("error" in refund)) {
      if (account) account.token_balance = refund.balance;
      job.tokens_state = "refunded";
    }
  }
  await deps.store.saveJob(job);
  if (account) {
    try {
      await notify(deps.mailer, { kind: "job_failed", to: account.email, jobId: job.id, reason });
    } catch {
      // A falha da geração já ficou registrada.
    }
  }
  return json(200, { ok: false, error: reason });
}

async function uploadAsset(deps: Deps, pod: Pod, token: string, userId: string, assetId: string): Promise<string> {
  const asset = await deps.store.findAsset(assetId);
  if (!asset || asset.user_id !== userId) throw new Error("asset_ausente");
  const bytes = await deps.loadMedia(asset.object_name);
  const filename = (asset.object_name.split("/").pop() || "entrada.bin").replace(/[^A-Za-z0-9._-]/g, "");
  return uploadToComfy(pod.base_url, token, bytes, filename);
}

async function validateAssets(deps: Deps, userId: string, item: Item): Promise<string | null> {
  if (item.image_asset_id) {
    const asset = await deps.store.findAsset(item.image_asset_id);
    if (!asset || asset.user_id !== userId || asset.kind !== "image" || asset.deleted_at) return "asset_ausente";
  }
  if (item.video_asset_id) {
    const asset = await deps.store.findAsset(item.video_asset_id);
    if (!asset || asset.user_id !== userId || asset.kind !== "video" || asset.deleted_at) return "asset_ausente";
  }
  for (const assetId of item.video_asset_ids || []) {
    const asset = await deps.store.findAsset(assetId);
    if (!asset || asset.user_id !== userId || asset.kind !== "video" || asset.deleted_at) return "asset_ausente";
  }
  if (item.last_image_asset_id) {
    const asset = await deps.store.findAsset(item.last_image_asset_id);
    if (!asset || asset.user_id !== userId || asset.kind !== "image" || asset.deleted_at) return "asset_ausente";
  }
  for (const assetId of item.reference_asset_ids || []) {
    const asset = await deps.store.findAsset(assetId);
    if (!asset || asset.user_id !== userId || asset.kind !== "image" || asset.deleted_at) return "asset_ausente";
  }
  return null;
}

function present(job: Job, now: Date) {
  const progress =
    job.stage === "generating" && job.started_at
      ? generatingProgress(Date.parse(job.started_at), now.getTime(), job.timeout_seconds || 480)
      : job.progress;
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    stage_label: STAGE_LABEL[job.stage],
    progress,
    poll_after_ms: POLL_AFTER_MS,
    workflow: job.workflow,
    kind: job.kind,
    seed: job.seed,
    prompt: job.prompt,
    created_at: job.created_at,
    started_at: job.started_at,
    timeout_seconds: job.timeout_seconds,
    asset_id: job.asset_id,
    pod_path: job.pod_path,
    error: job.error,
    mode: job.mode,
    token_cost: job.token_cost,
    media_path: job.asset_id ? `/v1/media/${job.asset_id}` : null,
  };
}

async function listCommunity(deps: Deps): Promise<AppResponse> {
  const assets = await deps.store.listRecentImages(3);
  return json(200, {
    items: assets.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      prompt: asset.prompt,
      created_at: asset.created_at,
      result_url: `/v1/community/${asset.id}`,
    })),
  });
}

const ORIGINALS = [
  { id: "cyberpunk", title: "The last mission", video: "invente.ai/originals/cyberpunk.mp4", poster: "invente.ai/originals/cyberpunk.jpg" },
  { id: "new-lands", title: "New Lands", video: "invente.ai/originals/new-lands.mp4", poster: "invente.ai/originals/new-lands.jpg" },
  { id: "order-in-hell", title: "Order in Hell", video: "invente.ai/originals/order-in-hell.mp4", poster: "invente.ai/originals/order-in-hell.jpg" },
] as const;

function listOriginals(): AppResponse {
  return json(200, {
    items: ORIGINALS.map((item) => ({
      id: item.id,
      title: item.title,
      video_url: `/v1/originals/${item.id}`,
      poster_url: `/v1/originals/${item.id}/poster`,
    })),
  });
}

async function readOriginal(deps: Deps, rawId: string): Promise<AppResponse> {
  const poster = rawId.endsWith("/poster");
  const id = poster ? rawId.slice(0, -"/poster".length) : rawId;
  const item = ORIGINALS.find((entry) => entry.id === id);
  if (!item) return json(404, { error: "nao_encontrado" });
  const url = await deps.signMedia(poster ? item.poster : item.video, 6 * 60 * 60 * 1000);
  return { status: 302, headers: { location: url, "cache-control": "private, max-age=60" } };
}

async function readCommunityImage(deps: Deps, id: string): Promise<AppResponse> {
  const asset = await deps.store.findAsset(id);
  const recent = await deps.store.listRecentImages(3);
  if (!asset || !recent.some((item) => item.id === asset.id)) return json(404, { error: "nao_encontrado" });
  const bytes = await deps.loadMedia(asset.object_name);
  return {
    status: 200,
    headers: { "content-type": asset.content_type || "image/png", "cache-control": "private, max-age=604800, immutable" },
    raw: bytes,
  };
}

async function listGallery(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const kind = req.query.get("kind");
  const trash = req.query.get("trash") === "1";
  const archived = req.query.get("archived") === "1";
  const folder = (req.query.get("folder") || "").trim();
  const reference = req.query.get("reference") || "";
  const cursor = (req.query.get("cursor") || "").trim();
  const limitRaw = Number(req.query.get("limit") || "24");
  const limit = Number.isFinite(limitRaw) ? Math.min(48, Math.max(1, Math.floor(limitRaw))) : 24;
  const now = deps.now().getTime();
  const assets = await deps.store.listAssets(user.id);
  for (const asset of assets) {
    if (!asset.deleted_at || Date.parse(asset.deleted_at) + TRASH_MS > now) continue;
    await deps.deleteMedia(asset.object_name);
    await deps.store.deleteAsset(asset.id);
  }
  const visible = assets.filter((asset) => {
    if (asset.deleted_at && Date.parse(asset.deleted_at) + TRASH_MS <= now) return false;
    if (trash) return Boolean(asset.deleted_at);
    if (asset.deleted_at) return false;
    if (archived) return Boolean(asset.archived_at);
    return !asset.archived_at;
  }).filter((asset) => !kind || asset.kind === kind);
  const hidden = new Set(["ultimo_quadro"]);
  const listed = visible.filter((asset) => !hidden.has(String(asset.workflow || "")));
  const folders = [...new Set(listed.filter((asset) => !asset.deleted_at && !asset.archived_at && asset.folder).map((asset) => String(asset.folder)))].sort((left, right) => left.localeCompare(right, "pt-BR"));
  const filtered = listed.filter((asset) => {
    if (reference === "1" && asset.workflow !== "referencia") return false;
    if (reference === "0" && asset.workflow === "referencia") return false;
    if (folder === "__none") return !asset.folder;
    if (folder && asset.folder !== folder) return false;
    return true;
  });
  const start = cursor ? filtered.findIndex((asset) => asset.id === cursor) + 1 : 0;
  const page = filtered.slice(Math.max(0, start), Math.max(0, start) + limit);
  const items = [];
  for (const asset of page) {
    let resultUrl: string | undefined;
    try {
      resultUrl = await deps.signMedia(asset.object_name);
    } catch {
      resultUrl = undefined;
    }
    items.push({
      id: asset.id,
      kind: asset.kind,
      workflow: asset.workflow,
      mode: asset.mode,
      prompt: asset.prompt,
      created_at: asset.created_at,
      deleted_at: asset.deleted_at || null,
      archived: Boolean(asset.archived_at),
      featured: Boolean(asset.featured_at),
      job_id: asset.job_id,
      result_url: resultUrl,
      media_path: `/v1/media/${asset.id}`,
      tags: asset.tags || [],
      folder: asset.folder || null,
      last_frame_asset_id: asset.last_frame_asset_id || null,
      last_frame_path: asset.last_frame_asset_id ? `/v1/media/${asset.last_frame_asset_id}` : null,
    });
  }
  const next = start + page.length < filtered.length ? page[page.length - 1]?.id || null : null;
  return json(200, { items, folders, next_cursor: next, total: filtered.length });
}

async function deleteGalleryItem(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const asset = await deps.store.findAsset(id);
  if (!asset || asset.user_id !== user.id) return json(404, { error: "nao_encontrado" });
  if (asset.deleted_at) {
    await deps.deleteMedia(asset.object_name);
    await deps.store.deleteAsset(asset.id);
    return { status: 204, headers: {} };
  }
  asset.deleted_at = deps.now().toISOString();
  await deps.store.saveAsset(asset);
  return { status: 204, headers: {} };
}

function cleanLabel(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/\s+/g, " ");
  if (!text || text.length > max) return null;
  return text;
}

function cleanTags(value: unknown): string[] | "invalid" {
  if (!Array.isArray(value) || value.length > 12) return "invalid";
  const tags: string[] = [];
  for (const item of value) {
    const tag = cleanLabel(item, 32);
    if (!tag) return "invalid";
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

function cleanFolder(value: unknown): string | null | "invalid" {
  if (value === null || value === "") return null;
  const folder = cleanLabel(value, 40);
  return folder || "invalid";
}

async function patchGalleryItem(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const asset = await deps.store.findAsset(id);
  if (!asset || asset.user_id !== user.id || asset.deleted_at) return json(404, { error: "nao_encontrado" });
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || (body.tags === undefined && body.folder === undefined && body.archived === undefined && body.featured === undefined)) return json(400, { error: "dados_invalidos" });
  if (body.archived !== undefined) {
    if (typeof body.archived !== "boolean") return json(400, { error: "dados_invalidos" });
    asset.archived_at = body.archived ? deps.now().toISOString() : null;
  }
  if (body.featured !== undefined) {
    if (typeof body.featured !== "boolean") return json(400, { error: "dados_invalidos" });
    asset.featured_at = body.featured ? deps.now().toISOString() : null;
  }
  if (body.tags !== undefined) {
    const tags = cleanTags(body.tags);
    if (tags === "invalid") return json(400, { error: "dados_invalidos" });
    asset.tags = tags;
  }
  if (body.folder !== undefined) {
    const folder = cleanFolder(body.folder);
    if (folder === "invalid") return json(400, { error: "dados_invalidos" });
    asset.folder = folder;
  }
  await deps.store.saveAsset(asset);
  return json(200, { id: asset.id, tags: asset.tags || [], folder: asset.folder || null, archived: Boolean(asset.archived_at), featured: Boolean(asset.featured_at) });
}

async function organizeGallery(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const body = req.body as Record<string, unknown> | undefined;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
  if (!body || ids.length === 0 || ids.length > 40 || body.folder === undefined) return json(400, { error: "dados_invalidos" });
  const folder = cleanFolder(body.folder);
  if (folder === "invalid") return json(400, { error: "dados_invalidos" });
  const moved: string[] = [];
  for (const id of ids) {
    const asset = await deps.store.findAsset(id);
    if (!asset || asset.user_id !== user.id || asset.deleted_at) continue;
    asset.folder = folder;
    await deps.store.saveAsset(asset);
    moved.push(id);
  }
  return json(200, { ids: moved, folder });
}

async function restoreGalleryItem(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const asset = await deps.store.findAsset(id);
  if (!asset || asset.user_id !== user.id || !asset.deleted_at) return json(404, { error: "nao_encontrado" });
  asset.deleted_at = null;
  await deps.store.saveAsset(asset);
  return json(200, { ok: true });
}

function ratesOf(config: Config): Rates {
  return { podUsdPerHour: config.podUsdPerHour, tokenUsd: config.tokenUsd, margin: config.tokenMargin };
}

function parseItems(body: unknown, legacy: boolean, rates: Rates, settings: PlatformSettings): { items: Item[] } | { error: string; status: number } {
  const raw = readItemList(body, legacy);
  if (raw.length === 0 || raw.length > MAX_ITEMS) return { error: "dados_invalidos", status: 400 };
  const items: Item[] = [];
  for (const entry of raw) {
    const requested = readString(entry, "workflow") || (legacy ? "zimage_t2i" : "");
  const sentSeconds = entry && typeof entry === "object" ? (entry as Record<string, unknown>).duration_seconds : undefined;
    const sentResolution = readString(entry, "resolution") || null;
    const sentAudio = entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).audio === "boolean" ? (entry as Record<string, unknown>).audio as boolean : null;
    const choice = resolveOffer(requested, rates, settings, {
      seconds: typeof sentSeconds === "number" ? sentSeconds : null,
      resolution: sentResolution,
      audio: sentAudio,
    });
    if (!choice) return { error: "workflow_invalido", status: 400 };
    const model = findRunwareModel(choice.workflow);
    const spec = choice.spec;
    const kindField = readString(entry, "kind");
    if (kindField && kindField !== choice.kind) return { error: "dados_invalidos", status: 400 };
    const prompt = readString(entry, "prompt");
    const promptLimit = model ? 8000 : 2000;
    if (prompt.length > promptLimit || (spec.prompt === "required" && !prompt)) return { error: "prompt_invalido", status: 400 };
    const image = readNullable(entry, "image_asset_id");
    const video = readNullable(entry, "video_asset_id");
    if (spec.image === "required" && !image) return { error: "asset_ausente", status: 400 };
    if (spec.video === "required" && !video) return { error: "asset_ausente", status: 400 };
    const frame = readFrame(entry, choice.workflow);
    if (frame === "invalid") return { error: "dados_invalidos", status: 400 };
    const count = readCount(entry);
    if (count === null || (choice.kind === "video" && count > 1)) return { error: "dados_invalidos", status: 400 };
    const options = readVideoOptions(entry, choice.workflow);
    if (options === "invalid") return { error: "dados_invalidos", status: 400 };
    const lastImage = readNullable(entry, "last_image_asset_id");
    const minimax = choice.workflow === "minimax_i2v" || choice.workflow === "minimax_i2v_bf16";
    if (lastImage && !spec.last_frame && !minimax) return { error: "dados_invalidos", status: 400 };
    const references = readReferenceIds(entry, choice.workflow);
    if (references === "invalid" || (references.length > 0 && !image) || (image && references.includes(image))) return { error: "dados_invalidos", status: 400 };
    if (lastImage && (minimax || model) && (lastImage === image || references.includes(lastImage))) return { error: "dados_invalidos", status: 400 };
    if (model?.frames_exclusive && image && references.length > 0) return { error: "dados_invalidos", status: 400 };
    const extraVideos = readVideoIds(entry, choice.workflow);
    if (extraVideos === "invalid" || (extraVideos.length > 0 && !video) || (video && extraVideos.includes(video))) return { error: "dados_invalidos", status: 400 };
    if (video && spec.video === "no") return { error: "dados_invalidos", status: 400 };
    const quote = model ? quoteRunware(model.id, rates, settings, { seconds: options.seconds, resolution: options.resolution, audio: options.audio }) : null;
    const seed = readSeed(entry);
    for (let index = 0; index < count; index += 1) {
      items.push({
        requested: choice.requested,
        workflow: choice.workflow,
        mode: choice.mode,
        tokens: quote?.tokens ?? choice.tokens,
        kind: choice.kind,
        prompt,
        seed: index === 0 ? seed : null,
        image_asset_id: image,
        video_asset_id: video,
        video_asset_ids: extraVideos.length ? extraVideos : null,
        width: frame?.width ?? null,
        height: frame?.height ?? null,
        duration_seconds: options.seconds,
        aspect_ratio: options.aspect,
        last_image_asset_id: lastImage,
        reference_asset_ids: references.length ? references : null,
        fps: options.fps,
        steps: options.steps,
        cfg: options.cfg,
        upsampler: options.upsampler,
        project_id: readNullable(entry, "project_id"),
        shot_id: readNullable(entry, "shot_id"),
        provider: model ? "runware" : "pod",
        remote_model: model?.remote ?? null,
        cost_usd: quote?.cost_usd ?? null,
        price_usd: quote?.usd ?? null,
        resolution: options.resolution,
        quality: options.quality,
        render_mode: options.render_mode,
        audio: options.audio,
        output_format: options.output_format,
      });
    }
  }
  if (items.length > MAX_ITEMS) return { error: "dados_invalidos", status: 400 };
  return { items };
}

function readItemList(body: unknown, legacy: boolean): unknown[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  if (Array.isArray(record.items)) return record.items.filter((item) => item && typeof item === "object");
  if (legacy && (typeof record.prompt === "string" || typeof record.workflow === "string")) return [record];
  return [];
}

function terminal(reason: string): boolean {
  return reason === "pod_not_configured" || reason === "workflow_invalido" || reason === "asset_ausente" || reason.startsWith("comfy_rejeitou") || reason.startsWith("comfy_timeout");
}

function safeReason(error: unknown): string {
  const text = error instanceof Error ? error.message : "falha";
  return text.replace(/bearer\s+\S+/gi, "bearer").replace(/\s+/g, " ").slice(0, 180);
}

async function openSession(user: User, req: AppRequest, deps: Deps): Promise<AppResponse> {
  const exp = deps.now().getTime() + 14 * 24 * 60 * 60 * 1000;
  const session = { id: newId(), user_id: user.id, expires_at: new Date(exp).toISOString() };
  await deps.store.saveSession(session);
  const token = signSession({ sid: session.id, exp }, deps.config.sessionSecret);
  return {
    status: 200,
    body: { id: user.id, email: user.email, token_balance: user.token_balance ?? 0, plan: user.plan || null },
    headers: { "set-cookie": sessionCookie(token, req, deps, 14 * 24 * 60 * 60) },
  };
}

async function currentUser(req: AppRequest, deps: Deps): Promise<User | null> {
  const session = await currentSession(req, deps);
  if (!session) return null;
  const user = await deps.store.findUserById(session.user_id);
  if (!user || user.deleted_at) return null;
  return prepareUser(user, deps);
}

async function currentSession(req: AppRequest, deps: Deps) {
  const token = req.cookies.invente_session;
  if (!token) return null;
  const payload = readSession(token, deps.config.sessionSecret, deps.now().getTime());
  if (!payload) return null;
  const session = await deps.store.findSession(payload.sid);
  if (!session || session.expires_at <= deps.now().toISOString()) return null;
  return session;
}

function sessionCookie(token: string, req: AppRequest, deps: Deps, maxAge: number): string {
  const proto = req.headers["x-forwarded-proto"];
  const secure = proto === "http" ? false : proto === "https" || deps.config.publicApiUrl.startsWith("https://");
  return `invente_session=${token}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

const IMAGE_UPLOAD_LIMIT = 5 * 1024 * 1024;
const VIDEO_UPLOAD_LIMIT = 12 * 1024 * 1024;
const UPLOAD_TYPES: Record<string, { kind: "image" | "video"; ext: string }> = {
  "image/png": { kind: "image", ext: "png" },
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/webp": { kind: "image", ext: "webp" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/webm": { kind: "video", ext: "webm" },
};

async function uploadGrant(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const exp = deps.now().getTime() + 10 * 60 * 1000;
  return json(200, { token: signUpload(user.id, deps.config.sessionSecret, exp) });
}

async function userForUpload(req: AppRequest, deps: Deps): Promise<User | null> {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(\S+)/i);
  if (match) {
    const payload = readUpload(match[1], deps.config.sessionSecret, deps.now().getTime());
    if (!payload) return null;
    return deps.store.findUserById(payload.uid);
  }
  return currentUser(req, deps);
}

async function uploadReference(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await userForUpload(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const record = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
  const declared = typeof record.content_type === "string" ? record.content_type : "";
  const spec = UPLOAD_TYPES[declared];
  const kind = readString(record, "kind");
  if (!spec || kind !== spec.kind) return json(400, { error: "dados_invalidos" });
  const encoded = typeof record.data_base64 === "string" ? record.data_base64 : "";
  let bytes: Buffer;
  try {
    bytes = Buffer.from(encoded, "base64");
  } catch {
    return json(400, { error: "dados_invalidos" });
  }
  const limit = spec.kind === "image" ? IMAGE_UPLOAD_LIMIT : VIDEO_UPLOAD_LIMIT;
  if (bytes.length === 0 || bytes.length > limit) return json(400, { error: "arquivo_grande" });
  const assetId = newId();
  const name = objectName(deps.config.mediaPrefix, user.id, spec.kind, assetId, spec.ext);
  await deps.saveMedia(name, bytes, declared);
  const asset: Asset = {
    id: assetId,
    user_id: user.id,
    created_at: deps.now().toISOString(),
    object_name: name,
    content_type: declared,
    job_id: assetId,
    kind: spec.kind,
    workflow: "referencia",
    prompt: "Referência",
    mode: "manual",
  };
  await deps.store.saveAsset(asset);
  return json(201, { id: asset.id, kind: asset.kind, workflow: "referencia", media_path: `/v1/media/${asset.id}` });
}

async function readMedia(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await currentUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const asset = await deps.store.findAsset(id);
  if (!asset || asset.user_id !== user.id) return json(404, { error: "nao_encontrado" });
  const bytes = await deps.loadMedia(asset.object_name);
  return {
    status: 200,
    headers: { "content-type": asset.content_type || "application/octet-stream", "cache-control": "private, max-age=604800, immutable" },
    raw: bytes,
  };
}

function corsHeaders(origin: string, appUrl: string): Record<string, string> {
  if (!origin || (!ALLOWED_ORIGINS.has(origin) && origin !== appUrl)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    vary: "Origin",
  };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): AppResponse {
  return { status, body, headers: { "content-type": "application/json; charset=utf-8", ...headers } };
}

function readEmail(body: unknown): string {
  const value = readString(body, "email");
  if (!value || !value.includes("@") || value.length > 200) return "";
  return value.trim().toLowerCase();
}

type Item = {
  requested: string;
  workflow: string;
  mode: "auto" | "manual";
  tokens: number;
  kind: "image" | "video";
  prompt: string;
  seed: number | null;
  image_asset_id: string | null;
  video_asset_id: string | null;
  video_asset_ids: string[] | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  aspect_ratio: string | null;
  last_image_asset_id: string | null;
  reference_asset_ids: string[] | null;
  fps: number | null;
  steps: number | null;
  cfg: number | null;
  upsampler: boolean | null;
  project_id: string | null;
  shot_id: string | null;
  provider: "runware" | "pod";
  remote_model: string | null;
  cost_usd: number | null;
  price_usd: number | null;
  resolution: string | null;
  quality: string | null;
  render_mode: string | null;
  audio: boolean | null;
  output_format: string | null;
};

function readString(body: unknown, key: string): string {
  if (!body || typeof body !== "object" || !(key in body)) return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function readNullable(body: unknown, key: string): string | null {
  return readString(body, key) || null;
}

function readCount(body: unknown): number | null {
  if (!body || typeof body !== "object" || !("count" in body) || (body as Record<string, unknown>).count === undefined) return 1;
  const value = (body as Record<string, unknown>).count;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_ITEMS) return null;
  return value;
}

function readFrame(body: unknown, workflow: string): { width: number; height: number } | null | "invalid" {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (record.width == null && record.height == null) return null;
  if (typeof record.width !== "number" || typeof record.height !== "number") return "invalid";
  if (findRunwareModel(workflow)) {
    if (record.width < 64 || record.height < 64 || record.width > 8192 || record.height > 8192) return "invalid";
    return { width: record.width, height: record.height };
  }
  const allowed = workflow === "ltx2_3_i2v" ? allowedLtxFrame(record.width, record.height) : allowedFrame(record.width, record.height);
  if (!allowed) return "invalid";
  return { width: record.width, height: record.height };
}

function readVideoOptions(body: unknown, workflow: string): { seconds: number | null; aspect: string | null; fps: number | null; steps: number | null; cfg: number | null; upsampler: boolean | null; resolution: string | null; quality: string | null; render_mode: string | null; audio: boolean | null; output_format: string | null } | "invalid" {
  const empty = { seconds: null, aspect: null, fps: null, steps: null, cfg: null, upsampler: null, resolution: null, quality: null, render_mode: null, audio: null, output_format: null };
  const model = findRunwareModel(workflow);
  if (model) {
    if (!body || typeof body !== "object") {
      return { ...empty, seconds: model.default_seconds ?? null, aspect: model.default_aspect ?? null, resolution: model.default_resolution ?? null, quality: model.default_quality ?? null, render_mode: model.default_mode ?? null, audio: model.default_audio ?? null, output_format: model.default_format ?? null };
    }
    const record = body as Record<string, unknown>;
    const seconds = record.duration_seconds == null ? model.default_seconds ?? null : record.duration_seconds;
    const aspect = typeof record.aspect_ratio === "string" && record.aspect_ratio ? record.aspect_ratio : model.default_aspect ?? null;
    const resolution = typeof record.resolution === "string" && record.resolution ? record.resolution : model.default_resolution ?? null;
    const quality = typeof record.quality === "string" && record.quality ? record.quality : model.default_quality ?? null;
    const renderMode = typeof record.render_mode === "string" && record.render_mode ? record.render_mode : model.default_mode ?? null;
    const audio = typeof record.audio === "boolean" ? record.audio : model.default_audio ?? null;
    const outputFormat = typeof record.output_format === "string" && record.output_format ? record.output_format : model.default_format ?? null;
    if (model.seconds && seconds == null) return "invalid";
    if (model.seconds && typeof seconds !== "number") return "invalid";
    if (model.aspects && aspect && !model.aspects.some((item) => item.id === aspect)) return "invalid";
    if (model.resolutions && resolution && !model.resolutions.includes(resolution)) return "invalid";
    if (model.qualities && quality && !model.qualities.includes(quality)) return "invalid";
    if (model.modes && renderMode && !model.modes.includes(renderMode)) return "invalid";
    if (model.formats && outputFormat && !model.formats.includes(outputFormat)) return "invalid";
    const chosenSeconds = model.seconds && typeof seconds === "number"
      ? model.seconds.reduce((best, item) => Math.abs(item - seconds) < Math.abs(best - seconds) ? item : best, model.seconds[0])
      : typeof seconds === "number" ? seconds : null;
    return { ...empty, seconds: chosenSeconds, aspect, resolution, quality, render_mode: renderMode, audio, output_format: outputFormat };
  }
  if (!body || typeof body !== "object") return empty;
  const record = body as Record<string, unknown>;
  const sentSeconds = record.duration_seconds != null;
  const sentAspect = typeof record.aspect_ratio === "string" && record.aspect_ratio.length > 0;
  const sentFps = record.fps != null;
  const sentSteps = record.steps != null;
  const sentCfg = record.cfg != null;
  const sentUpsampler = record.upsampler != null;
  const minimax = workflow === "minimax_i2v" || workflow === "minimax_i2v_bf16";
  if (minimax) {
    if (sentFps || sentSteps || sentCfg || sentUpsampler) return "invalid";
    const seconds = sentSeconds ? record.duration_seconds : 5;
    const aspect = sentAspect ? record.aspect_ratio : "1:1 (Square)";
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || !allowedMinimaxSeconds(seconds)) return "invalid";
    if (typeof aspect !== "string" || !allowedMinimaxAspect(aspect)) return "invalid";
    return { ...empty, seconds, aspect };
  }
  if (workflow === "ltx2_3_i2v") {
    if (sentAspect || sentSteps || sentCfg || sentUpsampler) return "invalid";
    const seconds = sentSeconds ? record.duration_seconds : 5;
    const fps = sentFps ? record.fps : 25;
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || !allowedLtxSeconds(seconds)) return "invalid";
    if (typeof fps !== "number" || !Number.isInteger(fps) || !allowedLtxFps(fps)) return "invalid";
    return { ...empty, seconds, fps };
  }
  if (workflow === "flux3_klein_t2i") {
    if (sentSeconds || sentAspect || sentFps) return "invalid";
    const steps = sentSteps ? record.steps : 50;
    const cfg = sentCfg ? record.cfg : 3.5;
    const upsampler = sentUpsampler ? record.upsampler : true;
    if (typeof steps !== "number" || !allowedFlux3Steps(steps)) return "invalid";
    if (typeof cfg !== "number" || !allowedFlux3Cfg(cfg)) return "invalid";
    if (typeof upsampler !== "boolean") return "invalid";
    return { ...empty, steps, cfg, upsampler };
  }
  if (sentSeconds || sentAspect || sentFps || sentSteps || sentCfg || sentUpsampler) return "invalid";
  return empty;
}

function readReferenceIds(body: unknown, workflow: string): string[] | "invalid" {
  if (!body || typeof body !== "object" || !("reference_asset_ids" in body)) return [];
  const value = (body as Record<string, unknown>).reference_asset_ids;
  if (value == null) return [];
  if (!Array.isArray(value)) return "invalid";
  if (value.length === 0) return [];
  const flux = workflow === "flux3_klein_t2i" || workflow === "flux3_klein_edit";
  const minimax = workflow === "minimax_i2v" || workflow === "minimax_i2v_bf16";
  const remote = findRunwareModel(workflow);
  const limit = remote ? Math.max(0, remote.reference_images - 1) : flux ? FLUX3_REFERENCE_LIMIT - 1 : minimax ? MINIMAX_IMAGE_LIMIT - 1 : 0;
  if (!limit || value.length > limit) return "invalid";
  const ids = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0 && item.length <= 80);
  if (ids.length !== value.length || new Set(ids).size !== ids.length) return "invalid";
  return ids;
}

function readVideoIds(body: unknown, workflow: string): string[] | "invalid" {
  if (!body || typeof body !== "object" || !("video_asset_ids" in body)) return [];
  const value = (body as Record<string, unknown>).video_asset_ids;
  if (value == null) return [];
  if (!Array.isArray(value)) return "invalid";
  if (value.length === 0) return [];
  const minimax = workflow === "minimax_i2v" || workflow === "minimax_i2v_bf16";
  const remote = findRunwareModel(workflow);
  const limit = remote ? Math.max(0, remote.reference_videos - 1) : minimax ? MINIMAX_VIDEO_LIMIT - 1 : 0;
  if (!limit || value.length > limit) return "invalid";
  const ids = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0 && item.length <= 80);
  if (ids.length !== value.length || new Set(ids).size !== ids.length) return "invalid";
  return ids;
}

function readSeed(body: unknown): number | null {
  if (!body || typeof body !== "object" || !("seed" in body)) return null;
  const value = (body as Record<string, unknown>).seed;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= 2 ** 53) return null;
  return value;
}

function extOf(contentType: string, podPath: string): string {
  const fromName = podPath.split(".").pop()?.toLowerCase() || "";
  if (fromName === "jpeg") return "jpg";
  if (["png", "jpg", "webp", "gif", "mp4", "webm"].includes(fromName)) return fromName;
  if (contentType.includes("mp4")) return "mp4";
  if (contentType.includes("webm")) return "webm";
  if (contentType.includes("jpeg")) return "jpg";
  if (contentType.includes("webp")) return "webp";
  return "png";
}
