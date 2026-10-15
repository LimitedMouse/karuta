import React, { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Check, ChevronLeft, Headphones, Star, Zap } from "lucide-react";
import songs from "./songs.json";
import { assetUrl } from "./urls";
import { StudyAudio } from "./StudyAudio";
import { STUDY_KEY, gradeCard, makeChoices, memory, parseProgress, requeue, selectCards, serializeProgress,
  type Grade, type Progress, type StudyFilter } from "./study";
import "./study.css";

type Mode = "cards" | "choice" | "short";
type Session = { mode: Mode; queue: number[]; initial: number; completed: number; remembered: number;
  attempts: Record<number, number>; missed: number[]; serial: number; seconds: number; random: boolean };
const byId = new Map(songs.map(song => [song.id, song]));
const modes = [
  { id: "cards", icon: BookOpen, title: "记忆卡", subtitle: "先回忆，再揭晓" },
  { id: "choice", icon: Headphones, title: "听歌选卡", subtitle: "听音选作品" },
  { id: "short", icon: Zap, title: "短音频挑战", subtitle: "3 / 5 / 10 秒辨曲" },
] as const;
const filters: { value: StudyFilter; label: string }[] = [
  { value: "smart", label: "今日学习 · 到期优先" }, { value: "new", label: "只学新曲" },
  { value: "weak", label: "专练薄弱曲目" }, { value: "starred", label: "我的收藏" }, { value: "all", label: "全部随机" },
];
function load(): Progress {
  try { return parseProgress(localStorage.getItem(STUDY_KEY), songs); } catch { return {}; }
}

