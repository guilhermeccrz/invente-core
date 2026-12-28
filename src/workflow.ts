import type { ComfyPrompt } from "./comfy.js";

export type WorkflowTarget = { node: string; input: string };

export type WorkflowManifest = {
  kind: "image" | "video";
  prompt: WorkflowTarget[];
  seeds: WorkflowTarget[];
  load_image: WorkflowTarget | null;
  load_video: WorkflowTarget | null;
  output_node: string | null;
};

export function patchWorkflow(
  source: ComfyPrompt,
  manifest: WorkflowManifest,
  input: { prompt?: string; seed: number; imageName?: string | null; videoName?: string | null; disconnectImage?: boolean },
): ComfyPrompt {
  const prompt = structuredClone(source);
  if (input.prompt) {
    for (const target of manifest.prompt) writeInput(prompt, target, input.prompt);
  }
  for (const target of manifest.seeds) writeInput(prompt, target, input.seed);
  if (input.imageName && manifest.load_image) writeInput(prompt, manifest.load_image, input.imageName);
  else if (input.disconnectImage && manifest.load_image) disconnect(prompt, manifest.load_image.node);
  if (input.videoName && manifest.load_video) writeInput(prompt, manifest.load_video, input.videoName);
  return prompt;
}

const FRAME_NODES: Record<string, { node: string; width: string; height: string }[]> = {
  zimage_t2i: [{ node: "57_13", width: "width", height: "height" }],
  qwen_image_2_1_t2i: [{ node: "459_456", width: "width", height: "height" }],
  flux2_t2i: [
    { node: "68_47", width: "width", height: "height" },
    { node: "68_48", width: "width", height: "height" },
  ],
  flux2_text_t2i: [
    { node: "98_47", width: "width", height: "height" },
    { node: "98_48", width: "width", height: "height" },
  ],
  flux3_klein_t2i: [{ node: "18_6", width: "width", height: "height" }],
};

export const IMAGE_FRAMES = [
  { label: "1:1 · 1024×1024", width: 1024, height: 1024 },
  { label: "3:2 · 1216×832", width: 1216, height: 832 },
  { label: "2:3 · 832×1216", width: 832, height: 1216 },
  { label: "16:9 · 1344×768", width: 1344, height: 768 },
  { label: "9:16 · 768×1344", width: 768, height: 1344 },
] as const;

export function allowedFrame(width: number, height: number): boolean {
  return IMAGE_FRAMES.some((frame) => frame.width === width && frame.height === height);
}

export const MINIMAX_SECONDS = [4, 5, 6, 8, 10, 15] as const;

export const MINIMAX_ASPECTS = [
  { id: "1:1 (Square)", label: "1:1" },
  { id: "16:9 (Widescreen)", label: "16:9" },
  { id: "9:16 (Portrait Widescreen)", label: "9:16" },
  { id: "4:3 (Standard)", label: "4:3" },
  { id: "3:4 (Portrait Standard)", label: "3:4" },
  { id: "3:2 (Photo)", label: "3:2" },
  { id: "2:3 (Portrait Photo)", label: "2:3" },
  { id: "21:9 (Ultrawide)", label: "21:9" },
] as const;

export function minimaxSettings() {
  return {
    seconds: [...MINIMAX_SECONDS],
    default_seconds: 5,
    aspects: MINIMAX_ASPECTS.map((item) => ({ id: item.id, label: item.label })),
    default_aspect: "1:1 (Square)",
  };
}

export function allowedMinimaxSeconds(value: number): boolean {
  return (MINIMAX_SECONDS as readonly number[]).includes(value);
}

export function allowedMinimaxAspect(value: string): boolean {
  return MINIMAX_ASPECTS.some((item) => item.id === value);
}

export const LTX_SECONDS = [4, 5, 6, 8, 10] as const;
export const LTX_FPS = [24, 25] as const;
export const LTX_FRAMES = [
  { label: "16:9 · 1280×720", width: 1280, height: 720 },
  { label: "9:16 · 720×1280", width: 720, height: 1280 },
  { label: "16:9 · 1920×1088", width: 1920, height: 1088 },
  { label: "9:16 · 1088×1920", width: 1088, height: 1920 },
] as const;

