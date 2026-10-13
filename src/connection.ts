import { apiUrl } from "./urls";
import type { RoomState, RoomPacket } from "./shared";

const pollingEnv = (import.meta as ImportMeta & { env: { VITE_POLL_INTERVAL_MS?: string } }).env;
const configuredInterval = Number(pollingEnv.VITE_POLL_INTERVAL_MS || 1000);
const activeInterval = Number.isFinite(configuredInterval) ? Math.max(500, configuredInterval) : 1000;

export interface RoomConnection {
  readonly transport?: "polling" | "local";
  readyState: number;
  send(data: string): void | Promise<void>;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: (() => void) | null;
  onclose: ((event: { code: number }) => void) | null;
}
export class PollingConnection implements RoomConnection {
  readonly transport = "polling";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  private version = -1;
  private phase: RoomState["phase"] = "lobby";
  private timer?: ReturnType<typeof setTimeout>;
  private polling = false;
  private failures = 0;
  private controller = new AbortController();
  private connectionId = crypto.randomUUID();
  private leaving = false;
  private heartbeatAt = Infinity;
  constructor(private code: string, private token: string, name: string, role: string) {
    queueMicrotask(async () => {
      try {
        const packet = await this.request("join", { name, role });
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.();
        this.apply(packet);
        this.schedule();
      } catch {
        if (this.readyState === 3) return;
        this.onerror?.();
        this.close(4000);
      }
    });
    document.addEventListener("visibilitychange", this.resume);
  }
  private resume = () => {
    if (document.visibilityState === "visible" && this.readyState === 1) {
      clearTimeout(this.timer);
      void this.poll();
    }
  };
  private async request(kind: string, values: object, action = false): Promise<RoomPacket> {
    const sent = Date.now();
    const response = await fetch(apiUrl(`/api/rooms/${this.code}/${kind}`), {
      method: "POST",
      // A simple CORS request avoids a preflight for every click/poll.
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ token: this.token, connectionId: this.connectionId, ...values }),
      signal: action ? AbortSignal.timeout(10000) : AbortSignal.any([this.controller.signal, AbortSignal.timeout(10000)]),
      keepalive: action,
    });
    const packet = await response.json() as RoomPacket;
    if (!response.ok) {
      if (response.status === 409 && kind !== "join") this.close(4001);
      else if (response.status === 401) this.close(4000);
      else if (response.status === 404) this.close(4002);
      throw new Error(packet.error || "请求失败");
    }
    if (typeof packet.heartbeatIn === "number" && Number.isFinite(packet.heartbeatIn)) {
      // Anchor to request start so network latency cannot postpone the heartbeat.
      this.heartbeatAt = sent + Math.max(0, packet.heartbeatIn);
    }
    if (this.readyState === 1) this.emit({ type: "pong", sent, now: packet.now });
    return packet;
  }
  private emit(data: object) { this.onmessage?.({ data: JSON.stringify(data) }); }
  private apply(packet: RoomPacket) {
    if (this.readyState !== 1 || this.leaving) return;
    if (packet.error) this.emit({ type: "error", message: packet.error });
    // Polls and clicks can finish out of order; never restore an older state.
    if (packet.state && packet.version >= this.version) {
      this.version = packet.version;
      this.phase = packet.state.phase;
      this.emit({ type: "state", state: packet.state, now: packet.now });
    }
  }
  private schedule() {
    clearTimeout(this.timer);
    if (this.readyState !== 1 || this.leaving) return;
    const delay = document.visibilityState === "hidden" ? 10000 :
      ["lobby", "finished"].includes(this.phase) ? 2000 : activeInterval;
    this.timer = setTimeout(() => void this.poll(), Math.min(10000, delay * 2 ** this.failures));
  }
  private async poll() {
    if (this.polling || this.readyState !== 1 || this.leaving) return;
    this.polling = true;
    try {
      this.apply(await this.request("poll", { version: this.version, heartbeat: Date.now() >= this.heartbeatAt }));
      this.failures = 0;
    } catch {
      if (this.readyState === 1 && !this.leaving && ++this.failures >= 4) {
        this.onerror?.();
        this.close(4000);
      }
    } finally {
      this.polling = false;
      this.schedule();
    }
  }
  send(data: string) {
    if (this.readyState !== 1) return;
    const message = JSON.parse(data);
    if (message.type === "ping") { void this.poll(); return; }
    if (message.type === "leave") {
      this.leaving = true;
      clearTimeout(this.timer);
      this.controller.abort();
    }
    const requestId = crypto.randomUUID();
    return (async () => {
      // Retry the same operation ID, including toggles such as ready.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          this.apply(await this.request("action", { requestId, message }, true));
          return;
        } catch {
          if (this.readyState !== 1) return;
        }
      }
      this.emit({ type: "error", message: "操作提交失败，正在重新连接" });
      this.close(4000);
    })();
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.timer);
    this.controller.abort();
    document.removeEventListener("visibilitychange", this.resume);
    this.onclose?.({ code });
  }
}

export function connectRoom(code: string, token: string, name: string, role: string): RoomConnection {
  const env = (import.meta as ImportMeta & { env: { VITE_TRANSPORT?: string } }).env;
  if (env.VITE_TRANSPORT === "polling") return new PollingConnection(code, token, name, role);
  const url = new URL(apiUrl(`/api/rooms/${code}`));
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams({ token, name, role }).toString();
  return new WebSocket(url) as unknown as RoomConnection;
}
