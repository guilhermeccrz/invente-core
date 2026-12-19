import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../src/app.js";
import { cookieOf, makeDeps } from "./app.test.js";

async function login(deps: ReturnType<typeof makeDeps>) {
  await handle(post("/v1/auth/register", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  const token = deps.sent[0].text.match(/token=([^&\s]+)/)?.[1] || "";
  await handle(post("/v1/auth/verify", { token }), deps);
  const user = await deps.store.findUserByEmail("ana@invente.ai");
  if (user) {
    user.token_balance = 5000;
    await deps.store.saveUser(user);
  }
  const logged = await handle(post("/v1/auth/login", { email: "ana@invente.ai", password: "senha-forte" }), deps);
  return cookieOf(logged.headers["set-cookie"]);
}

test("personagem aprovado entra no prompt e o plano do diretor sai sem cobrar token", async () => {
  const deps = makeDeps({
    planShots: async () => [
      { prompt: "Maya atravessa a rua", camera_move: "Estático", duration_sec: 5, character_tags: ["Maya"] },
      { prompt: "Maya olha a vitrine", camera_move: "Push in", duration_sec: 4, character_tags: ["Maya"] },
    ],
  });
  const cookie = await login(deps);
  const created = await handle(post("/v1/characters", { name: "Maya", visual_description: "mulher de casaco vermelho e cabelo curto" }, cookie), deps);
  assert.equal(created.status, 201);
  const character = created.body as { id: string };
  await deps.store.saveAsset({
    id: "folhafrente01",
    user_id: (await deps.store.findUserByEmail("ana@invente.ai"))!.id,
    created_at: "2026-11-16T00:00:00.000Z",
    object_name: "invente.ai/users/x/images/folhafrente01.png",
    content_type: "image/png",
    job_id: "jobfolha",
    kind: "image",
    workflow: "flux2_t2i",
    prompt: "frente",
    mode: "manual",
  });
  const approved = await handle(post(`/v1/characters/${character.id}/approve`, { ref_asset_ids: ["folhafrente01"] }, cookie), deps);
  assert.equal(approved.status, 200);

  const project = await handle(post("/v1/projects", { title: "Vitrine", premise: "Maya procura um presente na chuva.", character_ids: [character.id] }, cookie), deps);
  assert.equal(project.status, 201);
  const projectId = (project.body as { project: { id: string } }).project.id;
  const planned = await handle(post(`/v1/projects/${projectId}/plan`, {}, cookie), deps);
  assert.equal(planned.status, 200);
  const plan = planned.body as { tokens: number; shots: { id: string }[] };
  assert.equal(plan.tokens, 0);
  assert.equal(plan.shots.length, 2);
  const user = await deps.store.findUserByEmail("ana@invente.ai");
  assert.equal(user?.token_balance, 5000);

  const frames = await handle(post(`/v1/projects/${projectId}/keyframes`, { workflow: "zimage_t2i" }, cookie), deps);
  assert.equal(frames.status, 200);
  const quote = frames.body as { tokens: number; items: { prompt: string }[] };
  assert.equal(quote.items.length, 2);
  assert.ok(quote.tokens > 0);
  assert.match(quote.items[0].prompt, /Maya atravessa/);
});

test("render do diretor aceita o modelo de video escolhido e mostra o total", async () => {
  const deps = makeDeps({
    planShots: async () => [{ prompt: "plano unico", camera_move: "Estático", duration_sec: 5, character_tags: [] }],
  });
  await deps.store.savePod({
    id: "a6000-sp-1",
    name: "a6000",
    enabled: true,
    base_url: "https://pod.example",
    token_secret: "pod",
    max_concurrent: 1,
    workflows: ["zimage_t2i", "minimax_i2v", "ltx2_3_i2v"],
    image_timeout_seconds: 180,
    video_timeout_seconds: 900,
  });
  const cookie = await login(deps);
  const project = await handle(post("/v1/projects", { premise: "Um farol acende no fim da tarde." }, cookie), deps);
  const projectId = (project.body as { project: { id: string } }).project.id;
  await handle(post(`/v1/projects/${projectId}/plan`, {}, cookie), deps);
  const shot = (await deps.store.listShots(projectId))[0];
  shot.first_frame_asset_id = "quadro0001";
  await deps.store.saveShot(shot);
  const user = await deps.store.findUserByEmail("ana@invente.ai");
  await deps.store.saveAsset({
    id: "quadro0001",
    user_id: user!.id,
    created_at: "2026-11-16T00:00:00.000Z",
    object_name: "invente.ai/users/x/images/quadro0001.png",
    content_type: "image/png",
    job_id: "jobquadro",
    kind: "image",
    workflow: "zimage_t2i",
    prompt: "farol",
    mode: "auto",
  });
  const rendered = await handle(post(`/v1/projects/${projectId}/render`, { workflow: "ltx2_3_i2v" }, cookie), deps);
  assert.equal(rendered.status, 200);
  const body = rendered.body as { tokens: number; items: { workflow: string; image_asset_id: string }[] };
  assert.equal(body.items[0].workflow, "ltx2_3_i2v");
  assert.equal(body.items[0].image_asset_id, "quadro0001");
  assert.ok(body.tokens > 0);
});

function post(path: string, body: unknown, cookie?: string) {
  return {
    method: "POST",
    path,
    query: new URLSearchParams(),
    headers: cookie ? { cookie: `invente_session=${cookie}` } : {},
    body,
    cookies: cookie ? { invente_session: cookie } : {},
  };
}