export const FLUX3_STEPS = [20, 30, 40, 50] as const;
export const FLUX3_CFGS = [1, 2, 2.5, 3.5, 4, 5] as const;

export type ModelSettings = {
  seconds?: number[];
  default_seconds?: number;
  aspects?: { id: string; label: string }[];
  default_aspect?: string;
  last_frame?: boolean;
  reference_images?: number;
  reference_videos?: number;
  fps?: number[];
  default_fps?: number;
  frames?: { label: string; width: number; height: number }[];
  steps?: number[];
  default_steps?: number;
  cfgs?: number[];
  default_cfg?: number;
  upsampler?: boolean;
  resolutions?: string[];
  default_resolution?: string;
  qualities?: string[];
  default_quality?: string;
  modes?: string[];
  default_mode?: string;
  audio?: boolean;
  default_audio?: boolean;
  formats?: string[];
  default_format?: string;
  frames_exclusive?: boolean;
  resolution_scale?: Record<string, number>;
};

export function modelSettings(id: string): ModelSettings | undefined {
  if (id === "minimax_i2v" || id === "minimax_i2v_bf16") {
    return { ...minimaxSettings(), reference_images: MINIMAX_IMAGE_LIMIT, reference_videos: MINIMAX_VIDEO_LIMIT };
  }
  if (id === "ltx2_3_i2v") {
    return {
      seconds: [...LTX_SECONDS],
      default_seconds: 5,
      fps: [...LTX_FPS],
      default_fps: 25,
      frames: LTX_FRAMES.map((item) => ({ ...item })),
    };
  }
  if (id === "flux3_klein_t2i") {
    return {
      steps: [...FLUX3_STEPS],
      default_steps: 50,
      cfgs: [...FLUX3_CFGS],
      default_cfg: 3.5,
      upsampler: true,
    };
  }
  return undefined;
}

export function allowedLtxSeconds(value: number): boolean {
  return (LTX_SECONDS as readonly number[]).includes(value);
}

export function allowedLtxFps(value: number): boolean {
  return (LTX_FPS as readonly number[]).includes(value);
}

export function allowedLtxFrame(width: number, height: number): boolean {
  return LTX_FRAMES.some((frame) => frame.width === width && frame.height === height);
}

export function allowedFlux3Steps(value: number): boolean {
  return (FLUX3_STEPS as readonly number[]).includes(value);
}

export function allowedFlux3Cfg(value: number): boolean {
  return (FLUX3_CFGS as readonly number[]).includes(value);
}

export const MINIMAX_IMAGE_LIMIT = 9;
export const MINIMAX_VIDEO_LIMIT = 3;

/** O grafo de referência aceita até 9 imagens e 3 vídeos. A ordem vira <Picture N> e <Video N> no texto. */
export function applyMinimaxSettings(
  prompt: ComfyPrompt,
  input: { seconds: number; aspect: string; imageNames: string[]; videoNames: string[] },
): void {
  const duration = prompt["132"];
  const resolution = prompt["115"];
  const model = prompt["136"];
  if (!duration || !resolution || !model || model.class_type !== "MiniMaxH3ReferenceToVideo") throw new Error("workflow_invalido");
  duration.inputs.value = input.seconds;
  resolution.inputs.aspect_ratio = input.aspect;
  for (const key of Object.keys(model.inputs)) {
    if (key.startsWith("ref_images.") || key.startsWith("ref_videos.") || key.startsWith("ref_video_audios.")) delete model.inputs[key];
  }
  delete prompt["137"];
  delete prompt["139"];
  input.imageNames.slice(0, MINIMAX_IMAGE_LIMIT).forEach((name, index) => {
    const node = index === 0 ? "137" : `ref_image_${index}`;
    prompt[node] = { class_type: "LoadImage", inputs: { image: name } };
    model.inputs[`ref_images.ref_image_${index}`] = [node, 0];
  });
  input.videoNames.slice(0, MINIMAX_VIDEO_LIMIT).forEach((name, index) => {
    const load = `ref_video_${index}`;
    const split = `ref_video_frames_${index}`;
    prompt[load] = { class_type: "LoadVideo", inputs: { file: name } };
    prompt[split] = { class_type: "GetVideoComponents", inputs: { video: [load, 0] } };
    model.inputs[`ref_videos.ref_video_${index}`] = [split, 0];
    model.inputs[`ref_video_audios.ref_video_audio_${index}`] = [split, 1];
  });
}

