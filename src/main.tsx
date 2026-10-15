import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Check,
  Copy,
  Disc3,
  Eye,
  LogOut,
  Play,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import songs from "./songs.json";
import { MAX_PLAYERS, MIN_PLAYERS, ROOM_CODE_PATTERN, type RoomState, type Role } from "./shared";
import "./style.css";
import "./layout.css";
import { TeamRoster } from "./TeamRoster";
import { apiUrl, assetUrl, roomUrl } from "./urls";
import { connectRoom, type RoomConnection } from "./connection";
import { useRoundAudio } from "./useRoundAudio";
import { useBoardViewport } from "./useBoardViewport";
import { playerToken, readPreference, writePreference } from "./identity";

const token = playerToken();
const standalone = (import.meta as ImportMeta & { env: { MODE: string } }).env.MODE === "practice";
const StudyCenter = React.lazy(() => import("./StudyCenter"));
const byId = new Map(songs.map((s) => [s.id, s]));
type Entry = { create: boolean; code: string; role: Role };

function App() {
  const [practice, setPractice] = useState(standalone);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [name, setName] = useState(
    readPreference("karuta-name") || "玩家",
  );
  const [code, setCode] = useState(
    new URLSearchParams(location.search).get("room") || "",
  );
  const [tab, setTab] = useState<"play" | "library" | "study">(standalone ? "study" : "play");
  const [membersOpen, setMembersOpen] = useState(false);
  const membersDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (membersOpen) membersDialog.current?.showModal(); }, [membersOpen]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [role, setRole] = useState<Role>("player");
  const [pendingEntry, setPendingEntry] = useState<Entry | null>(null);
  const [draftName, setDraftName] = useState("");
  const nicknameDialog = useRef<HTMLDialogElement>(null);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(60);
  const [now, setNow] = useState(Date.now());
  const [me, setMe] = useState("");
  const [latency, setLatency] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const socket = useRef<RoomConnection | null>(null);
  const offset = useRef(0);
  const leaveRequested = useRef(false);
  const connectionGeneration = useRef(0);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const joinRef = useRef<(value: string) => void>(() => {});
  const retries = useRef(0);
  const actionSent = useRef(false);
  const player = room?.players.find((p) => p.id === me);
  const { audioStatus, unlock, retryAudio } = useRoundAudio(room, connected, player?.tpzIntro, muted, volume, offset);
  useEffect(() => { socket.current?.setAudioLoading?.(audioStatus === "loading"); }, [audioStatus, connected]);
  const participants = room?.players.filter((p) => p.role === "player") ?? [];
  const spectators = room?.players.filter((p) => p.role === "spectator") ?? [];
  const host = room?.host === me;
  const idle = !room || room.phase === "lobby" || room.phase === "finished";
  const boardRef = useBoardViewport(tab === "play" && !idle, `${room?.phase}:${room?.total}:${room?.showWorks}`);
  const editable = idle || room?.phase === "starting";
  const hideWorks = tab === "play" && !!room && !room.showWorks;
  const canGuess = connected && player?.role === "player" && !player.locked &&
    !actionPending && room?.phase === "playing" && now < room.deadline;
  const seconds = room
    ? Math.max(0, Math.ceil((room.deadline - now) / 1000))
    : 0;
  const answer = room?.answer ? byId.get(room.answer) : null;
  const winner = room?.results.find((p) => p.id === room.winner);
  const ranking = [...(room?.teamResults?.length ? room.teamResults : room?.results ?? [])].sort((a, b) => b.score - a.score);
  const winnerTeam = room?.teamResults?.find(t => t.id === winner?.teamId);
  const teamsValid = room?.mode !== "teams" || (participants.every(p => room.teams.some(t => t.id === p.teamId)) &&
    new Set(participants.map(p => p.teamId)).size >= 2);
  const topNames = ranking.filter(p => p.score === ranking[0]?.score).map(p => p.name);

  useEffect(() => {
    if (pendingEntry) nicknameDialog.current?.showModal();
    else nicknameDialog.current?.close();
  }, [pendingEntry]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() + offset.current), 100);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (room?.phase === "starting" || (room?.phase === "countdown" && room.round === 1)) {
      setTab("play");
      window.scrollTo(0, 0);
    }
  }, [room?.phase, room?.round]);
  useEffect(() => {
    setSelected(null);
    actionSent.current = false;
    setActionPending(false);
  }, [room?.round, room?.phase, connected]);
  useEffect(
    () => () => {
      leaveRequested.current = true;
      clearTimeout(retry.current);
      socket.current?.close();
    },
    [],
  );

  function send(message: object) {
    if (socket.current?.readyState === WebSocket.OPEN)
      socket.current.send(JSON.stringify(message));
  }
  async function join(value: string, nickname = name, desiredRole = role, reconnecting = false) {
    const generation = ++connectionGeneration.current;
    value = value.trim();
    if (!ROOM_CODE_PATTERN.test(value)) {
      setError("请输入 4 位数字房间码");
      return;
    }
    setBusy(true);
    setConnected(false);
    if (!reconnecting) {
      setError("");
      retries.current = 0;
    }
    setStatus(reconnecting ? "重新连接中" : "连接中");
    leaveRequested.current = false;
    writePreference("karuta-name", nickname.trim());
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    if (leaveRequested.current || generation !== connectionGeneration.current) return;
    setMe(
      Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join(""),
    );
    const ws = practice
      ? new (await import("./practice")).PracticeConnection(token, nickname)
      : connectRoom(value, token, nickname, desiredRole);
    const previous = socket.current;
    socket.current = ws;
    previous?.close();
    let opened = false;
    let clockSynced = false;
    let lastPong = Date.now();
    let heartbeat: ReturnType<typeof setInterval>;
    const connectionTimeout = setTimeout(() => {
      if (ws.readyState === WebSocket.CONNECTING) ws.close();
    }, 10000);
    const ping = () => {
      if (ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ type: "ping", sent: Date.now() }));
    };
    const resume = () => {
      if (document.visibilityState === "visible") {
        lastPong = Date.now();
        ping();
      }
    };
    ws.onopen = () => {
      if (socket.current !== ws) return;
      clearTimeout(connectionTimeout);
      opened = true;
      retries.current = 0;
      setBusy(false);
      setConnected(true);
      setError("");
      setStatus(practice ? "本地练习" : "已连接");
      setCode(value);
      if (!practice) history.replaceState(null, "", `?room=${value}`);
      if (ws.transport !== "polling" && ws.transport !== "local") {
        ping();
        document.addEventListener("visibilitychange", resume);
        heartbeat = setInterval(() => {
          if (document.visibilityState === "visible" && Date.now() - lastPong > 35000) {
            ws.close(4000, "Heartbeat timeout");
            return;
          }
          ping();
        }, 10000);
      }
    };
    ws.onmessage = (event) => {
      if (socket.current !== ws) return;
      const data = JSON.parse(event.data);
      if (data.type === "state") {
        setRoom(data.state);
        if (!clockSynced) offset.current = data.now - Date.now();
      }
      if (data.type === "pong") {
        clockSynced = true;
        lastPong = Date.now();
        const rtt = Date.now() - data.sent;
        setLatency(rtt);
        offset.current = data.now - (Date.now() - rtt / 2);
      }
      if (data.type === "error") setError(data.message);
    };
    ws.onerror = () => {
      if (socket.current === ws && !reconnecting)
        setError("连接失败：请检查网络和房间码；参赛席位已满时可选择观战加入");
    };
    ws.onclose = (event) => {
      clearInterval(heartbeat);
      clearTimeout(connectionTimeout);
      document.removeEventListener("visibilitychange", resume);
      if (leaveRequested.current || socket.current !== ws) return;
      setBusy(false);
      setConnected(false);
      setStatus("已断开");
      if ((opened || reconnecting) && ![4001, 4002, 4003].includes(event.code) && retries.current < 6) {
        retries.current++;
        setStatus("重新连接中");
        setBusy(true);
        retry.current = setTimeout(() => joinRef.current(value), Math.min(1000 * 2 ** (retries.current - 1), 5000));
      } else if (event.code === 4003) {
        setRoom(null);
        setError("你已被房主移出房间");
      } else if (event.code === 4001) {
        setError("已在其他页面连接，请退出后重新加入");
      } else {
        setRoom(null);
        setError("未能连接房间，请检查网络和房间码后重新加入");
      }
    };
  }
  joinRef.current = value => { void join(value, name, player?.role ?? role, true); };
  async function enter(entry: Entry, nickname: string) {
    setBusy(true);
    setError("");
    setName(nickname.trim());
    writePreference("karuta-name", nickname.trim());
    try {
      await unlock().catch(() => {});
      let value = entry.code;
      if (entry.create && practice) value = "0000";
      else if (entry.create) {
        const response = await fetch(apiUrl("/api/rooms"), { method: "POST", signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error();
        value = ((await response.json()) as { code: string }).code;
      }
      await join(value, nickname.trim(), entry.role);
    } catch {
      setError("进入房间失败，请稍后重试");
      setBusy(false);
    }
  }
  function requestEntry(create: boolean) {
    if (busy) return;
    const entry: Entry = { create, code, role };
    if (!create && !ROOM_CODE_PATTERN.test(code.trim())) {
      setError("请输入 4 位数字房间码");
      return;
    }
    if (!name.trim() || name.trim() === "玩家") {
      setDraftName("");
      setPendingEntry(entry);
    } else void enter(entry, name);
  }
  function guess(card?: number) {
    if (!canGuess || actionSent.current || !room) return;
    actionSent.current = true;
    setActionPending(true);
    if (card !== undefined) setSelected(card);
    send({ type: card === undefined ? "skip" : "guess", card, round: room.round, matchId: room.matchId });
  }
  async function leave() {
    if (leaveRequested.current) return;
    leaveRequested.current = true;
    connectionGeneration.current++;
    clearTimeout(retry.current);
    const current = socket.current;
    socket.current = null;
    setBusy(true);
    setStatus("正在退出");
    try {
      if (current?.readyState === 1) await current.send(JSON.stringify({ type: "leave" }));
    } finally { current?.close(); }
    setRoom(null);
    setConnected(false);
    setBusy(false);
    setStatus("");
    setError("");
    history.replaceState(null, "", roomUrl());
  }
  async function copy() {
    if (!room) return;
    const value = room.code;
    const fallback = () => {
      const input = document.createElement("textarea");
      input.value = value;
      input.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
      document.body.appendChild(input);
      input.select();
      try { return document.execCommand("copy"); }
      finally { input.remove(); }
    };
    try {
      // Toy's iframe does not grant clipboard-write; use the click gesture first.
      if (!fallback()) await navigator.clipboard.writeText(value);
      setError("");
      setStatus("房间码已复制");
      setTimeout(
        () => setStatus(socket.current?.readyState === 1 ? "已连接" : "已断开"),
        1800,
      );
    } catch {
      window.prompt("自动复制被浏览器阻止，请复制房间码", value);
    }
  }
  const displayed =
    room?.board.length && tab === "play"
      ? room.board.map((id) => byId.get(id)!)
      : songs;

  return (
    <>
      <header className="header">
        <a
          className="brand"
          href={roomUrl()}
          onClick={(e) => {
            if (room) e.preventDefault();
          }}
        >
          <Disc3 size={26} />
          <strong>歌牌</strong>
          <span>KARUTA</span>
        </a>
        <nav>
          {!standalone && <button className={tab === "play" && !practice ? "active" : ""} disabled={(!!room && practice) || busy}
            onClick={() => { setPractice(false); setTab("play"); setError(""); }}>联机</button>}
          <button className={tab === "study" ? "active" : ""} disabled={!!room || busy}
            onClick={() => setTab("study")}>记忆</button>
          <button
            className={tab === "play" && practice ? "active" : ""}
            disabled={busy || (!!room && !practice)}
            onClick={() => { setPractice(true); setTab("play"); setError(""); }}
          >
            单人
          </button>
          <button
            className={tab === "library" ? "active" : ""}
            disabled={!idle}
            onClick={() => setTab("library")}
          >
            曲库 <span>{songs.length}</span>
          </button>
        </nav>
      </header>
      {tab === "study" ? <main className="study-main"><React.Suspense fallback={<p>正在打开训练区…</p>}><StudyCenter /></React.Suspense></main>
      : <main className={tab === "play" ? "play-main " + (!idle ? "in-match" : "") : ""}>
        {(tab === "library" || room) && (
          <div className="page-heading">
            <h1>{tab === "library" ? "曲库" : practice ? "练习室" : "对局室"}</h1>
          </div>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
            <button
              className="icon"
              title="关闭提示"
              onClick={() => setError("")}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {tab === "play" && !room && (
          <section className="entry">
            <label>
              昵称
              <input
                value={name}
                maxLength={16}
                onChange={(e) => setName(e.target.value)}
                aria-label="昵称"
              />
            </label>
            {!practice && <div className="segments entry-role" aria-label="入房身份">
              <button className={role === "player" ? "selected" : ""} aria-pressed={role === "player"}
                onClick={() => setRole("player")} disabled={busy}>参赛</button>
              <button className={role === "spectator" ? "selected" : ""} aria-pressed={role === "spectator"}
                onClick={() => setRole("spectator")} disabled={busy}>观战</button>
            </div>}
            <button
              className="primary"
              onClick={() => requestEntry(true)}
              disabled={busy}
            >
              <Play size={16} />
              {practice ? "进入练习" : "创建房间"}
            </button>
            {!practice && <><span className="entry-divider" />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                requestEntry(false);
              }}
            >
              <input
                aria-label="房间码"
                placeholder="输入 4 位数字"
                value={code}
                maxLength={4}
                inputMode="numeric"
                onChange={(e) => setCode(e.target.value)}
              />
              <button className="secondary" disabled={busy} type="submit">
                {role === "spectator" ? "观战" : "加入"}
                <ArrowRight size={17} />
              </button>
            </form></>}
          </section>
        )}
        {tab === "play" && room && (
          <>
            <section className="room-bar">
              <div className="room-code">
                <span>{practice ? "单人练习" : "房间"}</span>
                {!practice && <><strong>{room.code}</strong>
                <button className="icon" title="复制房间码" aria-label="复制房间码" onClick={copy}>
                  <Copy size={16} />
                </button></>}
              </div>
              {!practice && <div className="room-members">
                <div className="segments room-role" aria-label="我的身份">
                  <button aria-pressed={player?.role === "player"} className={player?.role === "player" ? "selected" : ""}
                    disabled={!editable || !connected || (player?.role !== "player" && participants.length >= MAX_PLAYERS)}
                    onClick={() => send({ type: "role", role: "player" })}>参赛</button>
                  <button aria-pressed={player?.role === "spectator"} className={player?.role === "spectator" ? "selected" : ""}
                    disabled={!editable || !connected}
                    onClick={() => send({ type: "role", role: "spectator" })}>观战</button>
                </div>
                <button className="secondary" onClick={() => setMembersOpen(true)}>成员 {participants.length} + {spectators.length}</button>
              </div>}
              <span
                className={
                  "connection " + (!connected ? "offline" : "")
                }
              >
                <i />
                {status} {!practice && <small>{latency} ms</small>}
              </span>
              <button className="icon" title="退出房间" disabled={busy} onClick={() => void leave()}>
                <LogOut size={18} />
              </button>
            </section>
            {!practice && <div className="mode-bar">
              <div className="segments mode-switch" aria-label="比赛模式">
                {([['solo', '个人赛'], ['teams', '自由组队']] as const).map(([mode, label]) => <button key={mode}
                  className={room.mode === mode ? "selected" : ""} aria-pressed={room.mode === mode}
                  disabled={!editable || !host || !connected} onClick={() => send({ type: "settings", mode })}>{label}</button>)}
              </div>
              <span>{room.mode === "teams" ? "团队积分" : "个人积分"}</span>
            </div>}
            <section className="match-bar">
              <details className="roster-panel" open={idle}><summary>{room.mode === "teams" ? "队伍" : "参赛者"} · {participants.length} 人</summary>
              {room.mode === "teams" ? <TeamRoster room={room} me={me} now={now} editable={editable} connected={connected} send={send} /> : <div className="players">
                {Array.from({ length: practice ? 1 : MAX_PLAYERS }, (_, index) => {
                  const p = participants[index];
                  return (
                    <div
                      className={"player " + (p?.id === me ? "self " : "") + (!p ? "empty-seat" : p.ready ? "is-ready" : "")}
                      key={index}
                    >
                      <div className="avatar">
                        {p ? p.name.slice(0, 1) : "+"}
                      </div>
                      <div className="player-info">
                        <strong title={p?.name}>
                          <span>{p?.name || "等待加入"}</span>
                          {p?.id === me && <small>你</small>}
                        </strong>
                        <span>
                          {!p
                            ? "空位"
                            : !p.online
                              ? `离线 ${Math.max(0, Math.ceil((p.leaveAt - now) / 1000))}s`
                              : p.skipped && !idle
                                ? "已 SKIP"
                              : p.locked && !idle
                                ? "本轮已失误"
                                : p.ready
                                  ? "已准备"
                                  : p.id === room.host
                                    ? "房主"
                                    : "已加入"}
                        </span>
                      </div>
                      <b>{p?.score ?? "—"}</b>
                    </div>
                  );
                })}
              </div>}
              </details>
            </section>
            <section className={"room-controls" + (!idle ? " compact-controls" : "")} aria-label="本局规则">
              {!idle && <div className="active-rules"><span>{room.duration}s</span><span>{room.total} 张</span><span>{room.randomStart ? "随机起点" : "从头播放"}</span><span>{room.showWorks ? "显示作品名" : "隐藏作品名"}</span></div>}
              <div className="settings">
                <div className="rule-field">
                <span className="rule-label">播放时长</span>
                <div className="segments" aria-label="播放时长">
                  {[15, 30].map((n) => (
                    <button
                      key={n}
                      disabled={!editable || !host || !connected}
                      className={room.duration === n ? "selected" : ""}
                      onClick={() => send({ type: "settings", duration: n })}
                    >
                      {n}s
                    </button>
                  ))}
                </div>
                </div>
                <label className="rule-field">
                <span className="rule-label">牌阵</span>
                <select
                  aria-label="牌数"
                  value={room.total}
                  disabled={!editable || !host || !connected}
                  onChange={(e) =>
                    send({ type: "settings", total: Number(e.target.value) })
                  }
                >
                  <option value={12}>12 张</option>
                  <option value={18}>18 张</option>
                  <option value={30}>30 张</option>
                </select>
                </label>
                <label className="rule-field rule-switch">
                  <span className="rule-label">播放起点 <small>0–10s</small></span>
                  <span className="switch-control"><span>随机起点</span>
                  <input type="checkbox" role="switch" aria-label="随机起点" checked={room.randomStart} disabled={!editable || !host || !connected}
                    onChange={e => send({ type: "settings", randomStart: e.target.checked })} />
                  </span>
                </label>
                <label className="rule-field rule-switch">
                  <span className="rule-label">卡面提示</span>
                  <span className="switch-control"><span>作品名</span>
                  <input type="checkbox" role="switch" aria-label="作品名" checked={room.showWorks} disabled={!editable || !host || !connected}
                    onChange={e => send({ type: "settings", showWorks: e.target.checked })} />
                  </span>
                </label>
              </div>
              <div className="room-action">
                <span className="ready-count">已准备 <b>{participants.filter(p => p.ready).length}</b> / {participants.length}</span>
                {editable ? (
                  player?.role === "player" ? (
                    <button
                      className={player?.ready ? "secondary" : "primary"}
                      disabled={!connected || (room.mode === "teams" && !room.teams.some(t => t.id === player.teamId))}
                      onClick={async () => {
                        await unlock().catch(() => {});
                        send({ type: "ready" });
                      }}
                    >
                      <Check size={16} />
                      {player?.ready ? "取消准备" : practice ? "开始练习" : "准备"}
                    </button>
                  ) : <span className="spectator-status"><Eye size={16} />正在观战</span>
                ) : (
                  host && (
                    <button
                      className="icon"
                      title="结束对局"
                      disabled={!connected}
                      onClick={() => {
                        if (window.confirm("结束当前对局并返回等待房间？")) send({ type: "reset" });
                      }}
                    >
                      <RotateCcw size={18} />
                    </button>
                  )
                )}
              </div>
            </section>
            <section
              className={"playback phase-" + room.phase}
              aria-live="polite"
            >
              <div className="playback-icon">
                <Disc3 size={28} />
              </div>
              <div className="track">
                <span>
                  {room.phase === "lobby"
                    ? "WAITING"
                    : room.phase === "countdown" || room.phase === "starting"
                      ? "GET READY"
                      : room.phase === "finished"
                        ? "RESULT"
                        : room.phase === "reveal"
                          ? "ANSWER"
                          : "NOW PLAYING"}
                </span>
                <h2>
                  {room.phase === "lobby"
                    ? practice ? "选好规则后开始练习" : participants.length < MIN_PLAYERS ? `等待 ${MIN_PLAYERS - participants.length} 位玩家加入` : !teamsValid ? "等待分组 · 至少两队参赛" : "等待玩家准备"
                    : room.phase === "starting"
                      ? "即将自动开始"
                    : room.phase === "countdown"
                      ? "准备抢牌"
                      : room.phase === "finished"
                        ? ranking.length ? topNames.length > 1 ? "并列获胜" : `${topNames[0]} 获胜` : "对局结束"
                        : room.phase === "reveal"
                          ? answer?.title
                          : audioStatus === "loading"
                            ? "音频加载中"
                            : audioStatus === "error"
                              ? "音频加载失败"
                              : audioStatus === "blocked"
                                ? "播放已暂停"
                                : "正在播放"}
                </h2>
                {room.phase === "reveal" && (
                  <p>
                    {answer?.work} · {room.answer !== null && !room.board.includes(room.answer) ? "空牌曲 · " : ""}{winner ? `${winnerTeam ? winnerTeam.name + " · " : ""}${winner.name} +1` : "无人得分"}
                  </p>
                )}
              </div>
              <div className="playback-end">
                {!idle && (
                  <strong className="timer">
                    {seconds.toString().padStart(2, "0")}
                    <small>s</small>
                  </strong>
                )}
                <div className="audio-tools">
                  {!idle && (audioStatus === "blocked" || audioStatus === "error") && (
                    <button className="icon" title="重试播放" onClick={() => void retryAudio()}>
                      <Play size={18} />
                    </button>
                  )}
                  <button
                    className="icon"
                    title={muted ? "取消静音" : "静音"}
                    onClick={() => setMuted(!muted)}
                  >
                    {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                  </button>
                  <input
                    type="range"
                    aria-label="音量"
                    min="0"
                    max="100"
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                  />
                </div>
              </div>
              <div
                className="progress"
                style={{
                  width: `${room.phase === "playing" ? (seconds / room.duration) * 100 : 0}%`,
                }}
              />
            </section>
            {room.phase === "finished" && ranking.length > 0 && (
              <section className="results" aria-label="本局成绩">
                <h2>本局成绩</h2>
                <ol>{ranking.map(p => <li key={p.id}><span>{p.name}{"members" in p && <small className="result-members">{p.members.map(m => `${m.name} ${m.score > 0 ? "+" : ""}${m.score}`).join(" · ")}</small>}</span><strong>{p.score} 分</strong></li>)}</ol>
              </section>
            )}
          </>
        )}
        <div className={"board-area " + (tab === "play" && room?.board.length ? "match-board " : "") + (hideWorks ? "hide-works" : "")}
          style={{ "--board-rows": Math.ceil(displayed.length / 6), "--board-gap-total": `${(Math.ceil(displayed.length / 6) - 1) * 6}px` } as React.CSSProperties}>
        <div className="board-heading">
          <h2>
            {tab === "library"
              ? "全部曲目"
              : room?.board.length
                ? "牌阵"
                : "本期卡面"}
            <span>{displayed.length}</span>
          </h2>
          <div className="board-actions"><span>
            {tab === "play" && room && !idle
              ? `第 ${room.round} 轮 · 剩余 ${room.board.length - room.removed.length} 张`
              : `精选 ${songs.length} 首`}
          </span>
          {tab === "play" && room && !idle && <b className="board-timer" aria-label="本轮剩余秒数">{seconds}s</b>}
          {tab === "play" && room && !idle && player?.role === "player" && (
            <button className="secondary skip-button" title="放弃本轮，不扣分" disabled={!canGuess} onClick={() => guess()}>
              <SkipForward size={16} />{player.skipped ? "已 SKIP" : "SKIP"}
            </button>
          )}
          </div>
        </div>
        {tab === "library" && idle && selected !== null && (
          <section className="library-preview" aria-label="曲目试听">
            <div>
              <strong>{byId.get(selected)?.title}</strong>
              <span>{byId.get(selected)?.work}</span>
            </div>
            <audio key={selected} controls preload="metadata" src={byId.get(selected)?.audio ? assetUrl(byId.get(selected)!.audio!) : undefined} />
            <button className="icon" title="关闭试听" onClick={() => setSelected(null)}><X size={18} /></button>
          </section>
        )}
        <section
          ref={boardRef}
          className={"board " + (displayed.length === 12 ? "compact" : "")}
          aria-label="卡牌列表"
        >
          {displayed.map((song, index) => {
            const inGame = tab === "play" && room && !idle;
            const removed = inGame && room.removed.includes(song.id);
            const revealed =
              inGame && room.phase === "reveal" && room.answer === song.id;
            return (
              <button
                key={song.id}
                className={
                  "card " +
                  (removed ? "removed " : "") +
                  (revealed ? "revealed " : "") +
                  (selected === song.id ? "picked" : "")
                }
                aria-label={hideWorks ? `卡牌 ${song.id}` : `${song.id}. ${song.work}`}
                disabled={
                  !!inGame &&
                  (!canGuess || !!removed)
                }
                onClick={() => {
                  if (inGame) {
                    guess(song.id);
                  } else setSelected(selected === song.id ? null : song.id);
                }}
              >
                <div className="card-image">
                  <img
                    src={assetUrl(song.cover)}
                    alt={hideWorks ? `卡牌 ${song.id}` : song.work}
                    width="336"
                    height="480"
                    loading={room?.board.length || index < 12 ? "eager" : "lazy"}
                    draggable={false}
                  />
                  <span className="card-number">
                    {String(song.id).padStart(2, "0")}
                  </span>
                  {removed && (
                    <span className="claimed">
                      <Check size={28} />
                    </span>
                  )}
                </div>
                {!hideWorks && <div className="card-caption">
                  <strong>{song.work}</strong>
                  {!inGame && (tab === "library" || selected === song.id) && (
                    <span>{song.title}</span>
                  )}
                </div>}
              </button>
            );
          })}
        </section>
        </div>
        <footer>
          <span>
            © 复旦沸点漫画社-第⑨动画研究室&amp;沸点技术组·风吟雨
          </span>
          <span>{songs.length} 首曲目 · {practice ? "单人本地练习" : `${MIN_PLAYERS}–${MAX_PLAYERS} 位玩家`}</span>
        </footer>
      </main>}
      {membersOpen && room && <dialog ref={membersDialog} className="members-dialog" aria-label="房间成员" onCancel={() => setMembersOpen(false)}>
        <div className="dialog-heading"><h2>房间成员</h2><button className="icon" aria-label="关闭成员" onClick={() => setMembersOpen(false)}><X size={18} /></button></div>
        {room.players.map(p => <div className="member-row" key={p.id}><span><strong>{p.name}</strong><small>{p.id === room.host ? "房主 · " : ""}{p.role === "player" ? "参赛" : "观战"}{!p.online ? " · 离线" : ""}</small></span>
          <b>{p.score}</b>{host && p.id !== me && <button className="secondary" disabled={!connected} onClick={() => {
            if (confirm(`将 ${p.name} 移出房间？`)) send({ type: "kick", playerId: p.id });
          }}>移出</button>}</div>)}
      </dialog>}
      <dialog ref={nicknameDialog} className="nickname-dialog" aria-labelledby="nickname-title" onCancel={() => setPendingEntry(null)}>
        <form onSubmit={e => {
          e.preventDefault();
          if (!draftName.trim() || draftName.trim() === "玩家" || !pendingEntry) return;
          const entry = pendingEntry;
          setPendingEntry(null);
          void enter(entry, draftName);
        }}>
          <h2 id="nickname-title">请输入你的昵称</h2>
          <input aria-label="新昵称" value={draftName} onChange={e => setDraftName(e.target.value)} maxLength={16} autoFocus required />
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={() => setPendingEntry(null)}>取消</button>
            <button type="submit" className="primary" disabled={!draftName.trim() || draftName.trim() === "玩家"}>确定并进入</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
