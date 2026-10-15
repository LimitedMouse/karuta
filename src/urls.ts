const env = (import.meta as ImportMeta & {
  env: { BASE_URL: string; VITE_API_ORIGIN?: string };
}).env;

export function apiUrl(path: string): string {
  return new URL(path, env.VITE_API_ORIGIN || location.origin).href;
}

export function assetUrl(path: string): string {
  return `${env.BASE_URL}${path.replace(/^\//, "")}`;
}

export function roundAudioUrl(path: string): string {
  return path.startsWith("/audio/") ? assetUrl(path) : apiUrl(path);
}

export function roomUrl(code?: string): string {
  const url = new URL(location.href);
  url.searchParams.delete("room");
  if (code) url.searchParams.set("room", code);
  return url.href;
}
