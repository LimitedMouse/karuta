import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["cloudbase/store.ts"], bundle: true, write: false,
  format: "esm", platform: "node", plugins: [{ name: "cloudbase-sdk-adapter", setup(build) {
    build.onResolve({ filter: /^@cloudbase\/node-sdk$/ }, () => ({ path: "sdk", namespace: "mock" }));
    build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents:
      "export default { SYMBOL_CURRENT_ENV: 'current', init: () => ({ database: () => globalThis.__karutaTestDb }) };" }));
  } }] });
const { cloudStore } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

test("room cleanup filters by expiry and skips repeated sweeps", async () => {
  const start = Date.now();
  const filters = [];
  globalThis.__karutaTestDb = {
    command: { lte: value => ({ lte: value }) },
    collection(name) {
      assert.equal(name, "karuta_rooms");
      return { where: filter => ({ async remove() { filters.push(filter); } }) };
    },
  };
  try {
    const store = cloudStore();
    await store.cleanupExpired();
    await store.cleanupExpired();
    assert.equal(filters.length, 1);
    const cutoff = filters[0].expiresAt.lte;
    assert.ok(cutoff >= start && cutoff <= Date.now());
  } finally { delete globalThis.__karutaTestDb; }
});

test("CloudBase adapter strips reserved _id and writes only inside runTransaction", async () => {
  const raw = { _id: "1234", version: 1, expiresAt: Date.now() + 86400000 };
  let written;
  let retries;
  const ref = {
    async get() { return { data: raw }; },
    async set(value) { assert.equal(Object.hasOwn(value, "_id"), false); written = value; },
  };
  globalThis.__karutaTestDb = {
    async runTransaction(callback, times) { retries = times; return callback({
      collection(name) { assert.equal(name, "karuta_rooms"); return {
        doc(id) { assert.equal(id, "1234"); return ref; },
      }; },
    }); },
    collection() { return { doc() { return { async get() { return { data: [raw] }; } }; } }; },
  };
  try {
    const store = cloudStore();
    const value = await store.transaction("1234", async doc => ({ doc: { ...doc, version: 2 }, result: "saved" }));
    assert.equal(value, "saved");
    assert.deepEqual(written, { version: 2, expiresAt: raw.expiresAt, expireDate: new Date(raw.expiresAt) });
    assert.ok(written.expireDate instanceof Date, "TTL must receive a BSON date, not a JSON string");
    assert.equal(retries, 5);
    written = undefined;
    await store.transaction("1234", async () => ({ result: "read-only" }));
    assert.equal(written, undefined);
    assert.deepEqual(await store.get("1234"), raw);
  } finally { delete globalThis.__karutaTestDb; }
});
