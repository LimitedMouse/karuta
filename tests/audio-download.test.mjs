import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const result = await build({ entryPoints: ['src/audioDownload.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { downloadAudio } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);

test('temporary audio failures recover automatically; expired clips and cancelled rounds do not retry', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => ++calls < 3 ? new Response('', { status: 503 }) : new Response('audio'));
  assert.equal(new TextDecoder().decode(await downloadAudio('/audio', new AbortController().signal)), 'audio');
  assert.equal(calls, 3);
  calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('', { status: 404 }); });
  await assert.rejects(downloadAudio('/expired', new AbortController().signal));
  assert.equal(calls, 1);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(downloadAudio('/cancelled', controller.signal));
  assert.equal(calls, 1);
});
