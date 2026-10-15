import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ stdin: { contents: `
  export * from "./cloudbase/service.ts";
  export * from "./cloudbase/memory-store.ts";
  export * from "./cloudbase/http.ts";
`, resolveDir: process.cwd() }, bundle: true, write: false, format: "esm", platform: "node" });
const { createRoom, operate, memoryStore, handle, roundAudio } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

async function fixture() {
  const store = memoryStore();
  const { code } = await createRoom(store);
  const tokens = [crypto.randomUUID(), crypto.randomUUID()];
  const players = [];
  for (const [i, token] of tokens.entries()) {
    players.push(await operate(store, code, "join", { token, name: `Player ${i}`, role: "player" }));
  }
  const action = (i, message, requestId = crypto.randomUUID()) => operate(store, code, "action", {
    token: tokens[i], requestId, message,
  });
  const change = fn => store.transaction(code, async doc => { fn(doc); return { doc }; });
  const start = async () => {
    await action(0, { type: "ready" });
    await action(1, { type: "ready" });
    await change(doc => { doc.game.state.startsAt = Date.now() - 10; doc.game.state.deadline = Date.now() - 10; });
    await operate(store, code, "poll", { token: tokens[0] });
  };
  return { store, code, tokens, players, action, change, start };
}

test('kicked sessions cannot poll, act or rejoin after restoring the room', async () => {
  const f = await fixture();
  await f.action(0, { type: 'role', role: 'spectator' });
  await f.action(0, { type: 'kick', playerId: f.players[1].me });
  for (const kind of ['poll', 'action', 'join']) {
    await assert.rejects(operate(f.store, f.code, kind, { token: f.tokens[1], name: 'Again',
      requestId: crypto.randomUUID(), message: { type: 'ready' } }), e => e.status === 403);
  }
  const doc = await f.store.get(f.code);
  assert.equal(doc.game.state.host, f.players[0].me);
  assert.equal(doc.game.state.players.length, 1);
});

test('16 simultaneous audio requests share an in-flight room read, without stale authorization', async () => {
  const f = await fixture();
  await f.start();
  const doc = await f.store.get(f.code);
  let reads = 0;
  const store = { ...f.store, async get(code) { reads++; await new Promise(resolve => setTimeout(resolve, 5)); return f.store.get(code); } };
  const loader = async () => new Uint8Array([1, 2, 3]);
  const clips = await Promise.all(Array.from({ length: 16 }, () => roundAudio(store, f.code, doc.game.state.audio, '', loader)));
  assert.equal(reads, 1);
  assert.ok(clips.every(bytes => bytes.length === 3));
  await f.action(0, { type: 'reset' });
  await assert.rejects(roundAudio(store, f.code, doc.game.state.audio, '', loader), e => e.status === 404);
  assert.equal(reads, 2);
});

test("four-digit codes preserve leading zeroes and collisions never overwrite an existing room", async t => {
  const values = [0, 0, 0x80000000];
  t.mock.method(crypto, "getRandomValues", array => { array[0] = values.shift(); return array; });
  const store = memoryStore();
  assert.equal((await createRoom(store)).code, "0000");
  const before = await store.get("0000");
  assert.equal((await createRoom(store)).code, "5000");
  assert.deepEqual(await store.get("0000"), before);
  const options = { origins: "", audioBase: "" };
  const joined = await handle(new Request("https://backend.example/api/rooms/0000/join", {
    method: "POST", body: JSON.stringify({ token: crypto.randomUUID(), name: "Player" }),
  }), store, options);
  assert.equal(joined.status, 200);
  for (const code of ["ABCDEF12", "123", "12345", "12ab"]) {
    const response = await handle(new Request(`https://backend.example/api/rooms/${code}/join`, { method: "POST" }), store, options);
    assert.equal(response.status, 404);
  }
});

