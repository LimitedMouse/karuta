import { handle } from "./http";
import { cloudStore } from "./store";
import { audioLoader } from "./audio";

interface HttpEvent {
  httpMethod: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
  queryStringParameters?: Record<string, string>;
}
let store: ReturnType<typeof cloudStore>;
const loadAudio = audioLoader(__dirname);
export async function main(event: HttpEvent) {
  if (!event.httpMethod || !event.path) return { statusCode: 400, body: "Use HTTP access service" };
  store ??= cloudStore();
  const url = new URL(event.path, "https://cloudbase.local");
  url.search = new URLSearchParams(event.queryStringParameters ?? {}).toString();
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString("utf8") : event.body;
  const request = new Request(url, { method: event.httpMethod, headers: event.headers,
    body: ["GET", "HEAD"].includes(event.httpMethod) ? undefined : body });
  const response = await handle(request, store, {
    origins: process.env.ALLOWED_ORIGINS ?? "https://www.bilibili.com,https://www.bilibilitoy.com",
    audioBase: process.env.AUDIO_BASE_URL ?? "",
    audioLoader: loadAudio,
  });
  const binary = response.headers.get("Content-Type") === "audio/mpeg";
  return { statusCode: response.status, headers: Object.fromEntries(response.headers),
    isBase64Encoded: binary,
    body: binary ? Buffer.from(await response.arrayBuffer()).toString("base64") : await response.text() };
}
