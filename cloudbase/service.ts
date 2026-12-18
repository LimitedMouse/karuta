import { RoomCore, type RoomContext } from "../worker/room";
import songs from "../src/songs.json";
import type { RoomState, RoomPacket } from "../src/shared";
import { randomRoomCode, POLLING_HEARTBEAT_MS } from "../src/shared";

export type Snapshot = { state: RoomState; target: number; queue: number[]; kicked?: string[] };
export interface RoomDocument {
  game: Snapshot;
  sessions: Record<string, number>;
  connections?: Record<string, string>;
  requests: string[];
  version: number;
  updatedAt: number;
  expiresAt: number;
}
export interface RoomStore {
  cleanupExpired?(): Promise<void>;
  transaction<T>(code: string, fn: (doc: RoomDocument | undefined) => Promise<{ doc?: RoomDocument; result: T }>): Promise<T>;
  get(code: string): Promise<RoomDocument | undefined>;
}
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function connection(id: string, sessions: Record<string, number>, messages: string[]) {
  return {
    id, readyState: 1,
    deserializeAttachment: () => ({ token: id, lastSeen: sessions[id] }),
    serializeAttachment: (value: { lastSeen: number }) => { sessions[id] = value.lastSeen; },
    send: (message: string) => { messages.push(message); },
    close() { this.readyState = 3; delete sessions[id]; },
  };
}
async function restore(doc?: RoomDocument) {
  let ready: Promise<unknown> = Promise.resolve();
  let snapshot = doc?.game;
  const sessions = { ...doc?.sessions };
  const messages: string[] = [];
  const sockets = Object.keys(sessions).map(id => connection(id, sessions, messages));
  const ctx: RoomContext = {
    blockConcurrencyWhile(fn: () => Promise<unknown>) { ready = fn(); },
    getWebSockets(id?: string) { return sockets.filter(ws => !id || ws.id === id); },
    storage: {
      async get<T>() { return snapshot as T | undefined; },
      async put(_key: string, value: unknown) { snapshot = value as Snapshot; },
      async setAlarm() {}, async deleteAlarm() {},
    },
  };
  const room = new RoomCore(ctx, { ASSETS: {} as Fetcher });
  await ready;
  // Cloud functions have no room timer. Every request advances overdue phases
  // using server deadlines before accepting a guess.
  await room.expire();
  for (let step = 0; step < 4 && room.state.deadline && room.state.deadline <= Date.now(); step++) {
    await room.alarm();
  }
  return { room, sessions, sockets, messages };
}
function clean<T>(value: T): T {
  // CloudBase documents cannot contain undefined (e.g. an unassigned teamId).
  return JSON.parse(JSON.stringify(value));
}
export async function createRoom(store: RoomStore) {
  await store.cleanupExpired?.();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomRoomCode();
    const result = await store.transaction(code, async existing => {
      if (existing && existing.expiresAt > Date.now()) return { result: false };
      const { room } = await restore();
      await room.init(code);
      const now = Date.now();
      return { result: true, doc: clean({
        game: { state: room.state, target: room.target, queue: room.queue },
        sessions: {}, requests: [], version: 1, updatedAt: now, expiresAt: now + 86400000,
      }) };
    });
    if (result) return { code };
  }
  throw new ApiError(503, "请稍后重试创建房间");
}
export async function operate(store: RoomStore, code: string, kind: string, body: Record<string, unknown>) {
  if (typeof body.token !== "string" || !/^[a-f0-9-]{36}$/.test(body.token)) throw new ApiError(400, "Invalid token");
  if (body.connectionId !== undefined && (typeof body.connectionId !== "string" ||
      !/^[a-f0-9-]{36}$/.test(body.connectionId))) throw new ApiError(400, "Invalid connection ID");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.token));
  const id = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  if (kind === "poll" && body.heartbeat !== true) {
    // Most polls need one read, not a start/read/commit transaction. Re-enter
    // the transaction only for heartbeat writes or server-time transitions.
    const doc = await store.get(code);
    const now = Date.now();
    const state = doc?.game.state;
    if (doc?.game.kicked?.includes(id)) throw new ApiError(403, "你已被房主移出房间");
    if (doc?.connections?.[id] && doc.connections[id] !== body.connectionId) throw new ApiError(409, "已在其他页面连接");
    if (doc && doc.expiresAt > now && state?.players.some(p => p.id === id && p.online) &&
        doc.sessions[id] && now - doc.sessions[id] < POLLING_HEARTBEAT_MS &&
        (!state.deadline || state.deadline > now) &&
        Object.values(doc.sessions).every(time => now - time < 90000) &&
        state.players.every(p => !p.leaveAt || p.leaveAt > now)) {
      return { version: doc.version, now, me: id, heartbeatIn: doc.sessions[id] + POLLING_HEARTBEAT_MS - now,
        state: body.version !== doc.version ? state : undefined, error: undefined };
    }
  }
  return store.transaction<RoomPacket>(code, async doc => {
    if (!doc || doc.expiresAt <= Date.now()) throw new ApiError(404, "房间不存在或已过期");
    if (doc.game.kicked?.includes(id)) throw new ApiError(403, "你已被房主移出房间");
    if (kind !== "join" && doc.connections?.[id] && doc.connections[id] !== body.connectionId)
      throw new ApiError(409, "已在其他页面连接");
    const key = `${id}:${body.requestId}`;
    const duplicate = kind === "action" && doc.requests.includes(key);
    // Leaving is idempotent even after its first response is lost and the seat is removed.
    if (duplicate && !doc.game.state.players.some(p => p.id === id))
      return { result: { version: doc.version, now: Date.now(), me: id, state: doc.game.state } };
    const { room, sessions, sockets, messages } = await restore(doc);
    const before = JSON.stringify(doc.game.state);
    if (kind === "join") {
      const url = new URL("https://room.local");
      url.search = new URLSearchParams({ token: body.token as string,
        name: typeof body.name === "string" ? body.name : "",
        role: body.role === "spectator" ? "spectator" : "player" }).toString();
      try { await room.joinPlayer(url); }
      catch (error) { throw new ApiError(409, (error as Error).message); }
      sessions[id] = Date.now();
      if (!sockets.some(ws => ws.id === id && ws.readyState === 1)) sockets.push(connection(id, sessions, messages));
      if (typeof body.connectionId === "string") {
        doc.connections ??= {};
        doc.connections[id] = body.connectionId;
      } else if (doc.connections) delete doc.connections[id];
    } else {
      const player = room.state.players.find(p => p.id === id);
      const socket = sockets.find(ws => ws.id === id);
      if (!player?.online || !socket || socket.readyState !== 1) throw new ApiError(401, "请重新加入房间");
      if (kind === "action") {
        if (typeof body.requestId !== "string" || !/^[a-f0-9-]{36}$/.test(body.requestId)) throw new ApiError(400, "Invalid request ID");
        const key = `${id}:${body.requestId}`;
        if (!duplicate) {
          const message = JSON.stringify(body.message);
          if (!body.message || typeof body.message !== "object" || Array.isArray(body.message) ||
              typeof (body.message as { type?: unknown }).type !== "string" || message.length > 1024)
            throw new ApiError(400, "Invalid message");
          await room.webSocketMessage(socket, message);
          doc.requests = [...doc.requests, key].slice(-256);
        }
      } else if (kind !== "poll") throw new ApiError(404, "Not found");
      // The client hint only skips the preliminary read; server time decides whether to write.
      if (sessions[id] && Date.now() - sessions[id] >= POLLING_HEARTBEAT_MS) sessions[id] = Date.now();
    }
    await room.save();
    // Closed and expired players must not leave stale ownership/heartbeats behind.
    for (const playerId of Object.keys(sessions)) {
      if (!room.state.players.some(p => p.id === playerId && p.online)) delete sessions[playerId];
    }
    for (const playerId of Object.keys(doc.connections ?? {})) {
      if (!room.state.players.some(p => p.id === playerId)) delete doc.connections![playerId];
    }
    const game = clean({ state: room.state, target: room.target, queue: room.queue, kicked: room.kicked });
    const changed = before !== JSON.stringify(game.state);
    const version = doc.version + (changed ? 1 : 0);
    const error = messages.map(value => JSON.parse(value)).find(value => value.type === "error");
    const next: RoomDocument = clean({ ...doc, game, sessions, version,
      updatedAt: Date.now(), expiresAt: Date.now() + 86400000 });
    const needsWrite = changed || JSON.stringify(doc.sessions) !== JSON.stringify(sessions) ||
      kind === "action" || kind === "join";
    const now = Date.now();
    return { doc: needsWrite ? next : undefined, result: {
      version, now, me: id,
      heartbeatIn: sessions[id] ? Math.max(0, sessions[id] + POLLING_HEARTBEAT_MS - now) : undefined,
      state: kind !== "poll" || body.version !== version ? game.state : undefined,
      error: error?.message,
    } };
  });
}
export type AudioLoader = (audio: string) => Promise<Uint8Array>;
const audioReads = new WeakMap<RoomStore, Map<string, Promise<RoomDocument | undefined>>>();
async function audioRoom(store: RoomStore, code: string) {
  let reads = audioReads.get(store);
  if (!reads) { reads = new Map(); audioReads.set(store, reads); }
  let pending = reads.get(code);
  if (!pending) { pending = store.get(code); reads.set(code, pending); }
  try { return await pending; }
  finally { if (reads.get(code) === pending) reads.delete(code); }
}
export async function roundAudio(store: RoomStore, code: string, path: string, audioBase: string, loader?: AudioLoader) {
  const doc = await audioRoom(store, code);
  const now = Date.now();
  const state = doc?.game.state;
  if (!doc || doc.expiresAt <= now || !state || state.audio !== path ||
      !["starting", "countdown", "playing"].includes(state.phase) ||
      now >= state.startsAt + state.duration * 1000) throw new ApiError(404, "Audio expired");
  const song = songs.find(value => value.id === doc.game.target);
  if (!song?.audio || (!audioBase && !loader)) throw new ApiError(503, "Audio source not configured");
  if (loader) return loader(song.audio);
  const url = new URL(song.audio.replace(/^\//, ""), `${audioBase.replace(/\/$/, "")}/`);
  const response = await fetch(url, { signal: AbortSignal.timeout(1800) });
  if (!response.ok) throw new ApiError(502, "Audio download failed");
  return new Uint8Array(await response.arrayBuffer());
}
