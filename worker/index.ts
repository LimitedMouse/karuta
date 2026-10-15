import { DurableObject } from "cloudflare:workers";
import { RoomCore } from "./room";
import { randomRoomCode } from "../src/shared";

interface Env { ROOMS: DurableObjectNamespace<Room>; ASSETS: Fetcher; ALLOWED_ORIGINS?: string }

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowed = origin === url.origin || !!origin &&
      (env.ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).includes(origin);
    const cors = (response: Response) => {
      if (origin && allowed) {
        response.headers.set("Access-Control-Allow-Origin", origin);
        response.headers.append("Vary", "Origin");
      }
      return response;
    };
    if (url.pathname.startsWith("/api/") && request.method === "OPTIONS") {
      if (!allowed) return new Response("Invalid origin", { status: 403 });
      return cors(new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      } }));
    }
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      if (origin && !allowed) return new Response("Invalid origin", { status: 403 });
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = randomRoomCode();
        if (await env.ROOMS.get(env.ROOMS.idFromName(code)).init(code))
          return cors(Response.json({ code }));
      }
      return cors(Response.json({ error: "请稍后重试创建房间" }, { status: 503 }));
    }
    const match = url.pathname.match(/^\/api\/rooms\/(\d{4})(\/audio\/[a-f0-9-]{36})?$/);
    if (match) {
      if (!match[2]) {
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
          return new Response("WebSocket required", { status: 426 });
        if (!allowed)
          return new Response("Invalid origin", { status: 403 });
      }
      const response = await env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
      return match[2] ? cors(response) : response;
    }
    if (url.pathname.startsWith("/api/")) return cors(new Response("Not found", { status: 404 }));
    return env.ASSETS.fetch(request);
  },
};

export class Room extends DurableObject<Env> {
  private game: RoomCore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.game = new RoomCore(ctx, env);
  }
  init(code: string) {
    return this.ctx.blockConcurrencyWhile(async () => {
      if (this.game.state.code) return false;
      await this.game.init(code);
      return true;
    });
  }
  fetch(request: Request) { return this.game.fetch(request, (socket, id) => this.ctx.acceptWebSocket(socket, [id])); }
  alarm() { return this.game.alarm(); }
  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) { return this.game.webSocketMessage(ws, message); }
  webSocketClose(ws: WebSocket) { return this.game.webSocketClose(ws); }
  webSocketError(ws: WebSocket) { return this.game.webSocketError(ws); }
}