export default function StudyCenter() {
  const [progress, setProgress] = useState(load);
  const [filter, setFilter] = useState<StudyFilter>("smart");
  const [limit, setLimit] = useState(20);
  const [clip, setClip] = useState(5);
  const [random, setRandom] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [played, setPlayed] = useState(false);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [showList, setShowList] = useState(false);
  const [now, setNow] = useState(Date.now());
  const graded = useRef(false);
  const selected = useRef(false);
  const libraryDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (showList) libraryDialog.current?.showModal();
  }, [showList]);
  const song = session?.queue.length ? byId.get(session.queue[0]) : undefined;
  const currentSerial = session?.serial;
  const choices = useMemo(() => song ? makeChoices(song, songs) : [], [currentSerial]);
  const offset = useMemo(() => session?.random ? Math.floor(Math.random() * 11) : 0, [currentSerial]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    const sync = (event: StorageEvent) => { if (event.key === STUDY_KEY) setProgress(load()); };
    window.addEventListener("storage", sync);
    return () => { clearInterval(timer); window.removeEventListener("storage", sync); };
  }, []);
  useEffect(() => {
    setRevealed(false); setPicked(null); setPlayed(false);
    graded.current = false; selected.current = false;
  }, [currentSerial]);
  function save(next: Progress) {
    setProgress(next);
    try { localStorage.setItem(STUDY_KEY, serializeProgress(next)); }
    catch { setNotice("浏览器无法保存进度，本次仍可继续练习；关闭页面后可能丢失记录。"); }
  }
  function toggleStar(id: number) {
    const entry = byId.get(id)!;
    const card = progress[id] ?? memory(entry);
    save({ ...progress, [id]: { ...card, starred: !card.starred } });
  }
  function begin(mode: Mode, explicit?: number[]) {
    const queue = explicit ?? selectCards(songs, progress, filter, Date.now(), limit);
    if (!queue.length) {
      setNotice(filter === "starred" ? "还没有收藏曲目。在下方曲目清单点击星标，再开始练习。"
        : filter === "weak" ? "还没有薄弱曲目，先完成一次训练。"
        : "这组曲目已学完或尚未到复习时间。可以选择“全部随机”继续练习。");
      return;
    }
    setNotice("");
    setSession({ mode, queue, initial: queue.length, completed: 0, remembered: 0, attempts: {}, missed: [],
      serial: (session?.serial ?? 0) + 1, seconds: mode === "short" ? clip : 15, random });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function choose(id: number) {
    if (!song || revealed || selected.current || !played) return;
    selected.current = true; setPicked(id); setRevealed(true);
  }
  function rate(grade: Grade) {
    if (!song || !session || !revealed || graded.current) return;
    graded.current = true;
    if (picked !== null && picked !== song.id) grade = "again";
    const card = progress[song.id] ?? memory(song);
    save({ ...progress, [song.id]: gradeCard(card, grade, Date.now()) });
    const attempts = (session.attempts[song.id] ?? 0) + 1;
    const remaining = session.queue.slice(1);
    setSession({ ...session,
      queue: grade === "good" ? remaining : requeue(remaining, song.id, attempts),
      completed: session.completed + 1, remembered: session.remembered + (grade === "good" ? 1 : 0),
      attempts: { ...session.attempts, [song.id]: attempts },
      missed: grade === "good" || session.missed.includes(song.id) ? session.missed : [...session.missed, song.id],
      serial: session.serial + 1 });
    setNow(Date.now());
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
          (event.target as HTMLElement)?.closest("input, select, textarea, a")) return;
      if (!song || !session) return;
      if ((event.code === "Space" || event.key === "Enter") && !revealed && session.mode === "cards" && played) {
        if ((event.target as HTMLElement)?.closest("button")) return;
        event.preventDefault(); setRevealed(true);
      } else if (/^[1-4]$/.test(event.key)) {
        const index = Number(event.key) - 1;
        if (revealed) {
          const grades: Grade[] = picked !== null && picked !== song.id ? ["again"] : ["again", "hard", "good"];
          if (grades[index]) { event.preventDefault(); rate(grades[index]); }
        } else if (session.mode !== "cards" && choices[index]) { event.preventDefault(); choose(choices[index]); }
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  const learned = songs.filter(song => progress[song.id]?.reviews).length;
  const familiar = songs.filter(song => (progress[song.id]?.level ?? 0) >= 3).length;
  const due = songs.filter(song => progress[song.id]?.reviews && progress[song.id].due <= now).length;
  const weak = selectCards(songs, progress, "weak", now, songs.length).length;
  const available = selectCards(songs, progress, filter, now, songs.length).length;
  const mode = modes.find(item => item.id === session?.mode);
  const wrong = picked !== null && picked !== song?.id;
  const list = songs.filter(song => `${song.title} ${song.work} ${song.aliases.join(" ")}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()) &&
    (filter !== "starred" || progress[song.id]?.starred) &&
    (filter !== "weak" || selectCards([song], progress, "weak", now, 1).length));

  return <div className={"study-center" + (session ? " study-training" : "")}>
    {notice && <div className="study-notice" role="status">{notice}</div>}
    {!session ? <>
      <div className="study-heading"><h1>记忆训练</h1><BookOpen size={38} /></div>
      <div className="study-stats" aria-label="学习进度">
        <div><strong>{learned}<small> / {songs.length}</small></strong><span>已学习</span></div>
        <div><strong>{due}</strong><span>到期复习</span></div>
        <div><strong>{weak}</strong><span>还需巩固</span></div>
        <div><strong>{familiar}</strong><span>已熟悉</span></div>
      </div>
      <div className="study-settings">
        <label>本次曲目<select aria-label="训练曲目范围" value={filter} onChange={e => { setFilter(e.target.value as StudyFilter); setNotice(""); }}>
          {filters.map(item => <option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
        <label>每组数量<select aria-label="每组数量" value={limit} onChange={e => setLimit(Number(e.target.value))}>
          {[10, 20, 40].map(n => <option key={n} value={n}>{n} 首</option>)}</select></label>
        <label>挑战片段<select aria-label="挑战片段时长" value={clip} onChange={e => setClip(Number(e.target.value))}>
          {[3, 5, 10].map(n => <option key={n} value={n}>{n} 秒</option>)}</select></label>
        <label className="study-check"><input type="checkbox" checked={random} onChange={e => setRandom(e.target.checked)} />随机起点 0–10 秒</label>
      </div>
      <p className="study-pool">可练 <b>{available}</b> 首</p>
      <div className="study-modes">{modes.map(item => <button className="study-mode" key={item.id} onClick={() => begin(item.id)}>
        <item.icon size={24} /><h2>{item.title}</h2><p>{item.subtitle}</p><span className="study-mode-link">开始 →</span>
      </button>)}</div>
      <section className="study-library"><div className="study-library-heading"><h2>曲目清单与收藏</h2>
        <button className="secondary" onClick={() => setShowList(!showList)}>{showList ? "收起清单" : "展开清单"}</button></div>
        {showList && <dialog ref={libraryDialog} className="study-library-slot" aria-label="曲目清单" onCancel={() => setShowList(false)}><div className="study-library-heading"><h2>曲目清单</h2><button className="secondary" onClick={() => setShowList(false)}>关闭</button></div><input className="study-search" aria-label="搜索训练曲目" placeholder="搜索曲名、作品或别名" value={search} onChange={e => setSearch(e.target.value)} />
          <div className="study-song-list">{list.map(entry => <div className="study-song-row" key={entry.id}>
            <img src={assetUrl(entry.cover)} alt="" loading="lazy" width="36" height="52" />
            <div><strong>{entry.title}</strong><span>{entry.work}</span></div>
            <small>{!progress[entry.id]?.reviews ? "未学习" : progress[entry.id].due <= now ? "待复习" : progress[entry.id].level >= 3 ? "已熟悉" : "巩固中"}</small>
            <button className={"study-star " + (progress[entry.id]?.starred ? "is-starred" : "")} aria-label={`收藏 ${entry.title}`} aria-pressed={!!progress[entry.id]?.starred}
              onClick={() => toggleStar(entry.id)}><Star size={18} /></button>
          </div>)}</div>{!list.length && <p>没有符合条件的曲目。</p>}</dialog>}
      </section>
    </> : song ? <>
      <div className="study-session-bar"><button className="secondary" onClick={() => setSession(null)}><ChevronLeft size={16} />结束本组</button>
        <span>{mode?.title}</span><span>已练 {session.completed} 次 · 剩余 {session.queue.length} 张</span></div>
      <div className="study-question">
        <StudyAudio key={session.serial} path={song.audio!} seconds={session.seconds} offset={offset} autoPlay onPlayed={() => setPlayed(true)} />
      </div>
      {session.mode === "cards" ? <div className="study-recall-card">
        {revealed ? <><img src={assetUrl(song.cover)} alt={song.work} width="168" height="240" />
          <div className="study-recall-label"><strong>{song.title}</strong><span>{song.work} · {song.kind}</span></div></>
          : <button className="primary" disabled={!played} onClick={() => setRevealed(true)}>揭晓答案</button>}
      </div> : <div className="study-choices">{choices.map((id, index) => {
        const entry = byId.get(id)!;
        return <button key={id} className={"study-choice " + (revealed && id === song.id ? "is-correct " : "") + (revealed && id === picked && wrong ? "is-wrong" : "")}
          disabled={revealed || !played} onClick={() => choose(id)} aria-label={`选项 ${index + 1} ${entry.work}`}>
          <img src={assetUrl(entry.cover)} alt="" width="168" height="240" />
          <span className="study-choice-label">{revealed && id === song.id
            ? <><strong>{song.title}</strong><span>{entry.work}</span></>
            : <span><small>{index + 1}</small> {entry.work}</span>}</span>
          {revealed && (id === song.id || (id === picked && wrong)) && <b className={"study-choice-status" + (id !== song.id ? " is-wrong" : "")}>
            {id === song.id ? (wrong ? "正确答案" : "答对了") : "答错了"}</b>}</button>;
      })}</div>}
      <div className="study-ratings" style={{ visibility: revealed ? "visible" : "hidden" }} aria-hidden={!revealed}>
        {wrong ? <button className="study-rating again" disabled={!revealed} onClick={() => rate("again")}><b>继续</b></button> : <>
          <button className="study-rating again" disabled={!revealed} onClick={() => rate("again")}><b>忘了</b></button>
          <button className="study-rating hard" disabled={!revealed} onClick={() => rate("hard")}><b>模糊</b></button>
          <button className="study-rating good" disabled={!revealed} onClick={() => rate("good")}><b>记住了</b></button>
        </>}
        <button className={"study-star " + (progress[song.id]?.starred ? "is-starred" : "")} disabled={!revealed}
          onClick={() => toggleStar(song.id)} aria-label="收藏当前曲目" aria-pressed={!!progress[song.id]?.starred}><Star size={18} /></button>
      </div>
    </> : <section className="study-summary">
      <Check size={40} /><h1>这一组练完了</h1><p>{session.initial} 首曲目，共回忆 {session.completed} 次。</p>
      <div className="study-summary-score"><strong>{session.remembered}<small> / {session.completed}</small></strong><span>标记为“记住了”的次数</span></div>
      {session.missed.length > 0 ? <><h2>这些还需要巩固</h2><div className="study-missed">{session.missed.map(id => <span key={id}>{byId.get(id)!.title}</span>)}</div>
        <button className="primary" onClick={() => begin(session.mode, session.missed)}>再练本组薄弱曲目</button></> : <p>这一组全部记住了。下次到期时再回来复习。</p>}
      <button className="secondary" onClick={() => setSession(null)}>回到训练首页</button>
    </section>}
  </div>;
}
