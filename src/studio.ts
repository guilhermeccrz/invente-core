import { findWorkflow } from "./catalog.js";
import { planShots, type PlannedShot } from "./planner.js";
import { resolveChoice, type Rates } from "./pricing.js";
import { resolveOffer } from "./offers.js";
import { loadSettings } from "./platform.js";
import { newId } from "./session.js";
import type { Character, Project, Shot, Store, User } from "./store.js";
import type { AppRequest, AppResponse, Deps } from "./app.js";

const planHits = new Map<string, number[]>();

export async function routeStudio(req: AppRequest, deps: Deps): Promise<AppResponse | null> {
  const { method, path } = req;
  if (method === "GET" && path === "/v1/characters") return listCharacters(req, deps);
  if (method === "POST" && path === "/v1/characters") return createCharacter(req, deps);
  if (method === "POST" && path.startsWith("/v1/characters/") && path.endsWith("/sheet")) {
    return queueCharacterSheet(req, deps, path.slice("/v1/characters/".length, -"/sheet".length));
  }
  if (method === "POST" && path.startsWith("/v1/characters/") && path.endsWith("/approve")) {
    return approveCharacter(req, deps, path.slice("/v1/characters/".length, -"/approve".length));
  }
  if (method === "DELETE" && path.startsWith("/v1/characters/")) return deleteCharacter(req, deps, path.slice("/v1/characters/".length));
  if (method === "GET" && path === "/v1/projects") return listProjects(req, deps);
  if (method === "POST" && path === "/v1/projects") return createProject(req, deps);
  if (method === "GET" && path.startsWith("/v1/projects/") && !path.slice("/v1/projects/".length).includes("/")) {
    return getProject(req, deps, path.slice("/v1/projects/".length));
  }
  if (method === "PATCH" && path.startsWith("/v1/projects/") && !path.slice("/v1/projects/".length).includes("/")) {
    return patchProject(req, deps, path.slice("/v1/projects/".length));
  }
  if (method === "POST" && path.startsWith("/v1/projects/") && path.endsWith("/plan")) {
    return planProject(req, deps, path.slice("/v1/projects/".length, -"/plan".length));
  }
  if (method === "PATCH" && path.startsWith("/v1/shots/")) return patchShot(req, deps, path.slice("/v1/shots/".length));
  if (method === "POST" && path.startsWith("/v1/projects/") && path.endsWith("/keyframes")) {
    return renderKeyframes(req, deps, path.slice("/v1/projects/".length, -"/keyframes".length));
  }
  if (method === "POST" && path.startsWith("/v1/projects/") && path.endsWith("/render")) {
    return renderShots(req, deps, path.slice("/v1/projects/".length, -"/render".length));
  }
  if (method === "POST" && path.startsWith("/v1/projects/") && path.endsWith("/stitch")) {
    return stitchProject(req, deps, path.slice("/v1/projects/".length, -"/stitch".length));
  }
  return null;
}

export async function applyCharacterMentions(store: Store, userId: string, prompt: string, imageAssetId: string | null, referenceIds: string[]): Promise<{ prompt: string; image_asset_id: string | null; reference_asset_ids: string[] } | { error: string }> {
  const names = [...prompt.matchAll(/@([A-Za-z0-9_]{2,40})/g)].map((match) => match[1].toLowerCase());
  if (names.length === 0) return { prompt, image_asset_id: imageAssetId, reference_asset_ids: referenceIds };
  const characters = await store.listCharacters(userId);
  const picked: Character[] = [];
  for (const name of names) {
    const found = characters.find((item) => item.status === "ready" && item.name.toLowerCase() === name);
    if (!found) return { error: "personagem_ausente" };
    if (!picked.some((item) => item.id === found.id)) picked.push(found);
  }
  const notes = picked.map((item) => `@${item.name}: ${item.visual_description}`).join(" ");
  const refs = [...referenceIds];
  let image = imageAssetId;
  for (const character of picked) {
    const assetId = character.hero_asset_id || character.ref_asset_ids[0] || null;
    if (!assetId) continue;
    if (!image) image = assetId;
    else if (assetId !== image && !refs.includes(assetId)) refs.push(assetId);
    for (const extra of character.ref_asset_ids) {
      if (extra !== image && !refs.includes(extra)) refs.push(extra);
    }
  }
  return { prompt: `${notes} ${prompt}`.trim().slice(0, 2000), image_asset_id: image, reference_asset_ids: refs.slice(0, 8) };
}

