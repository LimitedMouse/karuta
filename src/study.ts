export interface StudySong {
  id: number; title: string; work: string; audio: string | null; cover: string;
  aliases?: string[]; kind?: string;
}
export type Grade = "again" | "hard" | "good";
export type StudyFilter = "smart" | "new" | "weak" | "starred" | "all";
export interface Memory {
  signature: string; level: number; due: number; reviews: number; lapses: number;
  lastReviewed: number; starred: boolean;
}
export type Progress = Record<string, Memory>;
export const STUDY_KEY = "karuta-study-v1";
const DAY = 86400000;
const intervals = [1, 3, 7, 14, 30];
export function signature(song: StudySong) { return `${song.title}|${song.work}|${song.audio}`; }
export function memory(song: StudySong): Memory {
  return { signature: signature(song), level: 0, due: 0, reviews: 0, lapses: 0, lastReviewed: 0, starred: false };
}
export function parseProgress(raw: string | null, songs: StudySong[]): Progress {
  try {
    const data = JSON.parse(raw ?? "null");
    if (data?.version !== 1 || !data.cards || typeof data.cards !== "object") return {};
    const progress: Progress = {};
    for (const song of songs) {
      const card = data.cards[song.id];
      if (!card || card.signature !== signature(song) || typeof card.starred !== "boolean") continue;
      if (![card.level, card.due, card.reviews, card.lapses, card.lastReviewed]
        .every(v => typeof v === "number" && Number.isFinite(v) && v >= 0)) continue;
      if (!Number.isInteger(card.level) || card.level > intervals.length ||
          !Number.isInteger(card.reviews) || !Number.isInteger(card.lapses) || card.lapses > card.reviews) continue;
      progress[song.id] = card;
    }
    return progress;
  } catch { return {}; }
}
export function serializeProgress(progress: Progress) { return JSON.stringify({ version: 1, cards: progress }); }
export function gradeCard(previous: Memory, grade: Grade, now: number): Memory {
  const level = grade === "good" ? Math.min(previous.level + 1, intervals.length)
    : grade === "again" ? 0 : Math.max(0, previous.level - 1);
  const delay = grade === "again" ? 60000 : grade === "hard" ? 600000 : intervals[level - 1] * DAY;
  return { ...previous, level, due: now + delay, reviews: previous.reviews + 1,
    lapses: previous.lapses + (grade === "again" ? 1 : 0), lastReviewed: now };
}
export function shuffled<T>(items: T[], random = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function selectCards(songs: StudySong[], progress: Progress, filter: StudyFilter, now: number,
  limit: number, random = Math.random): number[] {
  const selected = songs.filter(song => {
    const card = progress[song.id];
    if (!song.audio) return false;
    if (filter === "new") return !card?.reviews;
    if (filter === "weak") return !!card?.reviews && (card.level < 2 || card.lapses > 0 && card.level < 3);
    if (filter === "starred") return !!card?.starred;
    if (filter === "smart") return !card?.reviews || card.due <= now;
    return true;
  });
  const candidates = shuffled(selected, random);
  if (filter === "smart") candidates.sort((a, b) => {
    const x = progress[a.id], y = progress[b.id];
    // Due reviews first, then unseen songs; stable shuffled order breaks ties.
    return Number(!x?.reviews) - Number(!y?.reviews) || (x?.due ?? 0) - (y?.due ?? 0);
  });
  if (filter === "weak") candidates.sort((a, b) => (progress[a.id]?.level ?? 0) - (progress[b.id]?.level ?? 0));
  return candidates.slice(0, limit).map(song => song.id);
}
export function makeChoices(target: StudySong, songs: StudySong[], random = Math.random): number[] {
  // A work can have multiple songs/covers. Avoid indistinguishable work choices.
  const seen = new Set([target.work.toLocaleLowerCase()]);
  const others = shuffled(songs.filter(song => song.audio && song.id !== target.id), random).filter(song => {
    const key = song.work.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 3);
  return shuffled([target.id, ...others.map(song => song.id)], random);
}
export function requeue(queue: number[], id: number, attempts: number): number[] {
  if (attempts >= 3 || queue.includes(id)) return queue;
  const next = [...queue];
  next.splice(Math.min(3, next.length), 0, id);
  return next;
}
