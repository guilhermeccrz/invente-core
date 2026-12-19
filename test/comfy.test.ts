import assert from "node:assert/strict";
import test from "node:test";
import { executeComfy } from "../src/comfy.js";
import { generatingProgress } from "../src/progress.js";
import { applyFlux3References, applyFlux3Settings, applyFrameSize, applyLtxSettings, applyMinimaxSettings, patchWorkflow, type WorkflowManifest } from "../src/workflow.js";
import { executionWorkflow, loadWorkflow } from "../src/catalog.js";

test("progresso sobe com o tempo e para em 90", () => {
  const started = Date.parse("2026-11-16T00:00:00.000Z");
  assert.equal(generatingProgress(started, started, 480), 35);
  assert.equal(generatingProgress(started, started + 240_000, 480), 62);
  assert.equal(generatingProgress(started, started + 480_000, 480), 90);
});

test("patch troca prompt e seed e desconecta a imagem de exemplo", () => {
  const manifest: WorkflowManifest = {
    kind: "video",
    prompt: [{ node: "encode", input: "text" }],
    seeds: [{ node: "sample", input: "seed" }],
    load_image: { node: "load", input: "image" },
    load_video: null,
    output_node: "save",
  };
  const patched = patchWorkflow(
    {
      load: { class_type: "LoadImage", inputs: { image: "exemplo.png" } },
      encode: { class_type: "Text", inputs: { text: "antigo", pixels: ["load", 0] } },
      sample: { class_type: "Sampler", inputs: { seed: 1 } },
    },
    manifest,
    { prompt: "um gato", seed: 99, disconnectImage: true },
  );
  assert.equal(patched.encode.inputs.text, "um gato");
  assert.equal(patched.sample.inputs.seed, 99);
  assert.equal(patched.load, undefined);
  assert.equal(patched.encode.inputs.pixels, undefined);
});

test("flux sem imagem usa o grafo de texto e com imagem usa o de referencia", () => {
  assert.equal(executionWorkflow("flux2_t2i", false), "flux2_text_t2i");
  assert.equal(executionWorkflow("flux2_text_t2i", false), "flux2_text_t2i");
  assert.equal(executionWorkflow("flux2_t2i", true), "flux2_t2i");
  assert.equal(executionWorkflow("flux2_text_t2i", true), "flux2_t2i");
  assert.equal(executionWorkflow("zimage_t2i", false), "zimage_t2i");
  const text = loadWorkflow("flux2_text_t2i");
  assert.equal(text.manifest.load_image, null);
  assert.equal(text.prompt["98_12"].inputs.unet_name, "flux2_dev_fp8mixed.safetensors");
  applyFrameSize(text.prompt, "flux2_text_t2i", 1344, 768);
  assert.equal(text.prompt["98_47"].inputs.width, 1344);
  assert.equal(text.prompt["98_48"].inputs.height, 768);
  const edit = loadWorkflow("flux2_t2i");
  assert.equal(edit.prompt["46"].class_type, "LoadImage");
  assert.equal(edit.prompt["98_12"], undefined);
});

