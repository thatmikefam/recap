import type { Meeting, Segment, Speaker } from "../../shared/types";

export function clock(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function minutes(seconds: number): string {
  const m = Math.round((seconds || 0) / 60);
  if (m < 1) return "under 1 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
}

export function day(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (same(d, now)) return "Today";
  if (same(d, yest)) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

export function stamp(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export function timeOfDay(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

const nameMap = (speakers: Speaker[]) => new Map(speakers.map((s) => [s.id, s.name]));

/** Consecutive lines from the same person become one paragraph, which reads far better when pasted. */
export function transcriptText(m: Pick<Meeting, "segments" | "speakers">, withTimes = true): string {
  const names = nameMap(m.speakers);
  const out: string[] = [];
  let last: { speaker: string; start: number; text: string[] } | null = null;
  const push = () => {
    if (!last) return;
    const who = names.get(last.speaker) || "Speaker";
    out.push(`${withTimes ? `[${clock(last.start)}] ` : ""}${who}: ${last.text.join(" ")}`);
  };
  for (const s of m.segments as Segment[]) {
    if (last && last.speaker === s.speaker) last.text.push(s.text.trim());
    else {
      push();
      last = { speaker: s.speaker, start: s.start, text: [s.text.trim()] };
    }
  }
  push();
  return out.join("\n\n");
}

export function actionsText(m: Pick<Meeting, "actions">, includeDone = true): string {
  return m.actions
    .filter((a) => includeDone || !a.done)
    .map((a) => {
      const meta = [a.owner, a.due && `due ${a.due}`].filter(Boolean).join(", ");
      return `- [${a.done ? "x" : " "}] ${a.text}${meta ? ` (${meta})` : ""}`;
    })
    .join("\n");
}

export function summaryText(m: Meeting): string {
  const parts = [`# ${m.title}`, `${stamp(m.created_at)}, ${minutes(m.duration)}`];
  const people = m.speakers.map((s) => s.name).join(", ");
  if (people) parts.push(`People: ${people}`);
  if (m.summary.trim()) parts.push(m.summary.trim());
  if (m.actions.length) parts.push(`## Action items\n${actionsText(m)}`);
  if (m.notes.trim()) parts.push(`## My notes\n${m.notes.trim()}`);
  return parts.join("\n\n");
}

export function everythingText(m: Meeting): string {
  return `${summaryText(m)}\n\n## Transcript\n\n${transcriptText(m)}`;
}

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  a.download = name.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim().slice(0, 80) + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const SPEAKER_COLORS = ["#2F6F8F", "#9A5B2E", "#5B7F3A", "#7A4E8C", "#A23E5A", "#3F7F74", "#7D6B2A", "#4D5C9E"];
export function speakerColor(speakers: Speaker[], id: string): string {
  const i = speakers.findIndex((s) => s.id === id);
  return SPEAKER_COLORS[(i < 0 ? 0 : i) % SPEAKER_COLORS.length];
}
