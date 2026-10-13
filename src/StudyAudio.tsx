import React, { useEffect, useRef, useState } from "react";
import { Play, RotateCcw, Volume2 } from "lucide-react";
import { assetUrl } from "./urls";

export function StudyAudio({ path, seconds, offset, autoPlay, onPlayed }: {
  path: string; seconds: number; offset: number; autoPlay: boolean; onPlayed: () => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [status, setStatus] = useState<"idle" | "playing" | "ended" | "error">("idle");
  const [position, setPosition] = useState(0);
  const played = useRef(false);
  const onPlayedRef = useRef(onPlayed);
  onPlayedRef.current = onPlayed;
  function record() {
    if (!played.current) { played.current = true; onPlayedRef.current(); }
  }
  async function replay() {
    if (!audio.current) return;
    audio.current.currentTime = offset;
    setPosition(0);
    try { await audio.current.play(); }
    catch { setStatus(audio.current.error ? "error" : audio.current.paused ? "idle" : "playing"); }
  }
  useEffect(() => {
    const player = audio.current;
    if (player) player.volume = 0.6;
    if (autoPlay) void replay();
    return () => { player?.pause(); };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      const player = audio.current;
      if (!player || player.paused) return;
      const elapsed = Math.max(0, player.currentTime - offset);
      setPosition(Math.min(seconds, elapsed));
      if (elapsed > 0.1) record();
      if (elapsed >= seconds) { player.pause(); setStatus("ended"); }
    }, 50);
    return () => clearInterval(timer);
  }, [seconds, offset]);
  return <div className="study-audio">
    <audio ref={audio} src={assetUrl(path)} preload="auto" onPlay={() => setStatus("playing")}
      onEnded={() => { record(); setStatus("ended"); }} onError={() => setStatus("error")}
      onLoadedMetadata={() => { if (audio.current) audio.current.currentTime = offset; }} />
    <button className="primary" onClick={() => void replay()}>
      {status === "playing" ? <RotateCcw size={18} /> : <Play size={18} />}
      {status === "playing" ? "从头重听" : status === "error" ? "重试音频" : status === "ended" ? "再听一遍" : "播放片段"}
    </button>
    <div className="study-audio-progress"><span style={{ width: `${position / seconds * 100}%` }} /></div>
    <span className="study-audio-time">{Math.floor(position)} / {seconds}s</span>
    <label className="study-volume"><Volume2 size={16} /><input type="range" aria-label="训练音量" min="0" max="100" defaultValue="60"
      onChange={e => { if (audio.current) audio.current.volume = Number(e.target.value) / 100; }} /></label>
    {status === "error" && <p role="alert">音频加载失败，请重试或重启本地服务。</p>}
  </div>;
}
