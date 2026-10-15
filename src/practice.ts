import { RoomCore, type RoomContext, type RoomSocket } from "../worker/room";
import songs from "./songs.json";
import type { RoomConnection } from "./connection";

// The online engine runs in memory. Only audio and covers are loaded over localhost.
export class PracticeConnection implements RoomConnection {
  readonly transport = "local";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private queue = Promise.resolve();
  private socket?: RoomSocket;
  private room: RoomCore;

  constructor(token: string, name: string) {
    let ready = Promise.resolve<unknown>(undefined);
    const ctx: RoomContext = {
      blockConcurrencyWhile: fn => { ready = fn(); },
      getWebSockets: id => this.socket && (!id || this.socket.deserializeAttachment().token === id) ? [this.socket] : [],
      storage: {
        get: async () => undefined,
        put: async () => {},
        setAlarm: async time => {
          clearTimeout(this.timer);
          if (this.readyState !== 3) this.timer = setTimeout(() => this.enqueue(async () => {
            // Catch up after a sleeping/background tab, using the same deadlines.
            while (this.room.state.deadline && this.room.state.deadline <= Date.now()) await this.room.alarm();
          }), Math.max(1, time - Date.now()));
        },
        deleteAlarm: async () => { clearTimeout(this.timer); },
      },
    };
    this.room = new RoomCore(ctx, { ASSETS: {} as Fetcher, minPlayers: 1 });
    queueMicrotask(() => this.enqueue(async () => {
      await ready;
      if (this.readyState === 3) return;
      await this.room.init("0000");
      const url = new URL("http://localhost/");
      url.search = new URLSearchParams({ token, name, role: "player" }).toString();
      const player = await this.room.joinPlayer(url);
      this.socket = {
        readyState: 1,
        deserializeAttachment: () => ({ token: player.id, lastSeen: Date.now() }),
        serializeAttachment: () => {},
        send: raw => {
          const data = JSON.parse(raw);
          if (data.type === "state" && data.state.audio) {
            data.state.audio = songs.find(song => song.id === this.room.target)?.audio ?? null;
          }
          if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(data) });
        },
        close: code => this.close(code),
      };
      this.readyState = 1;
      this.onopen?.();
      await this.room.save();
    }));
  }
  private enqueue(fn: () => Promise<void>) {
    this.queue = this.queue.then(async () => {
      if (this.readyState !== 3) await fn();
    }).catch(() => { this.onerror?.(); this.close(4002); });
  }
  send(data: string) {
    this.enqueue(async () => {
      if (this.readyState !== 1 || !this.socket) return;
      const message = JSON.parse(data);
      if (message.type === "role" || message.type.startsWith("team-") || message.mode === "teams") return;
      while (this.room.state.deadline && this.room.state.deadline <= Date.now()) await this.room.alarm();
      await this.room.webSocketMessage(this.socket, data);
    });
    return this.queue;
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.timer);
    this.onclose?.({ code });
  }
}
