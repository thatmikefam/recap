// Prompts and parsers. Template sections adapted from Meetily (MIT).
import type { ActionItem, Meeting } from "../shared/types";

const SECTIONS: Record<string, string> = {
  general: `## Overview
2 to 4 sentences: what this was and the outcome.
## Key points
Bullets of the most important things said, with numbers, names and specifics kept.
## Decisions
Bullets. Write "None recorded" if there were none.
## Open questions
Bullets of anything left unresolved. Omit the section if there are none.`,
  client: `## Overview
2 to 4 sentences: who the client is, why they met, where it landed.
## Their goals
## Pain points and context
## Objections or concerns
## What we promised
Bullets of every commitment, with owner and timing if said.
## Pricing and terms discussed
Omit if not discussed.`,
  interview: `## Overview
Who was interviewed, for what, and the overall read.
## Answers worth remembering
Bullets, each tied to the question it answered.
## Strengths
## Concerns or gaps
## Follow-ups`,
  one_on_one: `## Overview
## Updates
## Blockers
## Feedback given or received
## Follow-ups`,
  brainstorm: `## Overview
## Ideas by theme
Group ideas under ### sub-headings by theme. Keep the specifics.
## Favorites
Ideas the group clearly liked most.
## Open questions`,
  lecture: `## Overview
## Main ideas
Bullets, in the order they came up.
## Worth quoting
Short exact lines from the transcript, with the speaker. At most 5.
## Takeaways`,
};

const fmt = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(sec).padStart(2, "0")}`;
};

export function transcriptForLLM(m: Meeting): string {
  const names = new Map(m.speakers.map((s) => [s.id, s.name]));
  return m.segments.map((s) => `[${fmt(s.start)}] ${names.get(s.speaker) || "Speaker"}: ${s.text}`).join("\n");
}

const STYLE = `Writing rules: plain, direct English. Keep real names, numbers, dates, prices and places exactly as said. Never use em dashes or en dashes; use commas, colons, periods or parentheses. No filler like "The meeting discussed". Do not invent anything that is not in the transcript.`;

export function summaryPrompt(m: Meeting, template: string, extra: string) {
  const sections = SECTIONS[template] || SECTIONS.general;
  const people = m.speakers.map((s) => s.name).join(", ") || "unknown";
  const oneVoice = new Set(m.segments.map((s) => s.speaker)).size < 2;
  const system = `You turn meeting and conversation transcripts into notes for one busy reader who will act on them. ${STYLE}

How to read the transcript:
- It is a live conversation, not a document. Work out what each person actually meant, not just the literal words. People think out loud, joke, exaggerate, interrupt and change their minds.
- Keep these apart: what was decided or agreed, what someone proposed or floated, what was a hypothetical, an example, a joke or sarcasm, and what was background or a story. Only real decisions go under Decisions. Only real commitments become action items.
- Where people change their minds, report where they landed, not every step.
- Say who said or wants what when it matters (each side's position, who committed to what).${
    oneVoice
      ? `
- The transcript has no reliable speaker labels: everything is marked as one speaker even though several people talked. Use context (questions and answers, names, "I" versus "you") to tell people apart. Refer to them by name when a name is used, otherwise by role ("the client", "the owner"). Never treat the whole conversation as one person's views.`
      : ""
  }
- Ignore filler, small talk and transcription glitches unless they change the meaning.

Reply in exactly this format and nothing else:
TITLE: <a specific title, at most 8 words, no quotes>
---SUMMARY---
<markdown notes using these sections in order>
${sections}
---ACTIONS---
<one action item per line as: - task | owner | due | timestamp>
Use the speaker's name as owner if clear, else leave it blank. Due only if a time was said (for example "Friday"), else blank. Timestamp is the [m:ss] where it was agreed, else blank. If there are no action items write: - none`;
  const user = `Speakers: ${people}
Recording length: ${fmt(m.duration)}${m.notes ? `\n\nThe reader's own notes about this recording:\n${m.notes}` : ""}${extra ? `\n\nExtra instructions from the reader: ${extra}` : ""}

Transcript:
${transcriptForLLM(m)}`;
  return { system, user };
}

export function actionsPrompt(m: Meeting) {
  const system = `You extract action items from transcripts. ${STYLE}
Reply only with lines in this format: - task | owner | due | timestamp
Start each task with a verb. Owner is the speaker's name if clear, else blank. Due only if said. Timestamp is the [m:ss] where it was agreed. If there are none reply: - none`;
  return { system, user: `Transcript:\n${transcriptForLLM(m)}` };
}