export async function finishShotJob(deps: Deps, jobId: string, assetId: string, kind: "image" | "video", lastFrameAssetId: string | null): Promise<void> {
  const job = await deps.store.findJob(jobId);
  if (!job?.shot_id) return;
  const shot = await deps.store.findShot(job.shot_id);
  if (!shot) return;
  if (kind === "image") {
    shot.first_frame_asset_id = assetId;
    shot.status = "keyframe_ready";
  } else {
    shot.video_asset_id = assetId;
    shot.last_frame_asset_id = lastFrameAssetId;
    shot.status = "done";
  }
  await deps.store.saveShot(shot);
}

async function listCharacters(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const items = await deps.store.listCharacters(user.id);
  return json(200, { items: items.map(presentCharacter) });
}

async function createCharacter(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const name = readName(req.body);
  const visual = readString(req.body, "visual_description");
  const hero = readString(req.body, "hero_asset_id") || null;
  if (!name || visual.length < 8 || visual.length > 500) return json(400, { error: "dados_invalidos" });
  const existing = await deps.store.listCharacters(user.id);
  if (existing.some((item) => item.name.toLowerCase() === name.toLowerCase())) return json(409, { error: "personagem_em_uso" });
  if (hero) {
    const asset = await deps.store.findAsset(hero);
    if (!asset || asset.user_id !== user.id || asset.kind !== "image") return json(400, { error: "asset_ausente" });
  }
  const character: Character = {
    id: newId(),
    user_id: user.id,
    name,
    visual_description: visual,
    hero_asset_id: hero,
    ref_asset_ids: hero ? [hero] : [],
    status: "draft",
    created_at: deps.now().toISOString(),
  };
  await deps.store.saveCharacter(character);
  return json(201, presentCharacter(character));
}

async function queueCharacterSheet(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const character = await ownedCharacter(deps, user.id, id);
  if (!character) return json(404, { error: "nao_encontrado" });
  const workflow = readString(req.body, "workflow") || "flux2_t2i";
  const choice = resolveOffer(workflow, ratesOf(deps), await loadSettings(deps.store)) || resolveChoice(workflow, ratesOf(deps));
  if (!choice || choice.kind !== "image") return json(400, { error: "workflow_invalido" });
  const angles = [
    ["frente", "folha de personagem, vista de frente, corpo inteiro, fundo neutro"],
    ["tres quartos", "folha de personagem, vista de tres quartos, fundo neutro"],
    ["lado", "folha de personagem, vista de lado, fundo neutro"],
    ["costas", "folha de personagem, vista de costas, corpo inteiro, fundo neutro"],
  ];
  return json(200, {
    character_id: character.id,
    workflow: choice.requested,
    tokens: choice.tokens * angles.length,
    items: angles.map(([angle, shot]) => ({
      kind: "image",
      workflow: choice.requested,
      prompt: `${character.visual_description}. ${shot}. ${angle}.`,
      image_asset_id: character.hero_asset_id,
    })),
  });
}

async function approveCharacter(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const character = await ownedCharacter(deps, user.id, id);
  if (!character) return json(404, { error: "nao_encontrado" });
  const refs = readIds(req.body, "ref_asset_ids");
  if (refs.length === 0) return json(400, { error: "dados_invalidos" });
  for (const assetId of refs) {
    const asset = await deps.store.findAsset(assetId);
    if (!asset || asset.user_id !== user.id || asset.kind !== "image" || asset.deleted_at) return json(400, { error: "asset_ausente" });
  }
  character.ref_asset_ids = refs.slice(0, 4);
  character.hero_asset_id = character.hero_asset_id || refs[0];
  character.status = "ready";
  await deps.store.saveCharacter(character);
  return json(200, presentCharacter(character));
}

