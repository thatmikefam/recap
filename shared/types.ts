// Shapes shared by the app and the Worker.

export type Engine = "whisper" | "deepgram";
export type EngineChoice = Engine | "auto";
// Workers AI list prices in USD per audio minute, for the cost estimate.
export const USD_PER_MIN: Record<Engine, number> = { whisper: 0.00051, deepgram: 0.0052 };
export const USD_PER_NEURON = 0.011 / 1000;
export type Status = "new" | "transcribing" | "summarizing" | "processing" | "ready" | "error";

export interface Speaker {
  id: string; // stable id, e.g. "S1"
  name: string; // what you see, e.g. "Alex"
}

export interface Segment {
  id: string;
  start: number; // seconds
  end: number; // seconds
  speaker: string; // Speaker.id
  text: string;
}

export interface ActionItem {
  id: string;
  text: string;
  owner: string;
  due: string;
  done: boolean;
  at?: number; // seconds into the recording, when known
  manual?: boolean; // you added it, so regenerating keeps it
}

export interface MeetingListItem {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  duration: number;
  status: Status;
  engine: Engine;
  preview: string;
  open_actions: number;
  has_audio: number;
}

export interface Meeting extends MeetingListItem {
  template: string;
  speakers: Speaker[];
  segments: Segment[];
  summary: string; // markdown
  actions: ActionItem[];
  notes: string;
  vocab: string;
  error: string;
}

export interface Usage {
  day: string;
  neurons: number;
  limit: number;
}

export interface SessionInfo {
  authed: boolean;
  usage?: Usage;
  cloudAudio?: boolean;
  mock?: boolean;
}

// Workers AI free allocation and per-minute costs (neurons). Used for the
// "free minutes left today" estimate only; Cloudflare's dashboard is the real meter.
export const FREE_NEURONS_PER_DAY = 10_000;
export const NEURONS_PER_MIN: Record<Engine, number> = { whisper: 46.63, deepgram: 472.73 };
// A summary pass on gpt-oss-120b costs roughly this per minute of transcript.
export const SUMMARY_NEURONS_PER_MIN = 12;

export const TEMPLATES: { id: string; name: string; hint: string }[] = [
  { id: "general", name: "General meeting", hint: "Overview, key points, decisions, next steps" },
  { id: "client", name: "Client or sales call", hint: "Their goals, pain points, objections, what was promised" },
  { id: "interview", name: "Interview", hint: "Candidate or guest answers, strengths, concerns" },
  { id: "one_on_one", name: "1:1 or catch-up", hint: "Updates, blockers, feedback, follow-ups" },
  { id: "brainstorm", name: "Brainstorm", hint: "Ideas grouped by theme, favorites, open questions" },
  { id: "lecture", name: "Lecture or podcast", hint: "Main ideas, quotes worth keeping, takeaways" },
];
