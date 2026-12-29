import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { NEURONS_PER_MIN, SUMMARY_NEURONS_PER_MIN, type MeetingListItem } from "../../shared/types";
import { go, useApp, type Route } from "../App";
import { api } from "../lib/api";
import { day, minutes, timeOfDay } from "../lib/format";
import { jobStore } from "../lib/process";
import { Icon } from "./Icon";
import { InstallButton } from "./Install";
import { ShareSetup } from "./ShareSetup";

export function Sidebar({ route }: { route: Route }) {
  const { list, openNew, usage } = useApp();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<MeetingListItem[] | null>(null);
  const [share, setShare] = useState(false);
  useSyncExternalStore(jobStore.subscribe, () => jobStore.all().map((j) => j.step + j.progress).join());

  useEffect(() => {
    if (!q.trim()) return setResults(null);
    const t = setTimeout(() => api.list(q).then(setResults).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [q]);

  const items = results ?? list;
  const groups = useMemo(() => {
    const g: { label: string; items: MeetingListItem[] }[] = [];
    for (const m of items) {
      const label = day(m.created_at);
      if (g[g.length - 1]?.label === label) g[g.length - 1].items.push(m);
      else g.push({ label, items: [m] });
    }
    return g;
  }, [items]);

  const openTodos = list.reduce((n, m) => n + (m.open_actions || 0), 0);
  const activeId = route.name === "meeting" ? route.id : null;

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <div className="brand">
          <span className="brand-dot" />
          Recap
        </div>
        <div className="new-row">
          <button className="btn btn-record" onClick={() => openNew("record")}>
            <span className="rec-dot" /> Record
          </button>
          <button className="btn" onClick={() => openNew("upload")}>
            <Icon name="upload" /> Upload
          </button>
        </div>
        <label className="search">
          <Icon name="search" size={16} />
          <input placeholder="Search notes and transcripts" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button className="icon-btn" aria-label="Clear search" onClick={() => setQ("")}>
              <Icon name="x" size={14} />
            </button>
          )}
        </label>
        <button className={`nav-row ${route.name === "todos" ? "active" : ""}`} onClick={() => go("/todos")}>
          <Icon name="list" size={17} />
          <span>Action items</span>
          {openTodos > 0 && <span className="count">{openTodos}</span>}
        </button>
      </div>

      <nav className="list" aria-label="Recordings">
        {!items.length && <p className="list-empty">{q ? `Nothing matches "${q}".` : "Your recordings show up here."}</p>}
        {groups.map((g) => (
          <section key={g.label}>
            <h3 className="list-day">{g.label}</h3>
            {g.items.map((m) => (
              <Row key={m.id} m={m} active={m.id === activeId} />
            ))}
          </section>
        ))}
      </nav>

      <footer className="sidebar-foot">
        {usage && <UsageMeter neurons={usage.neurons} limit={usage.limit} />}
        <div className="foot-actions">
          <InstallButton />
          <button className="link-btn" onClick={() => setShare(true)}>
            Share from Voice Memos
          </button>
          <button
            className="link-btn"
            onClick={async () => {
              await api.logout();
              location.reload();
            }}
          >
            Sign out
          </button>
        </div>
      </footer>
      {share && <ShareSetup onClose={() => setShare(false)} />}
    </aside>
  );
}

function Row({ m, active }: { m: MeetingListItem; active: boolean }) {
  const job = jobStore.get(m.id);
  const working = job && job.step !== "done" && job.step !== "error";
  const status =
    working || (m.status !== "ready" && m.status !== "error" && Date.now() - m.updated_at < 5 * 60_000)
      ? "Processing"
      : m.status === "error"
        ? "Needs attention"
        : m.status === "transcribing" || m.status === "summarizing" || m.status === "processing"
          ? "Unfinished"
          : "";
  return (
    <button className={`row ${active ? "active" : ""}`} onClick={() => go(`/m/${m.id}`)}>
      <span className="row-title">{m.title}</span>
      <span className="row-meta">
        <span>{timeOfDay(m.created_at)}</span>
        {m.duration > 0 && <span>{minutes(m.duration)}</span>}
        {m.open_actions > 0 && <span>{m.open_actions} to do</span>}
        {status && <span className={`row-status ${m.status === "error" ? "bad" : ""}`}>{status}</span>}
      </span>
      {m.preview && !working && <span className="row-preview">{m.preview}</span>}
      {working && (
        <span className="row-progress">
          <span style={{ width: `${Math.round(stepShare(job!.step, job!.progress) * 100)}%` }} />
        </span>
      )}
    </button>
  );
}

export function stepShare(step: string, p: number): number {
  const order = ["preparing", "transcribing", "speakers", "summary", "done"];
  const weights = [0.15, 0.55, 0.1, 0.2];
  const i = order.indexOf(step);
  if (i < 0) return 0;
  return weights.slice(0, i).reduce((a, b) => a + b, 0) + (weights[i] || 0) * Math.min(1, p);
}

function UsageMeter({ neurons, limit }: { neurons: number; limit: number }) {
  const left = Math.max(0, limit - neurons);
  const pct = Math.min(100, (neurons / limit) * 100);
  const w = left / (NEURONS_PER_MIN.whisper + SUMMARY_NEURONS_PER_MIN);
  const d = left / (NEURONS_PER_MIN.deepgram + SUMMARY_NEURONS_PER_MIN);
  return (
    <div className="usage" title="Estimate. Cloudflare's dashboard has the exact number. Resets at 00:00 UTC (7pm Eastern).">
      <div className="usage-bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <p>
        {left > 0
          ? `Free today: about ${minutes(w * 60)} with Whisper, or ${minutes(d * 60)} with Deepgram`
          : "Today's free AI is used. Extra use bills to your Cloudflare plan at cents per hour."}
      </p>
    </div>
  );
}
