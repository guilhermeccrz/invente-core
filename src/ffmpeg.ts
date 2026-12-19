import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export async function extractLastFrame(video: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "invente-frame-"));
  const input = path.join(dir, "clip.mp4");
  const output = path.join(dir, "last.png");
  try {
    await writeFile(input, video);
    const frames = await probeFrames(input);
    const last = Math.max(0, frames - 1);
    await run("ffmpeg", ["-y", "-i", input, "-vf", `select=eq(n\\,${last})`, "-vframes", "1", output]);
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function stitchClips(clips: Buffer[]): Promise<Buffer> {
  if (clips.length === 0) throw new Error("stitch_vazio");
  const dir = await mkdtemp(path.join(tmpdir(), "invente-stitch-"));
  try {
    const names: string[] = [];
    for (const [index, clip] of clips.entries()) {
      const name = path.join(dir, `clip-${index}.mp4`);
      await writeFile(name, clip);
      names.push(name);
    }
    const list = path.join(dir, "list.txt");
    const output = path.join(dir, "final.mp4");
    await writeFile(list, names.map((name) => `file '${name.replace(/\\/g, "/")}'`).join("\n"));
    await run("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", output]);
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function probeFrames(file: string): Promise<number> {
  const text = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file]);
  const frames = Number(text.trim());
  if (!Number.isFinite(frames) || frames < 1) throw new Error("quadro_ausente");
  return frames;
}

function run(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.slice(0, 240) || `${command}_falhou`));
    });
  });
}
