import { randomUUID } from "node:crypto";
import { findRunwareModel, frameSize } from "./aggregators.js";
import type { Job } from "./store.js";

export type RunwareMedia = { bytes: Buffer; contentType: string; url: string; cost: number | null };

type RunwareDeps = {
  key: string;
  loadAsset: (assetId: string) => Promise<{ bytes: Buffer; contentType: string }>;
};

export async function runRunware(job: Job, deps: RunwareDeps): Promise<RunwareMedia> {
  if (!deps.key) throw new Error("runware_sem_chave");
  const model = findRunwareModel(job.workflow);
  if (!model) throw new Error("workflow_invalido");
  const taskUUID = randomUUID();
  const payload = await buildTask(job, model.id, taskUUID, deps);
  const submitted = await postRunware(deps.key, [payload]);
  const ready = job.kind === "video" || submitted.status === "processing"
    ? await pollRunware(deps.key, taskUUID, job.kind === "video" ? 15 * 60_000 : 120_000)
    : submitted;
  const url = job.kind === "video" ? ready.videoURL : ready.imageURL;
  if (!url) throw new Error(ready.error || "runware_sem_arquivo");
  const file = await fetch(url);
  if (!file.ok) throw new Error("runware_download");
  const bytes = Buffer.from(await file.arrayBuffer());
  const contentType = file.headers.get("content-type") || (job.kind === "video" ? "video/mp4" : "image/jpeg");
  return { bytes, contentType, url, cost: typeof ready.cost === "number" ? ready.cost : null };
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
  const size = frameSize(aspect, resolution);
  const task: Record<string, unknown> = {
    taskType: model.kind === "video" ? "videoInference" : "imageInference",
    taskUUID,
    model: model.remote,
    positivePrompt: job.prompt,
    includeCost: true,
    deliveryMethod: model.kind === "video" ? "async" : "sync",
    outputFormat: job.output_format || model.default_format,
    seed: job.seed,
  };
  if (model.kind === "video") {
    task.duration = job.duration_seconds || model.default_seconds || 5;
    if (resolution) task.resolution = resolution;
    else {
      task.width = job.width || size.width;
      task.height = job.height || size.height;
    }
  } else if (resolution) {
    task.resolution = resolution;
  } else {
    task.width = job.width || size.width;
    task.height = job.height || size.height;
  }
  if (Object.keys(inputs).length) task.inputs = inputs;
  const settings: Record<string, unknown> = {};
  if (model.audio) settings.audio = job.audio ?? model.default_audio ?? true;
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

async function postRunware(key: string, body: unknown): Promise<Record<string, unknown> & { status?: string; imageURL?: string; videoURL?: string; cost?: number; error?: string }> {
  const response = await fetch("https://api.runware.ai/v1", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json() as { data?: Record<string, unknown>[]; errors?: { message?: string }[] };
  if (!response.ok || json.errors?.length) throw new Error(json.errors?.[0]?.message || "runware_rejeitou");
  const row = json.data?.[0];
  if (!row) throw new Error("runware_sem_resposta");
  return row;
}

async function pollRunware(key: string, taskUUID: string, timeoutMs: number): Promise<Record<string, unknown> & { imageURL?: string; videoURL?: string; cost?: number; error?: string }> {
  const started = Date.now();
  let wait = 2000;
  while (Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(8000, wait + 1000);
    const row = await postRunware(key, [{ taskType: "getResponse", taskUUID }]);
    if (row.status === "success" || row.imageURL || row.videoURL) return row;
    if (row.status === "error") throw new Error(String(row.error || "runware_falhou"));
  }
  throw new Error("runware_timeout");
}
