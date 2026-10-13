import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
const bundle = await build({ entryPoints: ["src/identity.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const { playerToken, readPreference } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
test("blocked browser storage does not prevent generating a player identity", () => {
  assert.match(playerToken(), /^[a-f0-9-]{36}$/);
  assert.equal(readPreference("karuta-name"), null);
});
test("a tab identity migrates to persistent storage for the next page", () => {
  const values = new Map(), token = crypto.randomUUID();
  globalThis.localStorage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  globalThis.sessionStorage = { getItem: () => token, setItem() {} };
  try {
    assert.equal(playerToken(), token);
    delete globalThis.sessionStorage;
    assert.equal(playerToken(), token);
  } finally { delete globalThis.localStorage; delete globalThis.sessionStorage; }
});
