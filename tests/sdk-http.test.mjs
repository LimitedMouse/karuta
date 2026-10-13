import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import cloudbase from "@cloudbase/node-sdk";

test("CloudBase SDK HTTP client remains compatible with the patched axios 0.x version", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/slow") return;
    response.writeHead(request.url === "/missing" ? 404 : 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ appId: "1320766771" }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const client = cloudbase.init({ env: "compatibility-test" }).requestClient.get;
    const url = `http://127.0.0.1:${server.address().port}`;
    // The metadata helper calls axios.get(url, { timeout }) and consumes status/data.
    const result = await client.get(url, { timeout: 1000, proxy: false });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { appId: "1320766771" });
    await assert.rejects(client.get(`${url}/missing`, { proxy: false }), e => e.response.status === 404);
    await assert.rejects(client.get(`${url}/slow`, { timeout: 30, proxy: false }), e => e.code === "ECONNABORTED");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