async function deleteCharacter(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const character = await ownedCharacter(deps, user.id, id);
  if (!character) return json(404, { error: "nao_encontrado" });
  await deps.store.deleteCharacter(character.id);
  return { status: 204, headers: {} };
}

async function listProjects(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  return json(200, { items: await deps.store.listProjects(user.id) });
}

async function createProject(req: AppRequest, deps: Deps): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const premise = readString(req.body, "premise");
  const title = readString(req.body, "title") || "Curta sem título";
  if (premise.length < 8 || premise.length > 500) return json(400, { error: "dados_invalidos" });
  const now = deps.now().toISOString();
  const project: Project = {
    id: newId(),
    user_id: user.id,
    title: title.slice(0, 80),
    premise,
    style_preset: readString(req.body, "style_preset") || "cinematic",
    aspect_ratio: readString(req.body, "aspect_ratio") || "16:9",
    character_ids: readIds(req.body, "character_ids"),
    video_workflow: readString(req.body, "video_workflow") || "video_auto",
    motion_asset_id: readString(req.body, "motion_asset_id") || null,
    final_asset_id: null,
    status: "draft",
    created_at: now,
    updated_at: now,
  };
  await deps.store.saveProject(project);
  return json(201, { project, shots: [] });
}

async function getProject(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const project = await ownedProject(deps, user.id, id);
  if (!project) return json(404, { error: "nao_encontrado" });
  const shots = await deps.store.listShots(project.id);
  return json(200, { project, shots });
}

async function planProject(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const project = await ownedProject(deps, user.id, id);
  if (!project) return json(404, { error: "nao_encontrado" });
  if (!allowPlan(user.id, deps.now().getTime())) return json(429, { error: "cota_plano" });
  const characters = [];
  for (const characterId of project.character_ids) {
    const character = await ownedCharacter(deps, user.id, characterId);
    if (character) characters.push({ name: character.name, visual_description: character.visual_description });
  }
  let planned: PlannedShot[];
  try {
    planned = deps.planShots
      ? await deps.planShots({ premise: project.premise, style: project.style_preset, aspect: project.aspect_ratio, characters })
      : await planShots({ apiKey: deps.config.openAiKey, premise: project.premise, style: project.style_preset, aspect: project.aspect_ratio, characters });
  } catch {
    return json(503, { error: "planner_indisponivel" });
  }
  const previous = await deps.store.listShots(project.id);
  for (const shot of previous) await deps.store.deleteShot(shot.id);
  const shots: Shot[] = [];
  for (const [index, item] of planned.entries()) {
    const shot: Shot = {
      id: newId(),
      project_id: project.id,
      user_id: user.id,
      order_index: index,
      prompt: `${item.character_tags.map((tag) => `@${tag}`).join(" ")} ${item.prompt}`.trim(),
      camera_move: item.camera_move,
      duration_sec: item.duration_sec,
      character_tags: item.character_tags,
      first_frame_asset_id: null,
      last_frame_asset_id: null,
      video_asset_id: null,
      keyframe_job_id: null,
      video_job_id: null,
      status: "planned",
    };
    await deps.store.saveShot(shot);
    shots.push(shot);
  }
  project.status = "planned";
  project.updated_at = deps.now().toISOString();
  await deps.store.saveProject(project);
  return json(200, { project, shots, tokens: 0 });
}

async function patchProject(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const project = await ownedProject(deps, user.id, id);
  if (!project) return json(404, { error: "nao_encontrado" });
  const motion = readString(req.body, "motion_asset_id");
  if (motion) {
    const asset = await deps.store.findAsset(motion);
    if (!asset || asset.user_id !== user.id || asset.kind !== "video") return json(400, { error: "asset_ausente" });
    project.motion_asset_id = motion;
  }
  const workflow = readString(req.body, "video_workflow");
  if (workflow) project.video_workflow = workflow;
  project.updated_at = deps.now().toISOString();
  await deps.store.saveProject(project);
  return json(200, project);
}

