import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["src/connection.ts"], bundle: true, write: false,
  format: "esm", platform: "node", define: { "import.meta.env": JSON.stringify({
    VITE_API_ORIGIN: "https://backend.example", VITE_TRANSPORT: "polling", BASE_URL: "./",
  }) } });
const { PollingConnection } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const tick = () => new Promise(resolve => setImmediate(resolve));
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
const packet = (version, phase = "lobby") => ({ version, now: Date.now(), me: "player", heartbeatIn: 30000, state: { phase, players: [{ id: 'player', role: 'player' }] } });

async function fixture(run) {
  const original = { fetch: globalThis.fetch, document: globalThis.document };
  const document = new EventTarget();
  document.visibilityState = "visible";
  globalThis.document = document;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    const request = { kind: new URL(url).pathname.split("/").at(-1), body: JSON.parse(options.body), options };
    requests.push(request);
    return request.kind === "join" ? response(packet(1)) : run(request);
  };
  const connection = new PollingConnection("1234", crypto.randomUUID(), "Player", "player");
  const states = [], closed = [];
  connection.onmessage = e => { const message = JSON.parse(e.data); if (message.type === "state") states.push(message.state); };
  connection.onclose = e => closed.push(e.code);
  await tick();
  return { connection, requests, states, closed, cleanup() {
    connection.close();
    globalThis.fetch = original.fetch;
    if (original.document === undefined) delete globalThis.document;
    else globalThis.document = original.document;
  } };
}

test("delayed poll cannot roll back a newer action and concurrent pings share one poll", async () => {
  let finish;
  const f = await fixture(r => r.kind === "poll" ? new Promise(resolve => { finish = resolve; }) : response(packet(3, "playing")));
  try {
    f.connection.send(JSON.stringify({ type: "ping" }));
    f.connection.send(JSON.stringify({ type: "ping" }));
    await tick();
    assert.equal(f.requests.filter(r => r.kind === "poll").length, 1);
    await f.connection.send(JSON.stringify({ type: "ready" }));
    finish(response(packet(2, "lobby")));
    await tick();
    assert.deepEqual(f.states.map(s => s.phase), ["lobby", "playing"]);
  } finally { f.cleanup(); }
});

test("leave retries a lost response with one request ID and cancels background polling", async () => {
  let attempt = 0;
  const f = await fixture(() => { if (!attempt++) throw new TypeError("Network lost"); return response(packet(2)); });
  try {
    await f.connection.send(JSON.stringify({ type: "leave" }));
    f.connection.send(JSON.stringify({ type: "ping" }));
    await tick();
    const actions = f.requests.filter(r => r.kind === "action");
    assert.equal(actions.length, 2);
    assert.equal(actions[0].body.requestId, actions[1].body.requestId);
    assert.equal(actions[0].body.connectionId, f.requests[0].body.connectionId);
    assert.equal(f.requests.some(r => r.kind === "poll"), false);
  } finally { f.cleanup(); }
});

test("heartbeat hints share ordinary polls and successful actions defer the next heartbeat", async t => {
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const f = await fixture(() => response(packet(2)));
  try {
    f.connection.send(JSON.stringify({ type: "ping" }));
    await tick();
    assert.equal(f.requests.at(-1).body.heartbeat, false);
    clock += 30000;
    f.connection.send(JSON.stringify({ type: "ping" }));
    await tick();
    assert.equal(f.requests.at(-1).body.heartbeat, true);
    clock += 20000;
    await f.connection.send(JSON.stringify({ type: "ready" }));
    clock += 15000;
    f.connection.send(JSON.stringify({ type: "ping" }));
    await tick();
    assert.equal(f.requests.at(-1).body.heartbeat, false);
    assert.equal(f.requests.length, 5, "no separate heartbeat HTTP request");
  } finally { f.cleanup(); }
});

test('audio downloads pause ordinary polls and resume with an immediate state sync', async () => {
  const f = await fixture(() => response(packet(2)));
  try {
    f.connection.setAudioLoading(true);
    f.connection.send(JSON.stringify({ type: 'ping' }));
    await tick();
    assert.equal(f.requests.filter(r => r.kind === 'poll').length, 0);
    await f.connection.send(JSON.stringify({ type: 'guess', card: 1, round: 1 }));
    assert.equal(f.requests.filter(r => r.kind === 'action').length, 1);
    assert.equal(f.states.length, 2, 'actions still update state while audio is loading');
    f.connection.setAudioLoading(false);
    await tick();
    assert.equal(f.requests.filter(r => r.kind === 'poll').length, 1);
  } finally { f.cleanup(); }
});

test('rate-limited polls back off without disconnecting, and actions retry with one operation ID', async () => {
  let actions = 0;
  const f = await fixture(r => r.kind === 'poll' || ++actions < 2
    ? response({ error: 'Resource rate limit' }, 429) : response(packet(2, 'playing')));
  try {
    for (let i = 0; i < 5; i++) {
      f.connection.send(JSON.stringify({ type: 'ping' }));
      await tick();
    }
    assert.equal(f.connection.readyState, 1);
    assert.deepEqual(f.closed, []);
    await f.connection.send(JSON.stringify({ type: 'ready' }));
    const requests = f.requests.filter(r => r.kind === 'action');
    assert.equal(requests.length, 2);
    assert.equal(requests[0].body.requestId, requests[1].body.requestId);
    assert.equal(f.states.at(-1).phase, 'playing');
  } finally { f.cleanup(); }
});

test("expired heartbeat reconnects but displaced tabs and missing rooms stop", async () => {
  for (const [status, code] of [[401, 4000], [409, 4001], [404, 4002], [403, 4003]]) {
    const f = await fixture(() => response({ error: "Unavailable" }, status));
    try {
      f.connection.send(JSON.stringify({ type: "ping" }));
      await tick();
      assert.deepEqual(f.closed, [code]);
      assert.equal(f.connection.readyState, 3);
    } finally { f.cleanup(); }
  }
});
