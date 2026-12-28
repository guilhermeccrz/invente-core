import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { findRunwareModel, frameSize } from "./aggregators.js";
import type { Job } from "./store.js";

export type RunwareMedia = { bytes: Buffer; contentType: string; url: string; cost: number | null };
export type RunwareAck = { taskUUID: string; status?: string; imageURL?: string; videoURL?: string; cost?: number; error?: string };

type RunwareDeps = {
  key: string;
  loadAsset: (assetId: string) => Promise<{ bytes: Buffer; contentType: string }>;
  webhookUrl?: string;
};

export function runwareHookToken(secret: string): string {
  return createHmac("sha256", secret || "runware").update("runware-hook").digest("base64url");
}

export function runwareHookOk(token: string, secret: string): boolean {
  const expected = runwareHookToken(secret);
  const left = Buffer.from(token);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function runRunware(job: Job, deps: RunwareDeps): Promise<RunwareMedia> {
  const submitted = await submitRunware(job, deps);
  const ready = job.kind === "video" || submitted.status === "processing"
    ? await pollRunware(deps.key, submitted.taskUUID, job.kind === "video" ? 15 * 60_000 : 120_000)
    : submitted;
  return mediaFromRunware(job, ready);
}

export async function submitRunware(job: Job, deps: RunwareDeps): Promise<RunwareAck> {
  if (!deps.key) throw new Error("runware_sem_chave");
  const model = findRunwareModel(job.workflow);
  if (!model) throw new Error("workflow_invalido");
  const taskUUID = job.remote_task_id || randomUUID();
  const payload = await buildTask(job, model.id, taskUUID, deps);
  const submitted = await postRunware(deps.key, [payload]);
  return { ...submitted, taskUUID };
}

export async function pollRunwareOnce(key: string, taskUUID: string): Promise<RunwareAck> {
  return postRunware(key, [{ taskType: "getResponse", taskUUID }]);
}

export async function mediaFromRunware(job: Job, ready: RunwareAck): Promise<RunwareMedia> {
  const url = job.kind === "video" ? ready.videoURL : ready.imageURL;
  if (!url) throw new Error(ready.error || "runware_sem_arquivo");
  const file = await fetch(url);
  if (!file.ok) throw new Error("runware_download");
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = file.headers.get("content-type") || (job.kind === "video" ? "video/mp4" : "image/jpeg");
  return { bytes, contentType, url, cost: typeof ready.cost === "number" ? ready.cost : null };
}

const SEED_MAX: Record<string, number> = {
  "ideogram-4-6": 2147483647,
  "flux-3-klein": Number.MAX_SAFE_INTEGER,
  "nano-banana-2-1": 2147483647,
  "seedance-2-6": 2147483647,
  "seedance-2-6-flash": 2147483647,
  "minimax-h3-max": 4294967295,
  "veo-3-1": 4294967295,
  "runway-gen-4-5": 4294967295,
};

export async function buildRunwareTask(job: Job, modelId: string, taskUUID: string, deps: RunwareDeps): Promise<Record<string, unknown>> {
  return buildTask(job, modelId, taskUUID, deps);
}

function runwareSeed(modelId: string, seed: number): number | null {
  const max = SEED_MAX[modelId];
  if (!max) return null;
  const value = Math.max(0, Math.floor(seed));
  return Math.min(value, max);
}

async function buildTask(job: Job, modelId: string, taskUUID: string, deps: RunwareDeps): Promise<Record<string, unknown>> {
  const model = findRunwareModel(modelId);
  if (!model) throw new Error("workflow_invalido");
  const inputs: Record<string, unknown> = {};
  const frames = model.last_frame || model.image !== "no";
  const useFrames = Boolean(job.image_asset_id) && (model.kind === "video" ? model.last_frame || model.frames_exclusive || model.image === "optional" : false);
  if (model.kind === "video" && useFrames && job.image_asset_id && (model.last_frame || model.id === "runway-gen-4-5" || model.id === "flux-3-1-video" || model.id === "pixverse-7" || model.id.startsWith("kling") || model.id.startsWith("seedance") || model.id.startsWith("minimax") || model.id.startsWith("veo"))) {
    const frameImages = [{ image: await dataUri(deps, job.image_asset_id), frame: "first" }];
    if (job.last_image_asset_id && model.last_frame) frameImages.push({ image: await dataUri(deps, job.last_image_asset_id), frame: "last" });
    inputs.frameImages = frameImages;
  } else if (job.image_asset_id && model.reference_images > 0) {
    const ids = [job.image_asset_id, ...(job.reference_asset_ids || [])].slice(0, model.reference_images);
    inputs.referenceImages = await referenceImages(model.id, ids, deps);
  }
  if (!inputs.frameImages && job.reference_asset_ids?.length && model.reference_images > 0 && !inputs.referenceImages) {
    inputs.referenceImages = await referenceImages(model.id, job.reference_asset_ids.slice(0, model.reference_images), deps);
  }
  const videos = [job.video_asset_id, ...(job.video_asset_ids || [])].filter((id): id is string => Boolean(id));
  if (videos.length && model.reference_videos > 0 && !(model.frames_exclusive && inputs.frameImages)) {
    const uris = [];
    for (const id of videos.slice(0, model.reference_videos)) uris.push(await dataUri(deps, id));
    inputs.referenceVideos = model.id === "pixverse-7" ? uris.map((video, index) => ({ video, tag: `video_${index + 1}` })) : uris;
  }
  const resolution = job.resolution || model.default_resolution;
  const aspect = job.aspect_ratio || model.default_aspect || "16:9";
  const size = frameSize(aspect, resolution, model.id);
  const seed = runwareSeed(model.id, job.seed);
  const task: Record<string, unknown> = {
    taskType: model.kind === "video" ? "videoInference" : "imageInference",
    taskUUID,
    model: model.remote,
    positivePrompt: job.prompt,
    includeCost: true,
    deliveryMethod: model.kind === "video" ? "async" : "sync",
    outputFormat: job.output_format || model.default_format,
  };
  if (seed != null) task.seed = seed;
  if (model.kind === "video" && deps.webhookUrl) task.webhookURL = deps.webhookUrl;
  if (model.kind === "video") {
    task.duration = job.duration_seconds || model.default_seconds || 5;
    const inputLocksSize = Boolean(inputs.frameImages) || Boolean(job.video_asset_id);
    if (inputLocksSize && model.resolutions?.length && resolution) task.resolution = resolution;
    else if (!(model.id === "muse-video-2" && videos.length)) {
      task.width = size.width;
      task.height = size.height;
    }
  } else {
    task.width = job.width || size.width;
    task.height = job.height || size.height;
  }
  if (Object.keys(inputs).length) task.inputs = inputs;
  const settings: Record<string, unknown> = {};
  if (model.audio && model.id !== "veo-3-1") settings.audio = job.audio ?? model.default_audio ?? true;
  if (model.id.startsWith("seedance") && job.render_mode) settings.bitrateMode = job.render_mode;
  if (model.id === "kling-4-5" && job.render_mode) settings.promptMode = job.render_mode;
  if (model.id === "kling-4-0" && job.render_mode) settings.dynamicRange = job.render_mode;
  if (model.id === "flux-3-1-image" || model.id === "flux-3-1-video") settings.mode = job.render_mode || model.default_mode;
  if (model.id === "minimax-h3-max" && job.render_mode) settings.promptExpansion = job.render_mode;
  if (model.id === "ideogram-4-6") settings.quality = job.quality || model.default_quality;
  if (model.id === "gpt-image-2-6-flare") settings.quality = job.quality || model.default_quality;
  if (model.id === "muse-image-2") settings.thinkingLevel = job.quality || model.default_quality;
  if (model.id === "nano-banana-3" || model.id === "nano-banana-2-1") settings.thinkingLevel = job.quality || model.default_quality;
  if (Object.keys(settings).length) task.settings = settings;
  if (model.id === "veo-3-1") task.providerSettings = { google: { generateAudio: job.audio ?? true } };
  void frames;
  return task;
}

async function referenceImages(modelId: string, ids: string[], deps: RunwareDeps): Promise<unknown[]> {
  const uris = [];
  for (const id of ids) uris.push(await dataUri(deps, id));
  if (modelId === "pixverse-7") return uris.map((image, index) => ({ image, tag: `image_${index + 1}` }));
  return uris;
}

async function dataUri(deps: RunwareDeps, assetId: string): Promise<string> {
  const asset = await deps.loadAsset(assetId);
  return `data:${asset.contentType};base64,${asset.bytes.toString("base64")}`;
}

export async function postRunware(key: string, body: unknown): Promise<RunwareAck> {
  let wait = 1000;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch("https://api.runware.ai/v1", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json() as { data?: Record<string, unknown>[]; errors?: { message?: string; retryAfter?: number }[]; retryAfter?: number };
    const retryAfter = retrySeconds(response, json);
    if ((response.status === 429 || response.status === 503 || response.status === 504) && attempt < 5) {
      await sleep((retryAfter ?? wait / 1000) * 1000);
      wait = Math.min(16_000, wait * 2);
      continue;
    }
    if (!response.ok || json.errors?.length) throw new Error(json.errors?.[0]?.message || "runware_rejeitou");
    const row = json.data?.[0];
    if (!row) throw new Error("runware_sem_resposta");
    return row as RunwareAck;
  }
  throw new Error("runware_limite");
}

async function pollRunware(key: string, taskUUID: string, timeoutMs: number): Promise<RunwareAck> {
  const started = Date.now();
  let wait = 2000;
  while (Date.now() - started < timeoutMs) {
    await sleep(wait);
    wait = Math.min(8000, wait + 1000);
    const row = await pollRunwareOnce(key, taskUUID);
    if (row.status === "success" || row.imageURL || row.videoURL) return row;
    if (row.status === "error") throw new Error(String(row.error || "runware_falhou"));
  }
  throw new Error("runware_timeout");
}

function retrySeconds(response: Response, json: { retryAfter?: number; errors?: { retryAfter?: number }[] }): number | null {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return header;
  const field = json.retryAfter ?? json.errors?.[0]?.retryAfter;
  return typeof field === "number" && field > 0 ? field : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
