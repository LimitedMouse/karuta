// Uses the production polling and audio clients; local by default.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { setMaxListeners } from 'node:events';
const base = process.argv[2] ?? 'http://127.0.0.1:8788';
const bundle = await build({ stdin: { contents: 'export { PollingConnection } from "./src/connection"; export { downloadAudio } from "./src/audioDownload";', resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node', define: { 'import.meta.env': JSON.stringify({ VITE_API_ORIGIN: base, BASE_URL: './' }) } });
const { PollingConnection, downloadAudio } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
globalThis.document = new EventTarget();
document.visibilityState = 'visible';
setMaxListeners(20, document);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label, timeout = 45000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error(`Timeout: ${label}`);
    await sleep(50);
  }
}
const response = await fetch(`${base}/api/rooms`, { method: 'POST' });
assert.equal(response.status, 200);
const { code } = await response.json();
const clients = Array.from({ length: 16 }, (_, i) => ({ token: crypto.randomUUID(), name: `Smoke ${i}`, role: i < 8 ? 'player' : 'spectator', rounds: new Map(), errors: [] }));
const abort = new AbortController();
const pending = new Set();
const action = (i, message) => clients[i].connection.send(JSON.stringify(message));
try {
  for (const i of [8, ...Array.from({ length: 8 }, (_, i) => i), ...Array.from({ length: 7 }, (_, i) => i + 9)]) {
    const client = clients[i];
    const connection = client.connection = new PollingConnection(code, client.token, client.name, client.role);
    connection.onclose = e => { client.closed = e.code; };
    connection.onmessage = e => {
      const packet = JSON.parse(e.data);
      if (packet.type === 'error') client.errors.push(packet.message);
      if (packet.type !== 'state') return;
      const state = client.state = packet.state;
      if (!state.audio || client.rounds.has(state.round)) return;
      const result = { started: performance.now(), ok: false };
      client.rounds.set(state.round, result);
      connection.setAudioLoading(true);
      const promise = downloadAudio(base + state.audio, abort.signal).then(bytes => {
        assert.ok(bytes.byteLength > 200000);
        result.ok = true;
        result.ms = Math.round(performance.now() - result.started);
      }).catch(error => { result.error = String(error); }).finally(() => {
        pending.delete(promise);
        connection.setAudioLoading(false);
      });
      pending.add(promise);
    };
    await until(() => client.state || client.closed, `join ${i}`);
    assert.equal(client.closed, undefined, `join ${i} failed`);
  }
  await action(8, { type: 'settings', duration: 15, total: 12 });
  for (let i = 0; i < 8; i++) await action(i, { type: 'ready' });
  const host = clients[8];
  assert.equal(host.state.players.filter(p => p.role === 'player').length, 8);
  assert.equal(host.state.players.filter(p => p.role === 'spectator').length, 8);
  assert.equal(host.state.host, host.state.players.find(p => p.name === host.name).id);
  for (let round = 1; round <= 3; round++) {
    await until(() => clients.every(c => c.rounds.has(round) && (c.rounds.get(round).ok || c.rounds.get(round).error)), `audio round ${round}`);
    const results = clients.map(c => c.rounds.get(round));
    assert.ok(results.every(r => r.ok), JSON.stringify(results));
    console.log(JSON.stringify({ round, clients: results.length, maxDownloadMs: Math.max(...results.map(r => r.ms)) }));
    await until(() => clients.slice(0, 8).every(c => c.state.phase === 'playing' && c.state.round === round), `playing ${round}`);
    await Promise.all(clients.slice(0, 8).map((c, i) => action(i, { type: 'skip', round, matchId: c.state.matchId })));
    assert.ok(clients.every(c => !c.closed), JSON.stringify(clients.map(c => ({ closed: c.closed, errors: c.errors }))));
  }
  await action(8, { type: 'reset' });
  const target = host.state.players.find(p => p.name === clients[15].name);
  await action(8, { type: 'kick', playerId: target.id });
  await until(() => clients[15].closed, 'kicked spectator');
  assert.equal(clients[15].closed, 4003);
  const rejoin = await fetch(`${base}/api/rooms/${code}/join`, { method: 'POST', body: JSON.stringify({ token: clients[15].token, name: 'Return', role: 'spectator', connectionId: crypto.randomUUID() }) });
  assert.equal(rejoin.status, 403);
  console.log('PASS: production clients, 8 players + 8 spectators, 3 rounds / 48 audio downloads, spectating host and kick');
} finally {
  abort.abort();
  for (const client of clients) {
    if (!client.connection) continue;
    try { await client.connection.send(JSON.stringify({ type: 'leave' })); } catch { /* Best-effort cleanup. */ }
    client.connection.close();
  }
  await Promise.allSettled(pending);
}
