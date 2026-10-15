import { useEffect, useRef, useState, type RefObject } from "react";
import type { RoomState } from "./shared";
import { roundAudioUrl, assetUrl } from "./urls";
import { downloadAudio } from "./audioDownload";

export function useRoundAudio(room: RoomState | null, connected: boolean, tpzIntro: boolean | undefined,
  muted: boolean, volume: number, offset: RefObject<number>) {
  const [audioStatus, setAudioStatus] = useState<"loading" | "ready" | "blocked" | "error">("ready");
  const [audioAttempt, setAudioAttempt] = useState(0);
  const buffers = useRef(new Map<string, Promise<AudioBuffer>>());
  const audio = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const introSource = useRef<AudioBufferSourceNode | null>(null);
  const gain = useRef<GainNode | null>(null);
  const active = !!room && ["starting", "countdown", "playing"].includes(room.phase);
  useEffect(() => {
    if (gain.current) gain.current.gain.value = muted ? 0 : volume / 100;
  }, [muted, volume]);
  useEffect(() => {
    source.current?.stop();
    source.current = null;
    introSource.current?.stop();
    introSource.current = null;
    let cancelled = false;
    const controller = new AbortController();
    const ctx = audio.current;
    if (room && connected && active) {
      if (!ctx || ctx.state !== "running") {
        setAudioStatus("blocked");
      } else if (!room.audio) {
        setAudioStatus("error");
      } else {
        const url = roundAudioUrl(room.audio);
        const startsAt = room.startsAt;
        const duration = room.duration;
        const audioOffset = room.audioOffset;
        setAudioStatus("loading");
        const load = (asset: string) => {
          let pending = buffers.current.get(asset);
          if (pending) return pending;
          // Decode during countdown; late joins seek to the shared server clock.
          pending = downloadAudio(asset, controller.signal).then(bytes => ctx.decodeAudioData(bytes));
          buffers.current.set(asset, pending);
          if (buffers.current.size > 4) {
            buffers.current.delete(buffers.current.keys().next().value!);
          }
          pending.catch(() => { if (buffers.current.get(asset) === pending) buffers.current.delete(asset); });
          return pending;
        };
        Promise.all([load(url), tpzIntro ? load(assetUrl("/audio/tpz-intro.mp3")) : null]).then(([buffer, intro]) => {
          if (cancelled) return;
          if (ctx.state !== "running") {
            setAudioStatus("blocked");
            return;
          }
          const elapsed = (Date.now() + offset.current - startsAt) / 1000;
          const introDuration = intro?.duration ?? 0;
          const clock = ctx.currentTime;
          // Anchor both clips to the round clock so phase changes and retries resume in place.
          if (intro && elapsed < introDuration && elapsed < duration) {
            const introSeek = Math.max(0, elapsed);
            const node = ctx.createBufferSource();
            node.buffer = intro;
            node.connect(gain.current!);
            node.start(clock + Math.max(0, -elapsed), introSeek,
              Math.min(introDuration, duration) - introSeek);
            introSource.current = node;
          }
          const played = Math.max(0, elapsed - introDuration);
          const seek = audioOffset + played;
          const remaining = Math.min(duration - Math.max(introDuration, elapsed), buffer.duration - seek);
          if (remaining <= 0) { setAudioStatus("ready"); return; }
          const node = ctx.createBufferSource();
          node.buffer = buffer;
          node.connect(gain.current!);
          node.start(clock + Math.max(0, introDuration - elapsed), seek, remaining);
          source.current = node;
          setAudioStatus("ready");
        }).catch(() => {
          if (!cancelled) setAudioStatus("error");
        });
        ctx.addEventListener("statechange", () => {
          if (ctx.state !== "running") setAudioStatus("blocked");
          else setAudioAttempt(value => value + 1);
        }, { signal: controller.signal });
      }
    } else setAudioStatus("ready");
    return () => {
      cancelled = true;
      controller.abort();
      // Pending downloads belong to this effect's abort signal, not a new round.
      buffers.current.clear();
      source.current?.stop();
      source.current = null;
      introSource.current?.stop();
      introSource.current = null;
    };
  }, [active, room?.round, room?.audio, room?.startsAt, room?.duration, room?.audioOffset, tpzIntro, audioAttempt, connected]);
  useEffect(() => () => { void audio.current?.close(); buffers.current.clear(); }, []);

  async function unlock() {
    if (!audio.current) {
      audio.current = new AudioContext();
      gain.current = audio.current.createGain();
      gain.current.connect(audio.current.destination);
      gain.current.gain.value = muted ? 0 : volume / 100;
    }
    try { await audio.current.resume(); }
    catch (error) { setAudioStatus("blocked"); throw error; }
  }
  async function retryAudio() {
    try { await unlock(); setAudioAttempt(value => value + 1); }
    catch { setAudioStatus("blocked"); }
  }
  return { audioStatus, unlock, retryAudio };
}