test("guest re-entry and concurrent joins retain exactly one seat; old duplicate IDs are repaired", async () => {
  const f = await fixture();
  for (let i = 0; i < 4; i++) {
    await f.action(1, { type: "leave" });
    const afterLeave = await f.store.get(f.code);
    assert.equal(afterLeave.game.state.players.length, 1);
    assert.equal(afterLeave.sessions[f.players[1].me], undefined);
    await Promise.all(Array.from({ length: 3 }, () => operate(f.store, f.code, "join", {
      token: f.tokens[1], name: "Player 1", role: "player",
    })));
    assert.equal((await f.store.get(f.code)).game.state.players.length, 2);
  }
  await f.change(doc => {
    doc.game.state.players.push({ ...doc.game.state.players[1] });
  });
  const repaired = await operate(f.store, f.code, "join", { token: f.tokens[1], name: "Player 1" });
  assert.equal(repaired.state.players.length, 2);
  assert.equal((await f.store.get(f.code)).game.state.players.length, 2);
});

test("duplicate concurrent ready requests toggle only once; unchanged polls omit state and writes", async () => {
  const f = await fixture();
  const id = crypto.randomUUID();
  await Promise.all([f.action(0, { type: "ready" }, id), f.action(0, { type: "ready" }, id)]);
  const before = await f.store.get(f.code);
  assert.equal(before.game.state.players[0].ready, true);
  const packet = await operate(f.store, f.code, "poll", { token: f.tokens[0], version: before.version });
  assert.equal(packet.state, undefined);
  assert.deepEqual(await f.store.get(f.code), before);
  const readOnly = { get: code => f.store.get(code), transaction() { throw new Error("ordinary poll should not open a transaction"); } };
  await operate(readOnly, f.code, "poll", { token: f.tokens[0], version: before.version });
});

test("spectator capacity also applies to role changes, while reconnecting keeps its existing seat", async () => {
  const f = await fixture();
  const tokens = Array.from({ length: 16 }, () => crypto.randomUUID());
  for (const token of tokens) await operate(f.store, f.code, "join", { token, name: "Spectator", role: "spectator" });
  await assert.rejects(operate(f.store, f.code, "join", { token: crypto.randomUUID(), name: "Overflow", role: "spectator" }),
    e => e.status === 409 && e.message === "观战席位已满");
  const blocked = await f.action(0, { type: "role", role: "spectator" });
  assert.equal(blocked.error, "观战席位已满");
  assert.equal(blocked.state.players[0].role, "player");
  const rejoined = await operate(f.store, f.code, "join", { token: tokens[0], name: "Spectator", role: "spectator" });
  assert.equal(rejoined.state.players.length, 18);
});

test("30-second heartbeat uses one transaction without a preliminary read; hints cannot force early writes", async t => {
  const f = await fixture();
  const initial = await f.store.get(f.code);
  const baseline = initial.sessions[f.players[0].me];
  t.mock.method(Date, "now", () => baseline + 20000);
  let reads = 0, transactions = 0, writes = 0;
  const counted = {
    async get(code) { reads++; return f.store.get(code); },
    transaction(code, fn) { transactions++; return f.store.transaction(code, async doc => {
      const operation = await fn(doc);
      if (operation.doc) writes++;
      return operation;
    }); },
  };
  const poll = heartbeat => operate(counted, f.code, "poll", { token: f.tokens[0], version: initial.version, heartbeat });
  const ordinary = await poll(false);
  assert.equal(ordinary.heartbeatIn, 10000);
  assert.deepEqual([reads, transactions, writes], [1, 0, 0]);
  await poll(true);
  assert.deepEqual([reads, transactions, writes], [1, 1, 0]);
  t.mock.method(Date, "now", () => baseline + 30000);
  const heartbeat = await poll(true);
  assert.equal(heartbeat.heartbeatIn, 30000);
  assert.equal(heartbeat.state, undefined);
  assert.deepEqual([reads, transactions, writes], [1, 2, 1]);
  // Older frontends still work without a hint and use the read/transaction fallback.
  t.mock.method(Date, "now", () => baseline + 60000);
  await poll(undefined);
  assert.deepEqual([reads, transactions, writes], [2, 3, 2]);
  t.mock.method(Date, "now", () => baseline + 150001);
  await assert.rejects(poll(true), e => e.status === 401);
});

