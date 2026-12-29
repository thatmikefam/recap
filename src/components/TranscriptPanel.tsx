import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Segment, Speaker } from "../../shared/types";
import { clock, speakerColor, transcriptText } from "../lib/format";
import { Icon } from "./Icon";
import { useMeeting } from "./MeetingView";
import { useToast } from "./Toast";

export function TranscriptPanel({ busy }: { busy: boolean }) {
  const { m, patch, player, time } = useMeeting();
  const { copyText, toast } = useToast();
  const [find, setFind] = useState(false);
  const [follow, setFollow] = useState(true);
  const listRef = useRef<HTMLOListElement>(null);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of m.segments) c[s.speaker] = (c[s.speaker] || 0) + 1;
    return c;
  }, [m.segments]);

  const current = useMemo(() => {
    if (!player || !time) return -1;
    let lo = 0;
    let hi = m.segments.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (m.segments[mid].start <= time) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  }, [time, m.segments, player]);

  useEffect(() => {
    if (!follow || current < 0) return;
    const el = listRef.current?.children[current] as HTMLElement | undefined;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 120 || r.bottom > window.innerHeight - 80) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [current, follow]);

  const renameSpeaker = (id: string, name: string) => patch({ speakers: m.speakers.map((s) => (s.id === id ? { ...s, name } : s)) });

  const nextSpeakerId = () => {
    let n = m.speakers.length + 1;
    while (m.speakers.some((s) => s.id === `S${n}`)) n++;
    return `S${n}`;
  };

  const setSegSpeaker = (segId: string, value: string) => {
    let speakers = m.speakers;
    let target = value;
    if (value === "__new") {
      target = nextSpeakerId();
      speakers = [...speakers, { id: target, name: `Speaker ${speakers.length + 1}` }];
    }
    const segments = m.segments.map((s) => (s.id === segId ? { ...s, speaker: target } : s));
    patch({ segments, speakers: pruneSpeakers(speakers, segments) });
  };

  const setTurnSpeaker = (index: number, value: string) => {
    // Re-label this line and every following line from the same original speaker, until the speaker changes.
    const from = m.segments[index].speaker;
    let speakers = m.speakers;
    let target = value;
    if (value === "__new") {
      target = nextSpeakerId();
      speakers = [...speakers, { id: target, name: `Speaker ${speakers.length + 1}` }];
    }
    const segments = m.segments.slice();
    for (let i = index; i < segments.length && segments[i].speaker === from; i++) segments[i] = { ...segments[i], speaker: target };
    patch({ segments, speakers: pruneSpeakers(speakers, segments) });
  };

  const merge = (fromId: string, intoId: string) => {
    const segments = m.segments.map((s) => (s.speaker === fromId ? { ...s, speaker: intoId } : s));
    patch({ segments, speakers: pruneSpeakers(m.speakers, segments) });
    toast("Speakers merged");
  };

  const setText = (id: string, text: string) => patch({ segments: m.segments.map((s) => (s.id === id ? { ...s, text } : s)) });

  const joinUp = (i: number) => {
    if (i < 1) return;
    const prev = m.segments[i - 1];
    const cur = m.segments[i];
    const segments = m.segments.slice();
    segments.splice(i - 1, 2, { ...prev, end: cur.end, text: `${prev.text.trim()} ${cur.text.trim()}` });
    patch({ segments, speakers: pruneSpeakers(m.speakers, segments) });
  };

  const removeSeg = (i: number) => {
    const segments = m.segments.filter((_, k) => k !== i);
    patch({ segments, speakers: pruneSpeakers(m.speakers, segments) });
  };

  return (
    <section className="panel panel-transcript" aria-labelledby="h-transcript">
      <div className="panel-head">
        <h2 id="h-transcript">Transcript</h2>
        <div className="panel-tools">
          {player && (
            <label className="tool toggle">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow audio
            </label>
          )}
          <button className="tool" onClick={() => setFind(!find)} aria-expanded={find}>
            <Icon name="replace" size={16} /> Find and replace
          </button>
          <button className="tool" onClick={() => copyText(transcriptText(m), "Transcript")}>
            <Icon name="copy" size={16} /> Copy
          </button>
        </div>
      </div>

      {find && <FindReplace onClose={() => setFind(false)} />}

      {m.speakers.length > 0 && (
        <div className="speakers" aria-label="Speakers">
          {m.speakers.map((s) => (
            <div key={s.id} className="speaker-edit">
              <span className="sw" style={{ background: speakerColor(m.speakers, s.id) }} />
              <input value={s.name} aria-label={`Name for ${s.name}`} onChange={(e) => renameSpeaker(s.id, e.target.value)} onFocus={(e) => e.target.select()} />
              <span className="speaker-count">{counts[s.id] || 0}</span>
              {m.speakers.length > 1 && (
                <label className="merge" title="Merge into another speaker">
                  <Icon name="merge" size={15} />
                  <select value="" aria-label={`Merge ${s.name} into`} onChange={(e) => e.target.value && merge(s.id, e.target.value)}>
                    <option value="">Merge into</option>
                    {m.speakers
                      .filter((o) => o.id !== s.id)
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </div>
          ))}
        </div>
      )}

      {!m.segments.length && <p className="muted">{busy ? "Transcribing. Lines appear here when it's done." : "No transcript yet."}</p>}

      <ol className="segments" ref={listRef}>
        {m.segments.map((s, i) => (
          <Line
            key={s.id}
            s={s}
            index={i}
            speakers={m.speakers}
            sameAsPrev={i > 0 && m.segments[i - 1].speaker === s.speaker}
            playing={i === current}
            canSeek={!!player}
            onSeek={() => player?.seek(s.start)}
            onSpeaker={(v, turn) => (turn ? setTurnSpeaker(i, v) : setSegSpeaker(s.id, v))}
            onText={(t) => setText(s.id, t)}
            onJoin={() => joinUp(i)}
            onRemove={() => removeSeg(i)}
          />
        ))}
      </ol>
    </section>
  );
}

function pruneSpeakers(speakers: Speaker[], segments: Segment[]): Speaker[] {
  const used = new Set(segments.map((s) => s.speaker));
  const kept = speakers.filter((s) => used.has(s.id));
  return kept.length ? kept : speakers.slice(0, 1);
}

const Line = memo(function Line(props: {
  s: Segment;
  index: number;
  speakers: Speaker[];
  sameAsPrev: boolean;
  playing: boolean;
  canSeek: boolean;
  onSeek: () => void;
  onSpeaker: (v: string, wholeTurn: boolean) => void;
  onText: (t: string) => void;
  onJoin: () => void;
  onRemove: () => void;
}) {
  const { s, speakers, sameAsPrev, playing } = props;
  const ref = useRef<HTMLDivElement>(null);
  const name = speakers.find((x) => x.id === s.speaker)?.name || "Speaker";

  useEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== s.text) el.textContent = s.text;
  }, [s.text]);

  return (
    <li className={`seg ${sameAsPrev ? "cont" : ""} ${playing ? "playing" : ""}`}>
      <div className="seg-side">
        <label className="chip" style={{ ["--c" as string]: speakerColor(speakers, s.speaker) }} title="Change speaker">
          <span className="chip-name">{name}</span>
          <select
            value={s.speaker}
            aria-label={`Speaker for line at ${clock(s.start)}`}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("turn:")) props.onSpeaker(v.slice(5), true);
              else props.onSpeaker(v, false);
            }}
          >
            <optgroup label="This line">
              {speakers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
              <option value="__new">New speaker</option>
            </optgroup>
            <optgroup label="This line and the rest of the turn">
              {speakers
                .filter((x) => x.id !== s.speaker)
                .map((x) => (
                  <option key={x.id} value={`turn:${x.id}`}>
                    {x.name}
                  </option>
                ))}
              <option value="turn:__new">New speaker</option>
            </optgroup>
          </select>
        </label>
        <button className="ts" onClick={props.onSeek} disabled={!props.canSeek} title={props.canSeek ? "Play from here" : undefined}>
          {clock(s.start)}
        </button>
      </div>
      <div
        ref={ref}
        className="seg-text"
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck
        onBlur={(e) => {
          const t = (e.currentTarget.textContent || "").replace(/\s+/g, " ").trim();
          if (t !== s.text) props.onText(t);
        }}
      />
      <div className="seg-tools">
        {props.index > 0 && (
          <button className="icon-btn subtle" title="Join with the line above" aria-label="Join with the line above" onClick={props.onJoin}>
            <Icon name="joinup" size={15} />
          </button>
        )}
        <button className="icon-btn subtle" title="Delete line" aria-label="Delete line" onClick={props.onRemove}>
          <Icon name="x" size={15} />
        </button>
      </div>
    </li>
  );
});

