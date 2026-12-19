export type PlannedShot = {
  prompt: string;
  camera_move: string;
  duration_sec: number;
  character_tags: string[];
};

export async function planShots(input: {
  apiKey: string;
  premise: string;
  style: string;
  aspect: string;
  characters: { name: string; visual_description: string }[];
}): Promise<PlannedShot[]> {
  if (!input.apiKey) throw new Error("planner_indisponivel");
  const cast = input.characters.map((item) => `@${item.name}: ${item.visual_description}`).join("\n") || "nenhum personagem salvo";
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${input.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      temperature: 0.4,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "Você monta storyboard para iniciantes. Responda só JSON com a chave shots, uma lista de 4 a 6 planos. Cada plano tem prompt em português, camera_move, duration_sec entre 4 e 8, e character_tags com os nomes sem @. Não peça texto na tela.",
        },
        {
          role: "user",
          content: `Ideia: ${input.premise}\nEstilo: ${input.style}\nProporção: ${input.aspect}\nPersonagens:\n${cast}`,
        },
      ],
    }),
  });
  if (!response.ok) throw new Error("planner_falhou");
  const body = await response.json() as { choices?: { message?: { content?: string } }[] };
  const raw = body.choices?.[0]?.message?.content || "";
  const parsed = JSON.parse(raw) as { shots?: PlannedShot[] };
  const shots = Array.isArray(parsed.shots) ? parsed.shots : [];
  if (shots.length < 1) throw new Error("planner_vazio");
  return shots.slice(0, 6).map((shot) => ({
    prompt: String(shot.prompt || "").slice(0, 2000),
    camera_move: String(shot.camera_move || "Estático").slice(0, 80),
    duration_sec: snapDuration(Number(shot.duration_sec)),
    character_tags: Array.isArray(shot.character_tags) ? shot.character_tags.map((tag) => String(tag).replace(/^@/, "")).slice(0, 4) : [],
  }));
}

function snapDuration(value: number): number {
  const allowed = [4, 5, 6, 8];
  if (!Number.isFinite(value)) return 5;
  return allowed.reduce((best, item) => (Math.abs(item - value) < Math.abs(best - value) ? item : best));
}
