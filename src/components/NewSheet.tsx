import { useEffect, useRef, useState } from "react";
import { NEURONS_PER_MIN, SUMMARY_NEURONS_PER_MIN, TEMPLATES, USD_PER_NEURON, type EngineChoice } from "../../shared/types";
import { go, useApp } from "../App";
import { probeDuration, Recorder } from "../lib/audio";
import { clock, minutes } from "../lib/format";
import { chooseEngine, startFromFile, startFromRecording, type Options } from "../lib/process";
import { Icon } from "./Icon";
import { useToast } from "./Toast";

const PREFS = "recap:prefs";
type Prefs = Pick<Options, "template" | "engine" | "speakers" | "vocab">;
const loadPrefs = (): Prefs => {
  try {
    return { template: "general", engine: "deepgram", speakers: 0, vocab: "", ...JSON.parse(localStorage.getItem(PREFS) || "{}") };
  } catch {
    return { template: "general", engine: "deepgram", speakers: 0, vocab: "" };
  }
};

export function NewSheet({ mode, onClose }: { mode: "record" | "upload"; onClose: () => void }) {
  const { session, usage, refresh, refreshUsage } = useApp();
  const { toast } = useToast();
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileSeconds, setFileSeconds] = useState(0);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const update = (p: Partial<Prefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    localStorage.setItem(PREFS, JSON.stringify(next));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !recording && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recording, onClose]);

  const pick = async (f: File | undefined | null) => {
    if (!f) return;
    setFile(f);
    setFileSeconds(await probeDuration(f));
  };

  const opts = (): Options => ({ ...prefs, title: title.trim(), cloudAudio: !!session.cloudAudio });

  const startUpload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const id = await startFromFile(file, opts(), usage);
      await refresh();
      go(`/m/${id}`);
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(false);
    }
  };

  if (recording)
    return (
      <RecorderScreen
        onCancel={() => setRecording(false)}
        onDone={async (rec) => {
          try {
            const id = await startFromRecording(rec, opts(), usage);
            await refresh();
            go(`/m/${id}`);
            onClose();
            setTimeout(refreshUsage, 4000);
          } catch (e) {
            toast((e as Error).message, "error");
            setRecording(false);
          }
        }}
      />
    );

  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <header className="sheet-head">
          <h2 id="sheet-title">{mode === "record" ? "New recording" : "Upload a recording"}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>

        {mode === "upload" && (
          <div
            className={`drop ${file ? "drop-filled" : ""}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pick(e.dataTransfer.files[0]);
            }}
            onClick={() => inputRef.current?.click()}
          >
            <input ref={inputRef} type="file" accept="audio/*,video/*,.m4a,.mp3,.wav,.mp4,.mov,.webm,.ogg,.aac,.flac" hidden onChange={(e) => pick(e.target.files?.[0])} />
            {file ? (
              <>
                <strong>{file.name}</strong>
                <span className="muted">
                  {(file.size / 1048576).toFixed(1)} MB{fileSeconds ? `, ${minutes(fileSeconds)}` : ""}. Tap to choose another.
                </span>
              </>
            ) : (
              <>
                <Icon name="upload" size={22} />
                <strong>Choose an audio or video file</strong>
                <span className="muted">Voice Memos, Zoom exports, MP3, M4A, WAV, MP4. Or drop it here.</span>
              </>
            )}
          </div>
        )}

        <div className="form">
          <label className="field">
            <span>Title</span>
            <input placeholder="Leave blank and the AI names it" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>

          <div className="field-row">
            <label className="field">
              <span>Notes style</span>
              <select value={prefs.template} onChange={(e) => update({ template: e.target.value })}>
                {TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>People talking</span>
              <select value={prefs.speakers} onChange={(e) => update({ speakers: Number(e.target.value) })}>
                <option value={0}>Work it out</option>
                <option value={1}>Just me</option>
                {[2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <fieldset className="engine">
            <legend>Transcription</legend>
            {(
              [
                ["deepgram", "Deepgram", "Hears who's talking. About 20 free minutes a day, then about $0.31 an hour"],
                ["auto", "Auto, free first", "Deepgram while today's free allowance covers it, then Whisper"],
                ["whisper", "Whisper", "About 3 free hours a day. Can't hear voices apart, so speakers are guesses"],
              ] as [EngineChoice, string, string][]
            ).map(([v, name, hint]) => (
              <label key={v} className={`engine-opt ${prefs.engine === v ? "on" : ""}`}>
                <input type="radio" name="engine" value={v} checked={prefs.engine === v} onChange={() => update({ engine: v })} />
                <span className="engine-name">{name}</span>
                <span className="engine-hint">{hint}</span>
              </label>
            ))}
          </fieldset>

          <label className="field">
            <span>Names and words to get right</span>
            <input placeholder="Acme Co, Springfield, Jordan Lee" value={prefs.vocab} onChange={(e) => update({ vocab: e.target.value })} />
          </label>

          {mode === "upload" && fileSeconds > 0 && <Estimate seconds={fileSeconds} engine={prefs.engine} />}
        </div>

        <footer className="sheet-foot">
          {mode === "record" ? (
            <button className="btn btn-record btn-lg btn-block" onClick={() => setRecording(true)}>
              <span className="rec-dot" /> Start recording
            </button>
          ) : (
            <button className="btn btn-primary btn-lg btn-block" disabled={!file || busy} onClick={startUpload}>
              {busy ? "Starting" : "Transcribe"}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function Estimate({ seconds, engine }: { seconds: number; engine: EngineChoice }) {
  const { usage } = useApp();
  const chosen = chooseEngine(engine, seconds, usage);
  const need = (seconds / 60) * (NEURONS_PER_MIN[chosen] + SUMMARY_NEURONS_PER_MIN);
  const left = usage ? Math.max(0, usage.limit - usage.neurons) : 0;
  const over = Math.max(0, need - left);
  const usd = over * USD_PER_NEURON;
  return (
    <p className="estimate">
      Uses {chosen === "deepgram" ? "Deepgram" : "Whisper"}.{" "}
      {over <= 0 ? "Covered by today's free allowance." : `About $${usd < 0.01 ? "0.01" : usd.toFixed(2)} beyond today's free allowance.`}
    </p>
  );
}

function RecorderScreen({ onCancel, onDone }: { onCancel: () => void; onDone: (rec: Awaited<ReturnType<Recorder["stop"]>>) => void }) {
  const rec = useRef<Recorder | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const levels = useRef<number[]>([]);
  const [seconds, setSeconds] = useState(0);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    const r = new Recorder();
    rec.current = r;
    r.onLevel = (l) => levels.current.push(l);
    r.start().catch((e) => setError(e?.name === "NotAllowedError" ? "Recap needs microphone access. Allow it in your browser settings and try again." : String(e?.message || e)));
    let raf = 0;
    const draw = () => {
      setSeconds(r.seconds);
      const c = canvas.current;
      if (c) {
        const dpr = window.devicePixelRatio || 1;
        const w = c.clientWidth;
        const h = c.clientHeight;
        if (c.width !== w * dpr) {
          c.width = w * dpr;
          c.height = h * dpr;
        }
        const g = c.getContext("2d")!;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const styles = getComputedStyle(c);
        const bar = 3;
        const gap = 3;
        const n = Math.floor(w / (bar + gap));
        const data = levels.current.slice(-n);
        // Time ticks every 10 s scroll with the tape (4 level frames per second).
        g.fillStyle = styles.getPropertyValue("--line");
        const total = levels.current.length;
        for (let k = 0; k < n; k++) {
          const frame = total - n + k;
          if (frame > 0 && frame % 40 === 0) g.fillRect(k * (bar + gap), h - 8, 1, 8);
        }
        g.fillStyle = styles.getPropertyValue(r.paused ? "--muted" : "--ink");
        data.forEach((l, k) => {
          const v = Math.max(2, Math.min(1, Math.sqrt(l) * 1.4) * (h - 24));
          g.fillRect(k * (bar + gap) + (n - data.length) * (bar + gap), (h - 8 - v) / 2, bar, v);
        });
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    const beforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("beforeunload", beforeUnload);
      if (rec.current === r && !stopping) r.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stop = async () => {
    if (!rec.current) return;
    setStopping(true);
    const r = rec.current;
    rec.current = null;
    const out = await r.stop();
    if (out.duration < 1) {
      setError("That was too short to transcribe.");
      setStopping(false);
      return;
    }
    onDone(out);
  };

  return (
    <div className="recorder">
      <div className="recorder-top">
        <button
          className="link-btn"
          onClick={() => {
            if (seconds < 5 || confirm("Discard this recording?")) {
              rec.current?.cancel();
              rec.current = null;
              onCancel();
            }
          }}
        >
          Discard
        </button>
        <span className={`live ${paused ? "is-paused" : ""}`}>
          <span className="rec-dot" /> {paused ? "Paused" : "Recording"}
        </span>
      </div>

      <div className="recorder-time" aria-live="off">
        {clock(seconds)}
      </div>
      <canvas ref={canvas} className="tape" aria-hidden="true" />

      {error ? (
        <p className="error-text center">{error}</p>
      ) : (
        <p className="muted center recorder-note">Keep this screen open. On a phone, locking the screen or switching apps can stop the mic.</p>
      )}

      <div className="recorder-controls">
        <button
          className="btn btn-lg"
          disabled={!!error || stopping}
          onClick={() => {
            rec.current?.pause(!paused);
            setPaused(!paused);
          }}
        >
          <Icon name={paused ? "mic" : "pause"} /> {paused ? "Resume" : "Pause"}
        </button>
        <button className="btn btn-primary btn-lg" disabled={!!error || stopping || seconds < 1} onClick={stop}>
          <Icon name="stop" /> {stopping ? "Saving" : "Stop and transcribe"}
        </button>
      </div>
    </div>
  );
}
