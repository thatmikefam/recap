import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TEMPLATES, type Meeting } from "../../shared/types";
import { go, useApp } from "../App";
import { api } from "../lib/api";
import { download, everythingText, minutes, stamp, summaryText, transcriptText } from "../lib/format";
import { localAudio } from "../lib/local";
import { jobStore, retry } from "../lib/process";
import { ActionsPanel } from "./ActionsPanel";
import { Icon } from "./Icon";
import { Player, type PlayerApi } from "./Player";
import { stepShare } from "./Sidebar";
import { SummaryPanel } from "./SummaryPanel";
import { useToast } from "./Toast";
import { TranscriptPanel } from "./TranscriptPanel";

export type Patch = Partial<Meeting>;
export interface MeetingCtx {
  m: Meeting;
  patch: (p: Patch) => void;
  replace: (m: Meeting) => void;
  player: PlayerApi | null;
  time: number;
}
const Ctx = createContext<MeetingCtx>(null as unknown as MeetingCtx);
export const useMeeting = () => useContext(Ctx);

function useSaved(id: string) {
  const [m, setM] = useState<Meeting | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<Patch>({});
  const timer = useRef<number | undefined>(undefined);
  const { refresh } = useApp();

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const p = pending.current;
    pending.current = {};
    if (!Object.keys(p).length) return;
    try {
      await api.update(id, p);
      refresh();
    } catch (e) {
      pending.current = { ...p, ...pending.current };
      setError((e as Error).message);
    }
  }, [id, refresh]);

  const patch = useCallback(
    (p: Patch) => {
      setM((cur) => (cur ? { ...cur, ...p } : cur));
      pending.current = { ...pending.current, ...p };
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 700);
    },
    [flush],
  );

  const load = useCallback(async () => {
    try {
      const fresh = await api.get(id);
      if (!Object.keys(pending.current).length) setM(fresh);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    load();
    const hide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      flush();
    };
  }, [load, flush]);

  return { m, setM, patch, flush, load, error };
}