async function patchShot(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const shot = await deps.store.findShot(id);
  if (!shot || shot.user_id !== user.id) return json(404, { error: "nao_encontrado" });
  const prompt = readString(req.body, "prompt");
  if (prompt) shot.prompt = prompt.slice(0, 2000);
  const camera = readString(req.body, "camera_move");
  if (camera) shot.camera_move = camera.slice(0, 80);
  await deps.store.saveShot(shot);
  return json(200, shot);
}

async function renderKeyframes(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const project = await ownedProject(deps, user.id, id);
  if (!project) return json(404, { error: "nao_encontrado" });
  const workflow = readString(req.body, "workflow") || "zimage_t2i";
  const choice = resolveOffer(workflow, ratesOf(deps), await loadSettings(deps.store)) || resolveChoice(workflow, ratesOf(deps));
  if (!choice || choice.kind !== "image") return json(400, { error: "workflow_invalido" });
  const shots = await selectedShots(deps, project.id, req.body);
  if (shots.length === 0) return json(400, { error: "dados_invalidos" });
  return json(200, {
    tokens: choice.tokens * shots.length,
    items: shots.map((shot) => ({
      kind: "image",
      workflow: choice.requested,
      prompt: `${shot.prompt}. ${shot.camera_move}.`,
      project_id: project.id,
      shot_id: shot.id,
    })),
  });
}

async function renderShots(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const project = await ownedProject(deps, user.id, id);
  if (!project) return json(404, { error: "nao_encontrado" });
  const workflow = readString(req.body, "workflow") || project.video_workflow || "video_auto";
  const choice = resolveOffer(workflow, ratesOf(deps), await loadSettings(deps.store)) || resolveChoice(workflow, ratesOf(deps));
  if (!choice || choice.kind !== "video") return json(400, { error: "workflow_invalido" });
  const spec = choice.spec;
  const shots = await selectedShots(deps, project.id, req.body);
  if (shots.length === 0) return json(400, { error: "dados_invalidos" });
  const items = [];
  for (const shot of shots) {
    if (spec.image === "required" && !shot.first_frame_asset_id) return json(400, { error: "asset_ausente" });
    if (spec.video === "required" && !project.motion_asset_id) return json(400, { error: "asset_ausente" });
    items.push({
      kind: "video",
      workflow: choice.requested,
      prompt: `${shot.prompt}. ${shot.camera_move}.`,
      image_asset_id: shot.first_frame_asset_id,
      video_asset_id: spec.video === "required" ? project.motion_asset_id : null,
      duration_seconds: choice.workflow === "minimax_i2v" || choice.workflow === "minimax_i2v_bf16" || choice.workflow === "ltx2_3_i2v" || !findWorkflow(choice.workflow) ? shot.duration_sec : undefined,
      project_id: project.id,
      shot_id: shot.id,
    });
  }
  return json(200, { tokens: choice.tokens * items.length, items });
}