test("a lost leave response can be retried without resurrecting the seat", async () => {
  const f = await fixture();
  const id = crypto.randomUUID();
  await f.action(1, { type: "leave" }, id);
  const retry = await f.action(1, { type: "leave" }, id);
  assert.equal(retry.state.players.length, 1);
  assert.deepEqual(Object.keys((await f.store.get(f.code)).sessions), [f.players[0].me]);
});

test("new connection takes ownership and old page cannot poll or remove the new seat", async () => {
  const f = await fixture();
  const first = crypto.randomUUID(), second = crypto.randomUUID();
  const join = connectionId => operate(f.store, f.code, "join", { token: f.tokens[1], connectionId, name: "Player 1" });
  await join(first);
  await join(second);
  await assert.rejects(operate(f.store, f.code, "poll", { token: f.tokens[1], connectionId: first }), e => e.status === 409);
  await assert.rejects(operate(f.store, f.code, "action", { token: f.tokens[1], connectionId: first,
    requestId: crypto.randomUUID(), message: { type: "leave" } }), e => e.status === 409);
  const packet = await operate(f.store, f.code, "poll", { token: f.tokens[1], connectionId: second });
  assert.equal(packet.state.players.length, 2);
});

test("heartbeat-expired player rejoining in one request can act", async () => {
  const f = await fixture();
  await f.change(doc => { doc.sessions[f.players[1].me] = Date.now() - 90001; });
  const joined = await operate(f.store, f.code, "join", { token: f.tokens[1], name: "Player 1" });
  assert.equal(joined.state.players.find(p => p.id === joined.me).online, true);
  const ready = await f.action(1, { type: "ready" });
  assert.equal(ready.state.players.find(p => p.id === joined.me).ready, true);
});

test("delayed guesses from a reset match cannot score in a new match with the same round", async () => {
  const f = await fixture();
  await f.start();
  const old = (await f.store.get(f.code)).game.state.matchId;
  await f.action(0, { type: "reset" });
  await f.start();
  // The shuffled queue can start with a decoy. Use an on-board song to test scoring.
  await f.change(doc => { doc.game.target = doc.game.state.board[0]; });
  const doc = await f.store.get(f.code);
  assert.notEqual(doc.game.state.matchId, old);
  const ignored = await f.action(0, { type: "guess", card: doc.game.target, round: 1, matchId: old });
  assert.equal(ignored.state.players[0].score, 0);
  const valid = await f.action(0, { type: "guess", card: doc.game.target, round: 1, matchId: doc.game.state.matchId });
  assert.equal(valid.state.players[0].score, 1);
});

test("simultaneous correct guesses score exactly once and hide server target/queue", async () => {
  const f = await fixture();
  await f.start();
  await f.change(doc => { doc.game.target = doc.game.state.board[0]; });
  const doc = await f.store.get(f.code);
  assert.equal(doc.game.state.phase, "playing");
  const packets = await Promise.all([0, 1].map(i => f.action(i, {
    type: "guess", card: doc.game.target, round: doc.game.state.round,
  })));
  const result = await f.store.get(f.code);
  assert.equal(result.game.state.phase, "reveal");
  assert.equal(result.game.state.players.reduce((sum, p) => sum + p.score, 0), 1);
  assert.ok(result.game.state.winner);
  for (const packet of packets) {
    assert.equal(packet.target, undefined);
    assert.equal(packet.queue, undefined);
    assert.equal(packet.sessions, undefined);
  }
});