export function applyLtxSettings(
  prompt: ComfyPrompt,
  input: { seconds: number; fps: number; width: number; height: number },
): void {
  const seconds = prompt["320_301"];
  const fps = prompt["320_300"];
  const width = prompt["320_312"];
  const height = prompt["320_299"];
  if (!seconds || !fps || !width || !height) throw new Error("workflow_invalido");
  seconds.inputs.value = input.seconds;
  fps.inputs.value = input.fps;
  width.inputs.value = input.width;
  height.inputs.value = input.height;
  // O arquivo antigo gravava o fps (25) no lote do áudio. O vídeo segue com lote 1
  // e o sampler recusa a junção. Quadros e frame rate do áudio ficam 97 e 25.
  const audio = prompt["320_305"];
  if (audio) {
    audio.inputs.frames_number = 97;
    audio.inputs.frame_rate = 25;
    audio.inputs.batch_size = 1;
  }
}

export const FLUX3_REFERENCE_LIMIT = 4;

/** A primeira imagem já está no LoadImage do grafo. As seguintes entram como <ref_image_1> em diante. */
export function applyFlux3References(prompt: ComfyPrompt, names: string[]): void {
  const model = prompt["17"];
  if (!model) throw new Error("workflow_invalido");
  names.slice(1, FLUX3_REFERENCE_LIMIT).forEach((name, index) => {
    const slot = index + 1;
    const node = `ref_${slot}`;
    prompt[node] = { class_type: "LoadImage", inputs: { image: name } };
    model.inputs[`images.image${slot}`] = [node, 0];
  });
}

export function applyFlux3Settings(prompt: ComfyPrompt, input: { steps: number; cfg: number; upsampler: boolean }): void {
  const textSampler = prompt["18_7"];
  const textChoice = prompt["18_16"];
  if (textSampler && textChoice) {
    textSampler.inputs.steps = input.steps;
    textSampler.inputs.cfg = input.cfg;
    textChoice.inputs.switch = input.upsampler;
    return;
  }
  const editSampler = prompt["7"];
  const editChoice = prompt["51"];
  if (!editSampler || !editChoice) throw new Error("workflow_invalido");
  editSampler.inputs.steps = input.steps;
  editSampler.inputs.cfg = input.cfg;
  // Alternar ligado manda o texto escrito para o codificador. Desligado, o
  // expansor vê só a primeira imagem e apaga os <ref_image_N> das demais.
  editChoice.inputs.switch = true;
}

export function applyFrameSize(prompt: ComfyPrompt, workflowId: string, width: number, height: number): void {
  const targets = FRAME_NODES[workflowId];
  if (!targets) return;
  for (const target of targets) {
    const node = prompt[target.node];
    if (!node) throw new Error("workflow_invalido");
    node.inputs[target.width] = width;
    node.inputs[target.height] = height;
  }
  if (workflowId === "qwen_image_2_1_t2i" && prompt["459_452"]) {
    prompt["459_452"].inputs.resolution = Math.max(width, height);
  }
}

function writeInput(prompt: ComfyPrompt, target: WorkflowTarget, value: string | number): void {
  const node = prompt[target.node];
  if (!node) throw new Error("workflow_invalido");
  node.inputs[target.input] = value;
}

function disconnect(prompt: ComfyPrompt, nodeId: string): void {
  for (const [id, node] of Object.entries(prompt)) {
    if (id === nodeId) continue;
    for (const [key, value] of Object.entries(node.inputs)) {
      if (Array.isArray(value) && String(value[0]) === nodeId) delete node.inputs[key];
    }
  }
  delete prompt[nodeId];
}