test("minimax guarda segundos e proporcao e liga varias imagens e videos", () => {
  const loaded = loadWorkflow("minimax_i2v");
  assert.equal(loaded.prompt["127"].inputs.unet_name, "minimax_h3_ref2va_pruned_int8_convrot.safetensors");
  assert.equal(loaded.prompt["136"].class_type, "MiniMaxH3ReferenceToVideo");
  assert.equal(loaded.prompt["92"].inputs.format, "auto");
  assert.equal(loaded.prompt["92"].inputs["format.codec"], "auto");
  const withRefs = patchWorkflow(loaded.prompt, loaded.manifest, {
    prompt: "Use <Picture 1> e <Video 1>",
    seed: 7,
    imageName: "foto.png",
  });
  applyMinimaxSettings(withRefs, {
    seconds: 8,
    aspect: "16:9 (Widescreen)",
    imageNames: ["foto.png", "outra.png"],
    videoNames: ["cena.mp4"],
  });
  assert.equal(withRefs["132"].inputs.value, 8);
  assert.equal(withRefs["115"].inputs.aspect_ratio, "16:9 (Widescreen)");
  assert.equal(withRefs["138"].inputs.value, "Use <Picture 1> e <Video 1>");
  assert.equal(withRefs["129"].inputs.noise_seed, 7);
  assert.equal(withRefs["137"].inputs.image, "foto.png");
  assert.equal(withRefs.ref_image_1.inputs.image, "outra.png");
  assert.deepEqual(withRefs["136"].inputs["ref_images.ref_image_0"], ["137", 0]);
  assert.deepEqual(withRefs["136"].inputs["ref_images.ref_image_1"], ["ref_image_1", 0]);
  assert.equal(withRefs.ref_video_0.inputs.file, "cena.mp4");
  assert.deepEqual(withRefs["136"].inputs["ref_videos.ref_video_0"], ["ref_video_frames_0", 0]);
  assert.deepEqual(withRefs["136"].inputs["ref_video_audios.ref_video_audio_0"], ["ref_video_frames_0", 1]);
  assert.equal(withRefs["139"], undefined);

  const textOnly = patchWorkflow(structuredClone(loaded.prompt), loaded.manifest, {
    prompt: "um barco",
    seed: 7,
    disconnectImage: true,
  });
  applyMinimaxSettings(textOnly, { seconds: 5, aspect: "1:1 (Square)", imageNames: [], videoNames: [] });
  assert.equal(textOnly["137"], undefined);
  assert.equal(textOnly["136"].inputs["ref_images.ref_image_0"], undefined);
  assert.equal(textOnly["136"].inputs["ref_images.ref_image_1"], undefined);
});

test("minimax bf16 usa o mesmo grafo de referencia", () => {
  const int8 = loadWorkflow("minimax_i2v");
  const bf16 = loadWorkflow("minimax_i2v_bf16");
  assert.equal(bf16.prompt["127"].inputs.unet_name, int8.prompt["127"].inputs.unet_name);
  assert.equal(bf16.prompt["128"].inputs.clip_name, "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors");
  assert.equal(bf16.manifest.prompt[0]?.node, "138");
});

