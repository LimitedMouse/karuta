import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

async function urls(origin) {
  const result = await build({ entryPoints: ['src/urls.ts'], bundle: true, write: false,
    format: 'esm', platform: 'node', define: { 'import.meta.env': JSON.stringify({
      BASE_URL: './', VITE_API_ORIGIN: origin,
    }) } });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

test('practice round audio stays inside the Toy subdirectory', async () => {
  const { roundAudioUrl } = await urls('');
  const page = 'https://www.bilibilitoy.com/toy/karuta-practice/index.html';
  assert.equal(new URL(roundAudioUrl('/audio/song.mp3'), page).href,
    'https://www.bilibilitoy.com/toy/karuta-practice/audio/song.mp3');
});

test('online round audio still uses the configured backend', async () => {
  const { roundAudioUrl } = await urls('https://backend.example');
  assert.equal(roundAudioUrl('/api/rooms/1234/audio/token'),
    'https://backend.example/api/rooms/1234/audio/token');
});