export function MeetingView({ id }: { id: string }) {
  const { m, setM, patch, flush, load, error } = useSaved(id);
  const { refresh, refreshUsage, session, usage } = useApp();
  const { copyText, toast } = useToast();
  const job = useSyncExternalStore(jobStore.subscribe, () => jobStore.get(id));
  const [tab, setTab] = useState<"summary" | "actions" | "transcript">("summary");
  const [menu, setMenu] = useState(false);
  const [regen, setRegen] = useState(false);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [player, setPlayer] = useState<PlayerApi | null>(null);
  const [time, setTime] = useState(0);
  const [busy, setBusy] = useState("");

  // Reload when the pipeline moves to a new step, and poll while another device is processing.
  const step = job?.step;
  useEffect(() => {
    if (step === "speakers" || step === "summary" || step === "done" || step === "error") load();
    if (step === "done") {
      refresh();
      refreshUsage();
    }
  }, [step, load, refresh, refreshUsage]);
  useEffect(() => {
    if (job || !m || m.status === "ready" || m.status === "error") return;
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [job, m, load]);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    (async () => {
      const local = await localAudio.get(id);
      if (cancelled) return;
      if (local) {
        url = URL.createObjectURL(local);
        setAudioSrc(url);
      } else if (m?.has_audio && session.cloudAudio) setAudioSrc(api.audioUrl(id));
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, m?.has_audio, session.cloudAudio]);

  if (error && !m) return <div className="pad muted">{error}</div>;
  if (!m) return <div className="pad muted">Loading</div>;

  const working = job && job.step !== "done" && job.step !== "error";
  const inFlight = m.status === "transcribing" || m.status === "summarizing" || m.status === "processing";
  // Another device or the cloud is working on it if it changed in the last few minutes.
  const elsewhere = !working && inFlight && Date.now() - m.updated_at < 5 * 60_000;
  const unfinished = !working && !elsewhere && (inFlight || m.status === "error");

  const runAI = async (label: string, fn: () => Promise<Meeting>) => {
    await flush();
    setBusy(label);
    try {
      setM(await fn());
      refresh();
      refreshUsage();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy("");
    }
  };

  const doRetry = async (engine: "auto" | "deepgram" = "auto") => {
    try {
      if (!(await localAudio.get(id)) && m.has_audio && session.cloudAudio) {
        setM(await api.reprocess(id, engine === "deepgram" ? "deepgram" : undefined));
        return;
      }
      await retry(id, { title: m.title, template: m.template, engine, speakers: 0, vocab: m.vocab, cloudAudio: !!session.cloudAudio }, usage);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const remove = async () => {
    if (!confirm(`Delete "${m.title}"? This can't be undone.`)) return;
    await api.remove(id);
    await localAudio.remove(id);
    await refresh();
    go("/");
  };

  return (
    <Ctx.Provider value={{ m, patch, replace: setM, player, time }}>
      <article className="meeting">
        <header className="m-head">
          <button className="icon-btn back" aria-label="All recordings" onClick={() => go("/")}>
            <Icon name="back" />
          </button>
          <div className="m-title-wrap">
            <input className="m-title" value={m.title} aria-label="Title" onChange={(e) => patch({ title: e.target.value })} />
            <p className="m-meta">
              <span>{stamp(m.created_at)}</span>
              {m.duration > 0 && <span>{minutes(m.duration)}</span>}
              {m.speakers.length > 0 && <span>{m.speakers.length === 1 ? "1 speaker" : `${m.speakers.length} speakers`}</span>}
              <span>{m.engine === "deepgram" ? "Deepgram" : "Whisper"}</span>
            </p>
          </div>
          <div className="m-actions">
            <button className="btn btn-sm hide-narrow" onClick={() => copyText(summaryText(m), "Summary")}>
              <Icon name="copy" size={16} /> Copy summary
            </button>
            <button className="btn btn-sm hide-narrow" onClick={() => copyText(transcriptText(m), "Transcript")}>
              <Icon name="copy" size={16} /> Copy transcript
            </button>
            <div className="menu-wrap">
              <button className="icon-btn" aria-label="More" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                <Icon name="more" />
              </button>
              {menu && (
                <div className="menu" onClick={() => setMenu(false)}>
                  <button onClick={() => copyText(everythingText(m), "Summary, action items and transcript")}>
                    <Icon name="copy" size={16} /> Copy everything for Claude
                  </button>
                  <button onClick={() => download(m.title, everythingText(m))}>
                    <Icon name="download" size={16} /> Download as Markdown
                  </button>
                  <hr />
                  <button disabled={!m.segments.length} onClick={() => setRegen(true)}>
                    <Icon name="refresh" size={16} /> Rewrite summary
                  </button>
                  <button disabled={!m.segments.length} onClick={() => runAI("Guessing speakers", () => api.guessSpeakers(id, 0))}>
                    <Icon name="users" size={16} /> Guess speakers again
                  </button>
                  <button onClick={() => doRetry("deepgram")}>
                    <Icon name="users" size={16} /> Redo with Deepgram (best speakers)
                  </button>
                  <button onClick={() => doRetry()}>
                    <Icon name="refresh" size={16} /> Transcribe again
                  </button>
                  <hr />
                  <button className="danger" onClick={remove}>
                    <Icon name="trash" size={16} /> Delete recording
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {working && <Progress step={job!.step} progress={job!.progress} engine={job!.engine} />}
        {elsewhere && (
          <div className="progress-card" role="status">
            <div className="progress-text">
              <strong>Processing in the cloud</strong>
              <span className="muted">You can close Recap. This page updates by itself.</span>
            </div>
            <div className="progress-bar indeterminate">
              <span />
            </div>
          </div>
        )}
        {job?.step === "error" && <Problem message={job.message || "Processing stopped."} onRetry={() => doRetry()} />}
        {!job && unfinished && (
          <Problem
            message={m.error || (m.segments.length ? "The summary didn't finish." : "This recording didn't finish processing. Keep Recap open while it works.")}
            onRetry={m.segments.length ? () => runAI("Writing summary", () => api.summarize(id)) : () => doRetry()}
            retryLabel={m.segments.length ? "Write summary" : "Try again"}
          />
        )}
        {busy && <div className="busy-line">{busy}</div>}

        {audioSrc && <Player src={audioSrc} duration={m.duration} onReady={setPlayer} onTime={setTime} />}

        <div className="tabs" role="tablist">
          {(
            [
              ["summary", "Summary"],
              ["actions", `Action items${m.actions.filter((a) => !a.done).length ? ` (${m.actions.filter((a) => !a.done).length})` : ""}`],
              ["transcript", "Transcript"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>

        <div className={`m-body tab-${tab}`}>
          <div className="col-read">
            <SummaryPanel onRewrite={() => setRegen(true)} busy={!!working} />
            <ActionsPanel onFind={() => runAI("Finding action items", () => api.findActions(id))} />
          </div>
          <div className="col-transcript">
            <TranscriptPanel busy={!!working} />
          </div>
        </div>

        <div className="copy-bar">
          <button className="btn" onClick={() => copyText(summaryText(m), "Summary")}>
            <Icon name="copy" size={16} /> Summary
          </button>
          <button className="btn" onClick={() => copyText(transcriptText(m), "Transcript")}>
            <Icon name="copy" size={16} /> Transcript
          </button>
          <button className="btn" onClick={() => copyText(everythingText(m), "Everything")}>
            <Icon name="copy" size={16} /> Both
          </button>
        </div>

        {regen && (
          <Rewrite
            template={m.template}
            onClose={() => setRegen(false)}
            onRun={(template, instructions) => {
              setRegen(false);
              runAI("Rewriting the summary", () => api.summarize(id, template, instructions));
            }}
          />
        )}
      </article>
    </Ctx.Provider>
  );
}

const STEP_TEXT: Record<string, string> = {
  preparing: "Preparing audio",
  uploading: "Uploading",
  transcribing: "Transcribing",
  speakers: "Working out who said what",
  summary: "Writing the summary and action items",
};

function Progress({ step, progress, engine }: { step: string; progress: number; engine: string }) {
  return (
    <div className="progress-card" role="status">
      <div className="progress-text">
        <strong>{STEP_TEXT[step] || "Working"}</strong>
        <span className="muted">{engine === "deepgram" ? "Deepgram" : "Whisper"}. Keep Recap open until this finishes.</span>
      </div>
      <div className="progress-bar">
        <span style={{ width: `${Math.max(4, stepShare(step, progress) * 100)}%` }} />
      </div>
    </div>
  );
}

function Problem({ message, onRetry, retryLabel = "Try again" }: { message: string; onRetry: () => void; retryLabel?: string }) {
  return (
    <div className="problem" role="alert">
      <p>{message}</p>
      <button className="btn btn-sm" onClick={onRetry}>
        {retryLabel}
      </button>
    </div>
  );
}

function Rewrite({ template, onClose, onRun }: { template: string; onClose: () => void; onRun: (t: string, i: string) => void }) {
  const [t, setT] = useState(template || "general");
  const [ins, setIns] = useState("");
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet sheet-sm" role="dialog" aria-modal="true" aria-labelledby="rw-title">
        <header className="sheet-head">
          <h2 id="rw-title">Rewrite summary</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>
        <div className="form">
          <label className="field">
            <span>Notes style</span>
            <select value={t} onChange={(e) => setT(e.target.value)}>
              {TEMPLATES.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}: {x.hint}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Anything to focus on (optional)</span>
            <textarea rows={3} placeholder="Shorter. Focus on pricing. Write it as an email recap to the client." value={ins} onChange={(e) => setIns(e.target.value)} />
          </label>
          <p className="muted small">Uses your current transcript and speaker names. Action items you added or checked off stay.</p>
        </div>
        <footer className="sheet-foot">
          <button className="btn btn-primary btn-block" onClick={() => onRun(t, ins)}>
            Rewrite
          </button>
        </footer>
      </div>
    </div>
  );
}
