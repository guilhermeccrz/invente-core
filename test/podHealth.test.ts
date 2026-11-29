import assert from "node:assert/strict";
import test from "node:test";
import { comfyReady } from "../src/podHealth.js";

test("o health do Comfy exige o JSON de system_stats", async () => {
  const ok = await comfyReady("https://pod.example/", "token", async () => new Response(JSON.stringify({ system: { os: "linux" } }), { status: 200 }));
  assert.equal(ok, true);
  const login = await comfyReady("https://pod.example", "token", async () => new Response(null, { status: 302, headers: { location: "/login" } }));
  assert.equal(login, false);
  const html = await comfyReady("https://pod.example", "token", async () => new Response("<!DOCTYPE html>", { status: 200, headers: { "content-type": "text/html" } }));
  assert.equal(html, false);
  assert.equal(await comfyReady("https://pod.example", "", async () => new Response("{}", { status: 200 })), false);
});