test("ltx pede uma imagem, flux 3 troca o grafo e wan bf16 pede imagem e video", () => {
  const ltx = loadWorkflow("ltx2_3_i2v");
  assert.equal(ltx.prompt["269"].class_type, "LoadImage");
  assert.equal(ltx.prompt["320_316"].inputs.ckpt_name, "ltx-2.3-22b-dev-fp8.safetensors");
  assert.equal(ltx.prompt["320_280"].inputs.sampler_name, "euler");
  assert.equal(ltx.manifest.prompt[0].node, "320_319");
  ltx.prompt["320_305"].inputs.batch_size = 25;
  applyLtxSettings(ltx.prompt, { seconds: 8, fps: 24, width: 720, height: 1280 });
  assert.equal(ltx.prompt["320_305"].inputs.frames_number, 97);
  assert.equal(ltx.prompt["320_305"].inputs.frame_rate, 25);
  assert.equal(ltx.prompt["320_305"].inputs.batch_size, 1);
  assert.equal(ltx.prompt["320_301"].inputs.value, 8);
  assert.equal(ltx.prompt["320_300"].inputs.value, 24);
  assert.equal(ltx.prompt["320_312"].inputs.value, 720);
  const flux3 = loadWorkflow("flux3_klein_t2i");
  assert.equal(Object.values(flux3.prompt).some((node) => node.class_type === "LoadImage"), false);
  assert.equal(flux3.prompt["18_1"].inputs.unet_name, "flux3-image-klein-base-int8-convrot.safetensors");
  assert.equal(flux3.prompt["19"].inputs.aspect_ratio, "1:1 (Square)");
  assert.equal(flux3.prompt["19"].inputs.megapixels, 1);
  assert.equal(flux3.manifest.prompt[0].node, "18_17");
  applyFlux3Settings(flux3.prompt, { steps: 30, cfg: 2.5, upsampler: false });
  applyFrameSize(flux3.prompt, "flux3_klein_t2i", 1344, 768);
  assert.equal(flux3.prompt["18_7"].inputs.steps, 30);
  assert.equal(flux3.prompt["18_7"].inputs.cfg, 2.5);
  assert.equal(flux3.prompt["18_16"].inputs.switch, false);
  assert.equal(flux3.prompt["18_6"].inputs.width, 1344);
  assert.equal(executionWorkflow("flux3_klein_t2i", false), "flux3_klein_t2i");
  assert.equal(executionWorkflow("flux3_klein_t2i", true), "flux3_klein_edit");
  assert.equal(executionWorkflow("flux3_klein_edit", false), "flux3_klein_t2i");
  const edit = loadWorkflow("flux3_klein_edit");
  assert.equal(edit.prompt["54"].class_type, "LoadImage");
  assert.equal(edit.prompt["59"].inputs.unet_name, "flux3-image-klein-base-int8-convrot.safetensors");
  const patched = patchWorkflow(edit.prompt, edit.manifest, { prompt: "deixe o vestido vermelho", seed: 4, imageName: "foto.png" });
  assert.equal(patched["54"].inputs.image, "foto.png");
  assert.equal(patched.prompt.inputs.value, "deixe o vestido vermelho");
  applyFlux3References(patched, ["foto.png", "segunda.png", "terceira.png"]);
  assert.equal(patched["54"].inputs.image, "foto.png");
  assert.equal(patched.ref_1.inputs.image, "segunda.png");
  assert.equal(patched.ref_2.inputs.image, "terceira.png");
  assert.deepEqual(patched["17"].inputs["images.image1"], ["ref_1", 0]);
  assert.deepEqual(patched["17"].inputs["images.image2"], ["ref_2", 0]);
  assert.equal(patched["17"].inputs["images.image3"], undefined);
  applyFlux3Settings(patched, { steps: 20, cfg: 1, upsampler: true });
  assert.equal(patched["7"].inputs.steps, 20);
  assert.equal(patched["51"].inputs.switch, true);
  applyFlux3Settings(patched, { steps: 20, cfg: 1, upsampler: false });
  assert.equal(patched["51"].inputs.switch, true);
  const wan = loadWorkflow("wan_animate_bf16");
  assert.equal(wan.prompt["672_578"].inputs.unet_name, "wan_animate_2_bf16.safetensors");
  assert.equal(wan.prompt["189"].class_type, "LoadImage");
  assert.equal(wan.prompt["240"].class_type, "LoadVideo");
  assert.equal(wan.manifest.prompt[0].node, "672_585");
  assert.equal(loadWorkflow("wan_animate").prompt["672_578"].inputs.unet_name, "wan_animate_2_int8_convrot.safetensors");
});

test("dimensao escolhida entra no latent do flux e do zimage", () => {
  const flux = loadWorkflow("flux2_t2i");
  applyFrameSize(flux.prompt, "flux2_t2i", 1344, 768);
  assert.equal(flux.prompt["68_47"].inputs.width, 1344);
  assert.equal(flux.prompt["68_47"].inputs.height, 768);
  assert.equal(flux.prompt["68_48"].inputs.width, 1344);
  const zimage = loadWorkflow("zimage_t2i");
  applyFrameSize(zimage.prompt, "zimage_t2i", 832, 1216);
  assert.equal(zimage.prompt["57_13"].inputs.width, 832);
  assert.equal(zimage.prompt["57_13"].inputs.height, 1216);
});

