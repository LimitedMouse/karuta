// Storage may be blocked in an embedded browser. The page still keeps its
// in-memory identity; otherwise migrate the existing tab identity to local storage.
export function readPreference(key: string, session = false): string | null {
  try { return (session ? sessionStorage : localStorage).getItem(key); }
  catch { return null; }
}
export function writePreference(key: string, value: string, session = false) {
  try { (session ? sessionStorage : localStorage).setItem(key, value); }
  catch { /* Current page state remains available. */ }
}
export function playerToken(): string {
  const saved = readPreference("karuta-token") || readPreference("karuta-token", true);
  const token = saved && /^[a-f0-9-]{36}$/.test(saved) ? saved : crypto.randomUUID();
  writePreference("karuta-token", token);
  writePreference("karuta-token", token, true);
  return token;
}
