import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const bundle = await build({ entryPoints: ['src/study.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { memory, gradeCard, selectCards, makeChoices, requeue, parseProgress, serializeProgress } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const songs = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, title: `Song ${i}`, work: `Work ${Math.floor(i / 2)}`,
  audio: `/audio/${i}.mp3`, cover: `/covers/${i}.webp` }));

test('recall expands intervals, forgetting resets memory, and favourites survive grading', () => {
  const first = { ...memory(songs[0]), starred: true };
  const day1 = gradeCard(first, 'good', 1000);
  assert.equal(day1.due, 1000 + 86400000);
  const day3 = gradeCard(day1, 'good', day1.due);
  assert.equal(day3.due - day1.due, 3 * 86400000);
  const forgotten = gradeCard(day3, 'again', day3.due);
  assert.equal(forgotten.level, 0);
  assert.equal(forgotten.due - day3.due, 60000);
  assert.equal(forgotten.lapses, 1);
  assert.equal(forgotten.starred, true);
  assert.equal(gradeCard(forgotten, 'hard', 0).due, 600000);
});
test('smart queue prioritises due reviews, excludes future cards, and filters weak/favourites', () => {
  const progress = {
    1: { ...memory(songs[0]), reviews: 1, due: 500, level: 1 },
    2: { ...memory(songs[1]), reviews: 3, due: 2000, level: 3 },
    3: { ...memory(songs[2]), starred: true },
  };
  const smart = selectCards(songs, progress, 'smart', 1000, 10);
  assert.equal(smart[0], 1);
  assert.ok(!smart.includes(2));
  assert.deepEqual(selectCards(songs, progress, 'weak', 1000, 10), [1]);
  assert.deepEqual(selectCards(songs, progress, 'starred', 1000, 10), [3]);
});
test('choice options never duplicate a work, retries are bounded, corrupt or outdated saves are ignored', () => {
  const choices = makeChoices(songs[0], songs);
  assert.ok(choices.includes(1));
  assert.equal(new Set(choices.map(id => songs.find(s => s.id === id).work)).size, choices.length);
  assert.deepEqual(requeue([2, 3, 4, 5], 1, 1), [2, 3, 4, 1, 5]);
  assert.deepEqual(requeue([2], 1, 3), [2]);
  const progress = { 1: gradeCard(memory(songs[0]), 'good', 1000) };
  assert.deepEqual(parseProgress(serializeProgress(progress), songs), progress);
  assert.deepEqual(parseProgress(serializeProgress(progress), [{ ...songs[0], title: 'new song' }]), {});
  assert.deepEqual(parseProgress('{broken', songs), {});
  assert.deepEqual(parseProgress(serializeProgress({ 1: { ...progress[1], due: 'bad' } }), songs), {});
});
