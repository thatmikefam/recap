// The pipeline: audio -> transcript (Deepgram or Whisper) -> speakers -> summary + action items.
// It runs in the page, so keep Recap open until a recording finishes processing.

import { NEURONS_PER_MIN, SUMMARY_NEURONS_PER_MIN, type Engine, type EngineChoice, type Segment, type Speaker, type Usage } from "../../shared/types";
import { api, ApiError } from "./api";
import { prepareFile, probeDuration, type Prepared } from "./audio";
import { localAudio } from "./local";

export type Step = "preparing" | "uploading" | "transcribing" | "speakers" | "summary" | "done" | "error";
export interface Job {
  id: string;
  step: Step;
  progress: number; // 0..1 within the step
  engine: Engine;
  message?: string;
}

export interface Options {
  title: string;
  template: string;
  engine: EngineChoice;
  speakers: number; // 0 = let it work out
  vocab: string;
  lang?: string;
  cloudAudio: boolean;
}

const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const jobStore = {
  get: (id: string) => jobs.get(id),
  all: () => [...jobs.values()],
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

function set(id: string, patch: Partial<Job>) {
  const prev = jobs.get(id) || ({ id, step: "preparing", progress: 0, engine: "whisper" } as Job);
  jobs.set(id, { ...prev, ...patch });
  emit();
}

const DEEPGRAM_MAX_BYTES = 95 * 1024 * 1024;

/** "Auto, free first": Deepgram while today's free allowance covers it, otherwise Whisper. */
export function chooseEngine(choice: EngineChoice, seconds: number, usage?: Usage): Engine {
  if (choice !== "auto") return choice;
  if (!usage) return "whisper";
  const left = usage.limit - usage.neurons;
  const need = (seconds / 60) * (NEURONS_PER_MIN.deepgram + SUMMARY_NEURONS_PER_MIN);
  return seconds > 0 && need <= left ? "deepgram" : "whisper";
}

export async function startFromFile(file: File | Blob, opts: Options, usage?: Usage): Promise<string> {
  const duration = await probeDuration(file);
  const engine = chooseEngine(opts.engine, duration, usage);
  const m = await api.create({ title: opts.title || "New recording", duration, engine, template: opts.template, vocab: opts.vocab });
  set(m.id, { step: "preparing", progress: 0, engine });
  await localAudio.save(m.id, file);
  void run(m.id, file, null, duration, engine, opts);
  return m.id;
}

export async function startFromRecording(rec: Prepared & { file: Blob }, opts: Options, usage?: Usage): Promise<string> {
  const engine = chooseEngine(opts.engine, rec.duration, usage);
  const m = await api.create({ title: opts.title || "New recording", duration: rec.duration, engine, template: opts.template, vocab: opts.vocab });
  set(m.id, { step: "preparing", progress: 0, engine });
  await localAudio.save(m.id, rec.file);
  void run(m.id, rec.file, rec, rec.duration, engine, opts);
  return m.id;
}

/** Run the pipeline again from the audio saved on this device. */
export async function retry(id: string, opts: Options, usage?: Usage): Promise<void> {
  const file = await localAudio.get(id);
  if (!file) throw new Error("The original audio isn't on this device. Retry from the device that recorded or uploaded it.");
  const duration = await probeDuration(file);
  const engine = chooseEngine(opts.engine, duration, usage);
  await api.update(id, { status: "transcribing", error: "", engine });
  set(id, { step: "preparing", progress: 0, engine, message: undefined });
  await run(id, file, null, duration, engine, opts);
}

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (e instanceof ApiError && (e.status === 429 || e.status === 401 || e.status === 400)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw last;
}

async function whisperAll(id: string, prepared: Prepared, opts: Options): Promise<Segment[]> {
  const results: Segment[][] = new Array(prepared.chunks.length);
  let next = 0;
  let finished = 0;
  const worker = async () => {
    while (next < prepared.chunks.length) {
      const i = next++;
      const c = prepared.chunks[i];
      const res = await withRetry(() => api.transcribe("whisper", c.blob, { seconds: c.seconds, prompt: opts.vocab, lang: opts.lang }));
      results[i] = res.segments.map((s, k) => ({
        id: `w${i}-${k}`,
        start: c.start + s.start,
        end: c.start + Math.min(s.end, c.seconds),
        speaker: "S1",
        text: s.text,
      }));
      finished++;
      set(id, { step: "transcribing", progress: finished / prepared.chunks.length });
    }
  };
  await Promise.all([worker(), worker()]);
  return results.flat();
}

async function run(id: string, file: Blob, prepared: Prepared | null, duration: number, engine: Engine, opts: Options) {
  try {
    if (opts.cloudAudio) {
      api.uploadAudio(id, file).catch(() => {}); // playback on your other devices; not required
    }

    let segments: Segment[] = [];
    let speakers: Speaker[] = [{ id: "S1", name: "Speaker 1" }];

    if (engine === "deepgram" && file.size <= DEEPGRAM_MAX_BYTES) {
      set(id, { step: "transcribing", progress: 0.15, engine });
      try {
        const res = await withRetry(() => api.transcribe("deepgram", file, { seconds: duration, prompt: opts.vocab, lang: opts.lang }), 2);
        const ids = new Set<number>();
        segments = res.segments.map((s, k) => {
          const n = s.speaker ?? 0;
          ids.add(n);
          return { id: `d${k}`, start: s.start, end: s.end, speaker: `S${n + 1}`, text: s.text };
        });
        speakers = [...ids].sort((a, b) => a - b).map((n) => ({ id: `S${n + 1}`, name: `Speaker ${n + 1}` }));
      } catch (e) {
        if (e instanceof ApiError && e.status === 429) throw e;
        engine = "whisper"; // format or size Deepgram rejected: fall back
      }
    } else if (engine === "deepgram") {
      engine = "whisper";
    }

    if (engine === "whisper") {
      set(id, { step: "preparing", progress: 0, engine });
      const p = prepared || (await prepareFile(file, (x) => set(id, { step: "preparing", progress: x })));
      duration = p.duration || duration;
      set(id, { step: "transcribing", progress: 0 });
      segments = await whisperAll(id, p, opts);
    }

    if (!segments.length) throw new Error("No speech was found in this recording.");

    if (opts.speakers === 1) {
      segments = segments.map((s) => ({ ...s, speaker: "S1" }));
      speakers = [{ id: "S1", name: "Speaker 1" }];
    }

    await api.update(id, { segments, speakers, duration, engine, status: "summarizing" });

    if (engine === "whisper" && opts.speakers !== 1 && segments.length > 1) {
      set(id, { step: "speakers", progress: 0.5 });
      await api.guessSpeakers(id, opts.speakers).catch(() => {}); // a guess; you can fix speakers by hand
    }

    set(id, { step: "summary", progress: 0.5 });
    await api.summarize(id, opts.template);
    set(id, { step: "done", progress: 1 });
    setTimeout(() => {
      jobs.delete(id);
      emit();
    }, 1500);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    set(id, { step: "error", message });
    await api.update(id, { status: "error", error: message }).catch(() => {});
  }
}
