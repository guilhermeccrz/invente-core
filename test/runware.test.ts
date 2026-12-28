import assert from "node:assert/strict";
import test from "node:test";
import { findRunwareModel, RUNWARE_MODELS } from "../src/aggregators.js";
import { buildRunwareTask } from "../src/runware.js";
import type { Job } from "../src/store.js";

const deps = {
  key: "teste",
  loadAsset: async () => ({ bytes: Buffer.from("img"), contentType: "image/png" }),
};

function job(patch: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    user_id: "user-1",
    status: "queued",
    stage: "queued",
    progress: 0,
    created_at: "2026-12-28T00:00:00.000Z",
    updated_at: "2026-12-28T00:00:00.000Z",
    started_at: null,
    timeout_seconds: 480,
    prompt: "cidade anime movimentada",
    workflow: "flux-3-1-image",
    kind: "image",
    seed: 2 ** 40,
    image_asset_id: null,
    video_asset_id: null,
    width: null,
    height: null,
    pod_id: null,
    asset_id: null,
    error: null,
    pod_path: null,
    mode: "manual",
    token_cost: 10,
    tokens_state: "held",
    resolution: "1K",
    output_format: "JPG",
    render_mode: "quality",
    ...patch,
  };
}

test("flux 3.1 image nao manda seed", async () => {
  const task = await buildRunwareTask(job(), "flux-3-1-image", "11111111-1111-4111-8111-111111111111", deps);
  assert.equal(task.model, "bfl:flux@3.1-image");
  assert.equal("seed" in task, false);
  assert.equal("resolution" in task, false);
  assert.equal(task.width, 1008);
  assert.equal(task.height, 1008);
  assert.deepEqual(task.settings, { mode: "quality" });
});

test("flux 3.1 image usa a proporcao escolhida", async () => {
  const task = await buildRunwareTask(job({ aspect_ratio: "16:9", resolution: "1K" }), "flux-3-1-image", "11111111-1111-4111-8111-111111111111", deps);
  assert.equal("resolution" in task, false);
  assert.equal(Number(task.width) > Number(task.height), true);
});

test("ideogram aceita seed e corta o valor no teto do modelo", async () => {
  const task = await buildRunwareTask(job({ workflow: "ideogram-4-6", resolution: null, quality: "medium", width: 1024, height: 1024 }), "ideogram-4-6", "11111111-1111-4111-8111-111111111111", deps);
  assert.equal(task.seed, 2147483647);
  assert.equal(task.width, 1024);
  assert.equal(task.height, 1024);
  assert.equal("resolution" in task, false);
});

test("muse video manda tamanho e nao manda resolution nem seed", async () => {
  const task = await buildRunwareTask(job({
    workflow: "muse-video-2",
    kind: "video",
    resolution: "720p",
    output_format: "MP4",
    aspect_ratio: "1:1",
    duration_seconds: 5,
  }), "muse-video-2", "11111111-1111-4111-8111-111111111111", deps);
  assert.equal("seed" in task, false);
  assert.equal("resolution" in task, false);
  assert.equal(task.width, 720);
  assert.equal(task.height, 720);
});

test("runway usa o quadro 4:3 aceito pelo modelo", async () => {
  const task = await buildRunwareTask(job({
    workflow: "runway-gen-4-5",
    kind: "video",
    resolution: null,
    output_format: "MP4",
    aspect_ratio: "4:3",
    duration_seconds: 5,
  }), "runway-gen-4-5", "11111111-1111-4111-8111-111111111111", deps);
  assert.equal(task.width, 1104);
  assert.equal(task.height, 832);
  assert.equal(typeof task.seed, "number");
});

test("veo manda audio em providerSettings e nao em settings", async () => {
  const task = await buildRunwareTask(job({
    workflow: "veo-3-1",
    kind: "video",
    resolution: "720p",
    output_format: "MP4",
    duration_seconds: 4,
    audio: true,
  }), "veo-3-1", "11111111-1111-4111-8111-111111111111", deps);
  assert.equal("settings" in task, false);
  assert.deepEqual(task.providerSettings, { google: { generateAudio: true } });
});

test("minimax h3 max so oferece os modos do schema", () => {
  assert.deepEqual(findRunwareModel("minimax-h3-max")?.modes, ["balanced", "quality"]);
});

test("cada modelo so recebe seed quando o schema aceita", async () => {
  const withoutSeed = new Set([
    "flux-3-1-image",
    "gpt-image-2-6-flare",
    "nano-banana-3",
    "seedream-5-5",
    "muse-image-2",
    "kling-image-4",
    "minimax-h3-image",
    "kling-4-5",
    "kling-4-0",
    "flux-3-1-video",
    "muse-video-2",
    "pixverse-7",
  ]);
  for (const model of RUNWARE_MODELS) {
    const task = await buildRunwareTask(job({
      workflow: model.id,
      kind: model.kind,
      resolution: model.default_resolution || null,
      width: model.resolutions?.length || model.kind === "video" ? null : 1024,
      height: model.resolutions?.length || model.kind === "video" ? null : 1024,
      output_format: model.default_format || (model.kind === "video" ? "MP4" : "JPG"),
      quality: model.default_quality || null,
      render_mode: model.default_mode || null,
      duration_seconds: model.default_seconds || null,
      aspect_ratio: model.default_aspect || null,
    }), model.id, "11111111-1111-4111-8111-111111111111", deps);
    assert.equal("seed" in task, !withoutSeed.has(model.id), model.id);
    assert.equal("resolution" in task, false, model.id);
    assert.equal(typeof task.width, "number", model.id);
    assert.equal(typeof task.height, "number", model.id);
  }
});
