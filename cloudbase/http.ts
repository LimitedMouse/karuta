import { ApiError, createRoom, operate, roundAudio, type RoomStore, type AudioLoader } from "./service";

export async function handle(request: Request, store: RoomStore, options: { origins: string; audioBase: string; audioLoader?: AudioLoader }) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const allowed = !origin || origin === url.origin || options.origins.split(",").map(v => v.trim()).includes(origin);
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
  if (origin && allowed) headers.set("Access-Control-Allow-Origin", origin);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: new Headers([...headers, ["Content-Type", "application/json; charset=utf-8"]]),
  });
  if (!allowed) return json({ error: "Invalid origin" }, 403);
  if (request.method === "OPTIONS") {
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    return new Response(null, { status: 204, headers });
  }
  try {
    if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, backend: "cloudbase-polling" });
    if (url.pathname === "/api/rooms" && request.method === "POST") return json(await createRoom(store));
    const match = url.pathname.match(/^\/api\/rooms\/(\d{4})\/(join|poll|action|audio\/[a-f0-9-]{36})$/);
    if (!match) throw new ApiError(404, "Not found");
    if (match[2].startsWith("audio/") && request.method === "GET") {
      headers.set("Content-Type", "audio/mpeg");
      const bytes = await roundAudio(store, match[1], url.pathname, options.audioBase, options.audioLoader);
      return new Response(new Uint8Array(bytes), { headers });
    }
    if (request.method !== "POST") throw new ApiError(405, "Method not allowed");
    const raw = await request.text();
    if (raw.length > 4096) throw new ApiError(413, "Request too large");
    let body;
    try { body = JSON.parse(raw); } catch { throw new ApiError(400, "Invalid JSON"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Invalid body");
    return json(await operate(store, match[1], match[2], body));
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    console.error("CloudBase request failed", error);
    return json({ error: "服务暂时繁忙，请重试" }, 503);
  }
}
