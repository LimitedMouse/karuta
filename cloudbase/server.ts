import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cloudStore } from "./store";
import { handle } from "./http";

const store = cloudStore();
createServer(async (req, res) => {
  try {
    const parts: Buffer[] = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 4096) { res.writeHead(413).end(); return; }
      parts.push(Buffer.from(chunk));
    }
    const request = new Request(new URL(req.url ?? "/", "https://cloudbase.local"), {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(parts),
    });
    const response = await handle(request, store, {
      origins: process.env.ALLOWED_ORIGINS ?? "https://www.bilibili.com,https://www.bilibilitoy.com",
      audioBase: process.env.AUDIO_BASE_URL ?? "",
      // The loader receives only the song path selected by the validated room state.
      audioLoader: audio => readFile(join(__dirname, audio.replace(/^\//, ""))),
    });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(503, { "Content-Type": "application/json" });
    res.end('{"error":"服务暂时繁忙，请重试"}');
  }
}).listen(9000, "0.0.0.0", () => console.log("Karuta HTTP function listening on port 9000"));