const toSeconds = (ts: string): number | undefined => {
  const parts = ts.replace(/[[\]\s]/g, "").split(":").map(Number);
  if (!parts.length || parts.some((n) => Number.isNaN(n))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
};

export function parseSummary(raw: string, m: Meeting): { title: string; summary: string; actions: ActionItem[] } {
  let text = raw.replace(/^```(?:markdown|md)?\s*/i, "").replace(/```\s*$/, "").trim();
  text = text.replace(/[\u2014\u2013]/g, ", ").replace(/ ,/g, ",");
  const title = (text.match(/^\s*TITLE:\s*(.+)$/im)?.[1] || "").replace(/^["']|["']$/g, "").trim().slice(0, 120);
  const sIdx = text.indexOf("---SUMMARY---");
  const aIdx = text.indexOf("---ACTIONS---");
  let summary = "";
  if (sIdx >= 0) summary = text.slice(sIdx + 13, aIdx > sIdx ? aIdx : undefined).trim();
  else summary = text.slice(0, aIdx >= 0 ? aIdx : undefined).replace(/^\s*TITLE:.*$/im, "").trim();

  const actions: ActionItem[] = [];
  if (aIdx >= 0) {
    const names = new Set(m.speakers.map((s) => s.name.toLowerCase()));
    for (const line of text.slice(aIdx + 13).split("\n")) {
      const l = line.replace(/^\s*(?:[-*]|\d+\.)\s*(?:\[[ x]\]\s*)?/i, "").trim();
      if (!l || /^none\.?$/i.test(l)) continue;
      const [task, owner = "", due = "", ts = ""] = l.split("|").map((p) => p.trim());
      if (!task || task.length < 3) continue;
      const cleanOwner = /^(n\/?a|none|unknown|-|blank)$/i.test(owner) ? "" : owner;
      actions.push({
        id: crypto.randomUUID().slice(0, 8),
        text: task.replace(/\.$/, ""),
        owner: cleanOwner && (names.has(cleanOwner.toLowerCase()) || cleanOwner.length < 40) ? cleanOwner : "",
        due: /^(n\/?a|none|-|blank)$/i.test(due) ? "" : due,
        done: false,
        at: ts ? toSeconds(ts) : undefined,
      });
    }
  }
  return { title, summary, actions };
}

export function speakerPrompt(m: Meeting, count: number) {
  const lines = m.segments.map((s, i) => `${i}: ${s.text}`).join("\n");
  const system = `You label who is talking in a transcript that has no speaker labels. Use turn-taking cues: questions and answers, people addressing each other by name, "I" versus "you", topic hand-offs, and changes in style.
${count ? `There are exactly ${count} speakers.` : "Work out how many speakers there are (usually 2 to 4)."} Use letters A, B, C... for speakers.

Reply in exactly this format and nothing else:
NAMES: A=<real name if clearly said in the conversation, else ?>; B=<...>
<line index> <letter>
<line index> <letter>
...
Only write a line when the speaker changes. The first line must be index 0.`;
  return { system, user: lines };
}

export function parseSpeakerGuess(raw: string, n: number): { labels: string[]; names: Record<string, string>; assign: string[] } | null {
  const names: Record<string, string> = {};
  const nameLine = raw.match(/NAMES:\s*(.+)/i)?.[1] || "";
  for (const part of nameLine.split(/[;,]/)) {
    const mm = part.match(/([A-Z])\s*=\s*(.+)/);
    if (mm && mm[2].trim() && !/^\?|unknown/i.test(mm[2].trim())) names[mm[1]] = mm[2].trim().slice(0, 40);
  }
  const changes: [number, string][] = [];
  for (const line of raw.split("\n")) {
    const mm = line.trim().match(/^(\d+)\s*[:\-]?\s*([A-Z])\b/);
    if (mm) changes.push([Number(mm[1]), mm[2]]);
  }
  if (!changes.length) return null;
  changes.sort((a, b) => a[0] - b[0]);
  const assign: string[] = [];
  let ci = 0;
  let cur = changes[0][1];
  for (let i = 0; i < n; i++) {
    while (ci < changes.length && changes[ci][0] <= i) cur = changes[ci++][1];
    assign.push(cur);
  }
  const labels = [...new Set(assign)].sort();
  return { labels, names, assign };
}