test("cliente espera o history e devolve o caminho no pod", async () => {
  let polls = 0;
  const sleeps: number[] = [];
  const fetchImpl = (async (url: string | URL) => {
    const href = String(url);
    if (href.endsWith("/prompt")) {
      return new Response(JSON.stringify({ prompt_id: "p1" }), { status: 200 });
    }
    if (href.includes("/history/p1")) {
      polls += 1;
      if (polls < 2) return new Response("{}", { status: 200 });
      return new Response(
        JSON.stringify({
          p1: {
            status: { completed: true, status_str: "success" },
            outputs: { "9": { images: [{ filename: "z-image-turbo_00002_.png", subfolder: "", type: "output" }] } },
          },
        }),
        { status: 200 },
      );
    }
    if (href.includes("/view")) return new Response(Buffer.from("png"), { status: 200, headers: { "content-type": "image/png" } });
    return new Response("no", { status: 404 });
  }) as typeof fetch;
  const result = await executeComfy({
    baseUrl: "https://pod.example",
    token: "segredo",
    prompt: { "9": { class_type: "SaveImage", inputs: {} } },
    timeoutMs: 20_000,
    outputNode: "9",
    fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: (() => {
      let clock = 0;
      return () => {
        clock += 1000;
        return clock;
      };
    })(),
  });
  assert.equal(result.podPath, "/workspace/ComfyUI/output/z-image-turbo_00002_.png");
  assert.equal(result.contentType, "image/png");
  assert.deepEqual(sleeps, [4000, 4000]);
});

test("timeout interrompe so o prompt que estourou", async () => {
  let body = "";
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const href = String(url);
    if (href.endsWith("/prompt")) return new Response(JSON.stringify({ prompt_id: "p9" }), { status: 200 });
    if (href.endsWith("/interrupt")) {
      body = String(init?.body || "");
      return new Response("ok", { status: 200 });
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  await assert.rejects(
    () =>
      executeComfy({
        baseUrl: "https://pod.example",
        token: "segredo",
        prompt: { "9": { class_type: "SaveImage", inputs: {} } },
        timeoutMs: 3000,
        fetchImpl,
        sleep: async () => undefined,
        now: (() => {
          let clock = 0;
          return () => (clock += 2000);
        })(),
      }),
    /comfy_timeout/,
  );
  assert.equal(body, JSON.stringify({ prompt_id: "p9" }));
});

test("uma consulta lenta ao history nao cancela o prompt", async () => {
  let polls = 0;
  let interrupts = 0;
  const fetchImpl = (async (url: string | URL) => {
    const href = String(url);
    if (href.endsWith("/prompt")) return new Response(JSON.stringify({ prompt_id: "p2" }), { status: 200 });
    if (href.endsWith("/interrupt")) {
      interrupts += 1;
      return new Response("ok", { status: 200 });
    }
    if (href.includes("/history/p2")) {
      polls += 1;
      if (polls === 1) throw Object.assign(new Error("demorou"), { name: "TimeoutError" });
      return new Response(
        JSON.stringify({
          p2: {
            status: { completed: true, status_str: "success" },
            outputs: { "9": { images: [{ filename: "flux.png", subfolder: "", type: "output" }] } },
          },
        }),
        { status: 200 },
      );
    }
    if (href.includes("/view")) return new Response(Buffer.from("png"), { status: 200, headers: { "content-type": "image/png" } });
    return new Response("no", { status: 404 });
  }) as typeof fetch;
  const result = await executeComfy({
    baseUrl: "https://pod.example",
    token: "segredo",
    prompt: { "9": { class_type: "SaveImage", inputs: {} } },
    timeoutMs: 20_000,
    outputNode: "9",
    fetchImpl,
    sleep: async () => undefined,
    now: (() => {
      let clock = 0;
      return () => (clock += 1000);
    })(),
  });
  assert.equal(result.podPath, "/workspace/ComfyUI/output/flux.png");
  assert.equal(interrupts, 0);
});