function FindReplace({ onClose }: { onClose: () => void }) {
  const { m, patch } = useMeeting();
  const { toast } = useToast();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const re = useMemo(() => (a ? new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi") : null), [a]);
  const count = useMemo(() => {
    if (!re) return 0;
    let n = 0;
    for (const s of m.segments) n += (s.text.match(re) || []).length;
    return n + (m.summary.match(re) || []).length + m.actions.reduce((k, x) => k + (x.text.match(re) || []).length, 0);
  }, [re, m.segments, m.summary, m.actions]);

  const run = () => {
    if (!re || !count) return;
    patch({
      segments: m.segments.map((s) => ({ ...s, text: s.text.replace(re, b) })),
      summary: m.summary.replace(re, b),
      actions: m.actions.map((x) => ({ ...x, text: x.text.replace(re, b) })),
    });
    toast(`Replaced ${count}`);
    setA("");
  };

  return (
    <div className="find">
      <input autoFocus placeholder="Find (for example a misheard name)" value={a} onChange={(e) => setA(e.target.value)} />
      <input placeholder="Replace with" value={b} onChange={(e) => setB(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} />
      <span className="muted small">{a ? `${count} found` : "Also updates the summary and action items"}</span>
      <button className="btn btn-sm" disabled={!count} onClick={run}>
        Replace all
      </button>
      <button className="icon-btn" aria-label="Close find and replace" onClick={onClose}>
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}