test("expired rounds reject late guesses; polling advances reveal without background timers", async () => {
  const f = await fixture();
  await f.start();
  const doc = await f.store.get(f.code);
  await f.change(saved => { saved.game.state.deadline = Date.now() - 1; });
  const packet = await f.action(0, { type: "guess", card: doc.game.target, round: doc.game.state.round });
  assert.equal(packet.state.phase, "reveal");
  assert.equal(packet.state.players[0].score, 0);
  await f.change(saved => { saved.game.state.deadline = Date.now() - 1; });
  const next = await operate(f.store, f.code, "poll", { token: f.tokens[0] });
  assert.equal(next.state.phase, "countdown");
  assert.equal(next.state.round, doc.game.state.round + 1);
});

test("heartbeat expiry disconnects players; reconnect retains identity and score", async () => {
  const f = await fixture();
  await f.change(doc => { doc.sessions[f.players[0].me] = Date.now() - 90001; });
  const packet = await operate(f.store, f.code, "poll", { token: f.tokens[1] });
  assert.equal(packet.state.players.find(p => p.id === f.players[0].me).online, false);
  await assert.rejects(operate(f.store, f.code, "poll", { token: f.tokens[0] }), error => error.status === 401);
  const rejoined = await operate(f.store, f.code, "join", { token: f.tokens[0], name: "Player 0" });
  assert.equal(rejoined.me, f.players[0].me);
  assert.equal(rejoined.state.players.length, 2);
  assert.equal(rejoined.state.players[0].online, true);
});

test("team wrong answers lock teammates, and retries do not subtract twice", async () => {
  const f = await fixture();
  await f.action(0, { type: "settings", mode: "teams" });
  const teams = (await f.store.get(f.code)).game.state.teams;
  await f.action(0, { type: "team-join", teamId: teams[0].id });
  await f.action(1, { type: "team-join", teamId: teams[1].id });
  await f.start();
  const doc = await f.store.get(f.code);
  const card = doc.game.state.board.find(id => id !== doc.game.target);
  const id = crypto.randomUUID();
  await Promise.all([f.action(0, { type: "guess", card, round: doc.game.state.round }, id),
    f.action(0, { type: "guess", card, round: doc.game.state.round }, id)]);
  const result = await f.store.get(f.code);
  assert.equal(result.game.state.players[0].score, -1);
  assert.equal(result.game.state.teams[0].score, -1);
  assert.equal(result.game.state.teams[0].locked, true);
});

test("HTTP endpoint rejects foreign origins and unknown players, and audio URLs expire", async () => {
  const f = await fixture();
  const options = { origins: "https://www.bilibilitoy.com", audioBase: "" };
  const allowed = await handle(new Request(`https://backend.example/api/rooms/${f.code}/poll`, {
    method: "POST", headers: { Origin: "https://www.bilibilitoy.com" }, body: JSON.stringify({ token: f.tokens[0] }),
  }), f.store, options);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://www.bilibilitoy.com");
  const rejected = await handle(new Request("https://backend.example/api/rooms", {
    method: "POST", headers: { Origin: "https://bad.example" },
  }), f.store, options);
  assert.equal(rejected.status, 403);
  await assert.rejects(operate(f.store, f.code, "poll", { token: crypto.randomUUID() }), error => error.status === 401);
  await assert.rejects(roundAudio(f.store, f.code, "/not-the-active-audio", ""), error => error.status === 404);
});

test("bundled audio is selected by the room and expired paths never reach the loader", async () => {
  const f = await fixture();
  await f.start();
  const doc = await f.store.get(f.code);
  let loads = 0;
  const loader = async audio => {
    loads++;
    assert.match(audio, /^\/audio\/\d+-[a-f0-9]{12}\.mp3$/);
    return new Uint8Array([1, 2, 3]);
  };
  assert.deepEqual(await roundAudio(f.store, f.code, doc.game.state.audio, "", loader), new Uint8Array([1, 2, 3]));
  await assert.rejects(roundAudio(f.store, f.code, "/api/rooms/invalid/audio/invalid", "", loader), error => error.status === 404);
  await f.change(saved => { saved.game.state.startsAt = Date.now() - 61000; });
  await assert.rejects(roundAudio(f.store, f.code, doc.game.state.audio, "", loader), error => error.status === 404);
  assert.equal(loads, 1);
});
