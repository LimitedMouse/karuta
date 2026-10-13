import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { memoryStore } from "./memory-store";
import { handle } from "./http";

const store = memoryStore();
const root = resolve("dist");
const mime: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript",
  ".css": "text/css", ".webp": "image/webp", ".mp3": "audio/mpeg" };
createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://127.0.0.1:8788");
    if (url.pathname.startsWith("/api/")) {
      const parts: Buffer[] = [];
      for await (const chunk of req) {
        parts.push(Buffer.from(chunk));
        if (parts.reduce((n, b) => n + b.length, 0) > 4096) { res.writeHead(413).end(); return; }
      }
      const request = new Request(url, { method: req.method,
        headers: req.headers as Record<string, string>,
        body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(parts) });
      const response = await handle(request, store, { origins: "http://127.0.0.1:8788",
        audioBase: "http://127.0.0.1:8788" });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } else {
      const file = resolve(root, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
      if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" });
      res.end(await readFile(file));
    }
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
}).listen(8788, "127.0.0.1", () => console.log("Polling demo: http://127.0.0.1:8788 (in-memory rooms, local only)"));
