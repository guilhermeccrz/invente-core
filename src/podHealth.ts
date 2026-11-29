export async function comfyReady(baseUrl: string, token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!base || !token) return false;
  try {
    const response = await fetchImpl(`${base}/system_stats`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { system?: unknown };
    return Boolean(body && typeof body === "object" && "system" in body);
  } catch {
    return false;
  }
}