async function stitchProject(req: AppRequest, deps: Deps, id: string): Promise<AppResponse> {
  const user = await requireUser(req, deps);
  if (!user) return json(401, { error: "sem_sessao" });
  const project = await ownedProject(deps, user.id, id);
  if (!project) return json(404, { error: "nao_encontrado" });
  const shots = await deps.store.listShots(project.id);
  const clips = [];
  for (const shot of shots) {
    if (!shot.video_asset_id) return json(409, { error: "plano_sem_video" });
    const asset = await deps.store.findAsset(shot.video_asset_id);
    if (!asset) return json(409, { error: "plano_sem_video" });
    clips.push(await deps.loadMedia(asset.object_name));
  }
  if (deps.config.role !== "worker") {
    const now = deps.now().toISOString();
    const jobId = newId();
    await deps.store.saveJob({
      id: jobId,
      user_id: user.id,
      status: "queued",
      stage: "queued",
      progress: 0,
      created_at: now,
      updated_at: now,
      started_at: null,
      timeout_seconds: 480,
      prompt: project.title,
      workflow: "montagem",
      kind: "video",
      seed: 1,
      image_asset_id: null,
      video_asset_id: null,
      width: null,
      height: null,
      pod_id: null,
      asset_id: null,
      error: null,
      pod_path: null,
      mode: "auto",
      token_cost: 0,
      tokens_state: "spent",
      project_id: project.id,
    });
    await deps.enqueue(jobId);
    return json(202, { job_id: jobId, tokens: 0 });
  }
  if (!deps.stitchClips) return json(503, { error: "ffmpeg_ausente" });
  const bytes = await deps.stitchClips(clips);
  const assetId = newId();
  const name = `${deps.config.mediaPrefix}users/${user.id}/videos/${assetId}.mp4`;
  await deps.saveMedia(name, bytes, "video/mp4");
  await deps.store.saveAsset({
    id: assetId,
    user_id: user.id,
    created_at: deps.now().toISOString(),
    object_name: name,
    content_type: "video/mp4",
    job_id: project.id,
    kind: "video",
    workflow: "montagem",
    prompt: project.title,
    mode: "auto",
    project_id: project.id,
  });
  project.final_asset_id = assetId;
  project.status = "done";
  project.updated_at = deps.now().toISOString();
  await deps.store.saveProject(project);
  return json(200, { asset_id: assetId, media_path: `/v1/media/${assetId}`, tokens: 0 });
}

async function selectedShots(deps: Deps, projectId: string, body: unknown): Promise<Shot[]> {
  const shots = await deps.store.listShots(projectId);
  const ids = readIds(body, "shot_ids");
  if (ids.length === 0) return shots;
  return shots.filter((shot) => ids.includes(shot.id));
}

async function ownedCharacter(deps: Deps, userId: string, id: string): Promise<Character | null> {
  const character = await deps.store.findCharacter(id);
  if (!character || character.user_id !== userId) return null;
  return character;
}

async function ownedProject(deps: Deps, userId: string, id: string): Promise<Project | null> {
  const project = await deps.store.findProject(id);
  if (!project || project.user_id !== userId) return null;
  return project;
}

async function requireUser(req: AppRequest, deps: Deps): Promise<User | null> {
  const token = req.cookies.invente_session;
  if (!token) return null;
  const { readSession } = await import("./session.js");
  const payload = readSession(token, deps.config.sessionSecret, deps.now().getTime());
  if (!payload) return null;
  const session = await deps.store.findSession(payload.sid);
  if (!session || session.expires_at <= deps.now().toISOString()) return null;
  const user = await deps.store.findUserById(session.user_id);
  if (!user || user.deleted_at) return null;
  return user;
}

function presentCharacter(character: Character) {
  return {
    ...character,
    handle: `@${character.name}`,
    hero_path: character.hero_asset_id ? `/v1/media/${character.hero_asset_id}` : null,
  };
}

function allowPlan(userId: string, now: number): boolean {
  const recent = (planHits.get(userId) || []).filter((at) => now - at < 60 * 60 * 1000);
  if (recent.length >= 20) return false;
  recent.push(now);
  planHits.set(userId, recent);
  return true;
}

function ratesOf(deps: Deps): Rates {
  return { podUsdPerHour: deps.config.podUsdPerHour, tokenUsd: deps.config.tokenUsd, margin: deps.config.tokenMargin };
}

function readString(body: unknown, key: string): string {
  if (!body || typeof body !== "object" || !(key in body)) return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

function readName(body: unknown): string {
  const name = readString(body, "name").replace(/^@/, "");
  return /^[A-Za-z0-9_]{2,40}$/.test(name) ? name : "";
}

function readIds(body: unknown, key: string): string[] {
  if (!body || typeof body !== "object" || !(key in body)) return [];
  const value = (body as Record<string, unknown>)[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, 8);
}

function json(status: number, body: unknown): AppResponse {
  return { status, body, headers: { "content-type": "application/json; charset=utf-8" } };
}
