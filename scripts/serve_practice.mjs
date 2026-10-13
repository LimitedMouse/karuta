import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('../dist-practice/', import.meta.url)));
const port = Number(process.env.KARUTA_PRACTICE_PORT || 8790);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.mp3': 'audio/mpeg' };
await stat(resolve(root, 'index.html'));
const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/favicon.ico') { res.writeHead(204).end(); return; }
    const path = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const bytes = await readFile(path);
    res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream',
      'Content-Length': bytes.length, 'Cache-Control': 'no-store',
      // Enforce local-only requests even if a future client change tries a cloud URL.
      'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'" });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch { res.writeHead(404).end('Not found'); }
});
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Close the previous practice window or set KARUTA_PRACTICE_PORT.` : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`Local practice: ${url}\nKeep this window open. Ctrl+C stops the server. No CloudBase calls.`);
  if (process.argv.includes('--open') && !process.env.KARUTA_PRACTICE_NO_OPEN && process.platform === 'win32') {
    // Use a fresh Chrome profile; never attach the user's Edge session.
    const browser = process.env.ProgramFiles + '/Google/Chrome/Application/chrome.exe';
    const child = spawn(browser, [`--user-data-dir=${resolve(root, '../output/practice-chrome')}`, '--no-first-run', '--no-default-browser-check', url],
      { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => console.log(`Open this address in Chrome: ${url}`));
    child.unref();
  }
});
