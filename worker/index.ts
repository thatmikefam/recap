// Recap Worker: password gate, meetings in D1, transcription and summaries on Workers AI.
// Audio never needs an outside API key: everything runs inside your Cloudflare account.

import {
  FREE_NEURONS_PER_DAY,
  NEURONS_PER_MIN,
  SUMMARY_NEURONS_PER_MIN,
  type ActionItem,
  type Meeting,
  type Segment,
  type Speaker,
} from "../shared/types";
import { mockDeepgram, mockLLM, mockWhisper } from "./mock";
import { actionsPrompt, parseSpeakerGuess, parseSummary, speakerPrompt, summaryPrompt } from "./prompts";

export interface Env {
  AI: Ai;
  DB: D1Database;
  AUDIO?: R2Bucket;
  JOBS?: Queue<{ id: string; engine?: "whisper" | "deepgram" }>;
  ASSETS: Fetcher;
  APP_PASSWORD?: string;
  SESSION_SECRET?: string;
  LLM_MODEL?: string;
  SHARED_ENGINE?: "deepgram" | "whisper" | "auto";
  MOCK_AI?: string;
}

const COOKIE = "recap_session";
const SESSION_DAYS = 60;
// gpt-oss-120b neurons per token (in / out). Close enough for the other models too.
const LLM_NEURONS_IN = 31818 / 1e6;
const LLM_NEURONS_OUT = 68182 / 1e6;

// ---------- small helpers ----------

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const fail = (status: number, message: string) => json({ error: message }, status);

const today = () => new Date().toISOString().slice(0, 10); // Workers AI resets at 00:00 UTC

const uid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

function b64url(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const secretOf = (env: Env) => (env.SESSION_SECRET || "") + "|" + (env.APP_PASSWORD || "");

async function makeSession(env: Env): Promise<string> {
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return `${exp}.${await hmac(secretOf(env), `recap:${exp}`)}`;
}

async function isAuthed(req: Request, env: Env): Promise<boolean> {
  if (!env.APP_PASSWORD) return false;
  const cookie = req.headers.get("cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [expStr, sig] = decodeURIComponent(m[1]).split(".");
  const exp = Number(expStr);
  if (!exp || exp < Date.now() || !sig) return false;
  return safeEqual(sig, await hmac(secretOf(env), `recap:${exp}`));
}

function sessionCookie(value: string, maxAge: number, req: Request): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

// ---------- usage meter (estimate of Workers AI neurons spent today) ----------

async function addUsage(env: Env, neurons: number) {
  if (!(neurons > 0)) return;
  await env.DB.prepare(
    "INSERT INTO usage (day, neurons) VALUES (?1, ?2) ON CONFLICT(day) DO UPDATE SET neurons = neurons + ?2",
  )
    .bind(today(), neurons)
    .run();
}

async function getUsage(env: Env) {
  const row = await env.DB.prepare("SELECT neurons FROM usage WHERE day = ?").bind(today()).first<{ neurons: number }>();
  return { day: today(), neurons: Math.round(row?.neurons || 0), limit: FREE_NEURONS_PER_DAY };
}

// ---------- D1 rows ----------

const LIST_COLS = "id, title, created_at, updated_at, duration, status, engine, preview, open_actions, has_audio";

function parseJSON<T>(s: unknown, fallback: T): T {
  if (typeof s !== "string" || !s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

function rowToMeeting(r: Record<string, unknown>): Meeting {
  return {
    ...(r as unknown as Meeting),
    speakers: parseJSON<Speaker[]>(r.speakers, []),
    segments: parseJSON<Segment[]>(r.segments, []),
    actions: parseJSON<ActionItem[]>(r.actions, []),
  };
}

async function loadMeeting(env: Env, id: string): Promise<Meeting | null> {
  const r = await env.DB.prepare("SELECT * FROM meetings WHERE id = ?").bind(id).first();
  return r ? rowToMeeting(r) : null;
}

function previewOf(summary: string, segments: Segment[]): string {
  const fromSummary = summary
    .split("\n")
    .map((l) => l.replace(/^#+\s*|^[-*]\s+|\*\*/g, "").trim())
    .filter((l) => l && !/^(overview|summary|tl;?dr)$/i.test(l))[0];
  const text = fromSummary || segments.slice(0, 3).map((s) => s.text).join(" ");
  return text.slice(0, 220);
}

type Patch = Partial<Pick<Meeting, "title" | "status" | "duration" | "speakers" | "segments" | "summary" | "actions" | "notes" | "vocab" | "template" | "engine" | "error" | "has_audio">>;

async function saveMeeting(env: Env, id: string, patch: Patch): Promise<Meeting | null> {
  const current = await loadMeeting(env, id);
  if (!current) return null;
  const next: Meeting = { ...current, ...patch, updated_at: Date.now() };
  next.title = (next.title || "Untitled").slice(0, 200);
  next.preview = previewOf(next.summary, next.segments);
  next.open_actions = next.actions.filter((a) => !a.done).length;
  await env.DB.prepare(
    `UPDATE meetings SET title=?, updated_at=?, duration=?, status=?, engine=?, template=?, preview=?, speakers=?,
     segments=?, summary=?, actions=?, notes=?, vocab=?, open_actions=?, has_audio=?, error=? WHERE id=?`,
  )
    .bind(
      next.title, next.updated_at, next.duration, next.status, next.engine, next.template, next.preview,
      JSON.stringify(next.speakers), JSON.stringify(next.segments), next.summary, JSON.stringify(next.actions),
      next.notes, next.vocab, next.open_actions, next.has_audio ? 1 : 0, next.error, id,
    )
    .run();
  return next;
}

// ---------- AI calls ----------

function textOf(res: unknown): string {
  if (typeof res === "string") return res;
  const r = res as Record<string, any>;
  if (typeof r?.response === "string") return r.response;
  if (r?.response && typeof r.response === "object") return JSON.stringify(r.response);
  const choice = r?.choices?.[0]?.message?.content;
  if (typeof choice === "string") return choice;
  if (typeof r?.output_text === "string") return r.output_text;
  if (Array.isArray(r?.output)) {
    for (const o of r.output) {
      if (o?.type === "message" && Array.isArray(o.content)) {
        const t = o.content.map((c: any) => c?.text || "").join("");
        if (t) return t;
      }
    }
  }
  return "";
}

async function llm(env: Env, system: string, user: string, maxTokens: number, effort: "low" | "medium" | "high" = "low"): Promise<string> {
  if (env.MOCK_AI) return mockLLM(system, user);
  const model = env.LLM_MODEL || "@cf/openai/gpt-oss-120b";
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  let res: unknown;
  try {
    res = await env.AI.run(model as any, { messages, max_tokens: maxTokens, reasoning_effort: effort, temperature: 0.2 } as any);
  } catch (e) {
    // Fall back to a long-lived model if the configured one is gone or rejects the options.
    console.warn("LLM primary failed, falling back", String(e));
    res = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast" as any, { messages, max_tokens: Math.min(maxTokens, 4096), temperature: 0.2 } as any);
  }
  const text = textOf(res);
  const u = (res as any)?.usage;
  const neurons = u?.prompt_tokens
    ? u.prompt_tokens * LLM_NEURONS_IN + (u.completion_tokens || 0) * LLM_NEURONS_OUT
    : ((system.length + user.length) / 4) * LLM_NEURONS_IN + (text.length / 4) * LLM_NEURONS_OUT;
  await addUsage(env, neurons);
  if (!text.trim()) throw new Error("The AI returned an empty answer. Try again.");
  return text;
}

interface RawSeg {
  start: number;
  end: number;
  text: string;
  speaker?: number;
}

const vocabTerms = (prompt: string) =>
  prompt
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 50)
    .join(" ");

/** Whisper on one piece of audio (base64 is the documented input form). */
async function whisperSegments(env: Env, audio: ArrayBuffer, seconds: number, prompt?: string, language?: string): Promise<RawSeg[]> {
  if (env.MOCK_AI) return mockWhisper(seconds);
  const out = (await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
    audio: toBase64(audio),
    language,
    initial_prompt: prompt?.slice(0, 600) || undefined,
    vad_filter: true,
    condition_on_previous_text: false,
  } as any)) as any;
  await addUsage(env, ((out?.transcription_info?.duration || seconds) / 60) * NEURONS_PER_MIN.whisper);
  const segs: RawSeg[] = (out?.segments || [])
    .map((s: any) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || "").trim() }))
    .filter((s: RawSeg) => s.text);
  if (!segs.length && out?.text?.trim()) segs.push({ start: 0, end: out?.transcription_info?.duration || seconds, text: out.text.trim() });
  return segs;
}

/** Deepgram nova-3 with speaker labels. Takes compressed audio (m4a, mp3, webm...) as a stream. */
async function deepgramSegments(
  env: Env,
  body: ReadableStream | ArrayBuffer,
  contentType: string,
  seconds: number,
  prompt?: string,
  language?: string,
): Promise<{ segs: RawSeg[]; duration: number }> {
  const vocab = vocabTerms(prompt || "");
  if (env.MOCK_AI) {
    if (body instanceof ReadableStream) await new Response(body).arrayBuffer();
    const segs = mockDeepgram(seconds || 60);
    return { segs, duration: seconds || 60 };
  }
  // returnRawResponse gives Deepgram's full JSON. Without it, Workers AI trims the output to its
  // schema, which drops the per-word speaker labels and leaves everyone as Speaker 1.
  const raw = (await env.AI.run(
    "@cf/deepgram/nova-3",
    {
      audio: { body: body as any, contentType },
      diarize: true,
      punctuate: true,
      smart_format: true,
      utterances: true,
      language: language || (vocab ? "en" : undefined),
      detect_language: language ? undefined : !vocab,
      keyterm: vocab || undefined,
    } as any,
    { returnRawResponse: true } as any,
  )) as unknown;
  const out: any = raw instanceof Response ? await raw.json() : raw;
  if (raw instanceof Response && !raw.ok) throw new Error(`Deepgram error ${raw.status}: ${JSON.stringify(out).slice(0, 300)}`);
  const alt = out?.results?.channels?.[0]?.alternatives?.[0];
  const words: any[] = alt?.words || [];
  const duration = words.length ? words[words.length - 1].end : seconds;
  await addUsage(env, ((seconds || duration) / 60) * NEURONS_PER_MIN.deepgram);

  let segs: RawSeg[] = [];
  const utts: any[] = out?.results?.utterances || [];
  if (utts.length) {
    segs = utts.map((u) => ({ start: u.start, end: u.end, text: String(u.transcript || "").trim(), speaker: u.speaker ?? 0 }));
  } else if (words.length) {
    // Group words into turns: new turn on speaker change, a long pause, or a long sentence.
    let cur: RawSeg | null = null;
    let count = 0;
    for (const w of words) {
      const sp = w.speaker ?? 0;
      const token = w.punctuated_word || w.word || "";
      const pause = cur ? w.start - cur.end : 0;
      const sentenceEnd = cur ? /[.?!]$/.test(cur.text) : false;
      if (!cur || sp !== cur.speaker || pause > 1.5 || (count > 60 && sentenceEnd)) {
        if (cur) segs.push(cur);
        cur = { start: w.start, end: w.end, text: token, speaker: sp };
        count = 1;
      } else {
        cur.text += " " + token;
        cur.end = w.end;
        count++;
      }
    }
    if (cur) segs.push(cur);
  } else if (alt?.transcript) {
    segs = [{ start: 0, end: duration, text: alt.transcript, speaker: 0 }];
  }
  const found = new Set(segs.map((x) => x.speaker ?? 0)).size;
  console.log(`deepgram: ${segs.length} turns, ${found} speakers, ${Math.round(duration)}s`);
  return { segs: segs.filter((s) => s.text), duration };
}

async function transcribeWhisper(env: Env, req: Request, url: URL): Promise<Response> {
  const seconds = Number(url.searchParams.get("seconds")) || 0;
  const segs = await whisperSegments(env, await req.arrayBuffer(), seconds, url.searchParams.get("prompt") || "", url.searchParams.get("lang") || undefined);
  return json({ segments: segs });
}

async function transcribeDeepgram(env: Env, req: Request, url: URL): Promise<Response> {
  const seconds = Number(url.searchParams.get("seconds")) || 0;
  const { segs } = await deepgramSegments(
    env,
    req.body ?? new ArrayBuffer(0),
    req.headers.get("content-type") || "audio/mpeg",
    seconds,
    url.searchParams.get("prompt") || "",
    url.searchParams.get("lang") || undefined,
  );
  return json({ segments: segs });
}

// ---------- shared from the iPhone share sheet (Shortcut) ----------

// The Shortcut's key is derived from your password, so changing the password changes the key.
const inboxKey = async (env: Env) => (await hmac(secretOf(env), "recap-inbox-v1")).slice(0, 32);

const AUDIO_TYPES: Record<string, string> = {
  m4a: "audio/mp4", mp4: "audio/mp4", aac: "audio/aac", mp3: "audio/mpeg", wav: "audio/wav",
  caf: "audio/x-caf", mov: "video/quicktime", webm: "audio/webm", ogg: "audio/ogg", flac: "audio/flac",
};
const WHISPER_WHOLE_FILE_MAX = 16 * 1024 * 1024; // keeps the Worker well inside its memory limit

async function inbox(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!env.APP_PASSWORD || !token || !safeEqual(token, await inboxKey(env))) return fail(401, "Wrong Recap key in the Shortcut.");
  if (!env.AUDIO) return fail(400, "Sharing isn't switched on yet. Run npm run share-setup on your Mac.");
  let name = "";
  try {
    name = decodeURIComponent(req.headers.get("x-title") || url.searchParams.get("title") || "");
  } catch {
    name = req.headers.get("x-title") || "";
  }
  const ext = (name.match(/\.([a-z0-9]{2,4})$/i)?.[1] || "m4a").toLowerCase();
  const title = name.replace(/\.[a-z0-9]{2,4}$/i, "").trim().slice(0, 200) || "New recording";
  let type = (req.headers.get("content-type") || "").split(";")[0].trim();
  if (!/^(audio|video)\//.test(type)) type = AUDIO_TYPES[ext] || "audio/mp4";
  if (!req.body) return fail(400, "No audio came through. Share the voice memo itself.");

  const id = uid();
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO meetings (id, title, created_at, updated_at, status, engine, has_audio) VALUES (?,?,?,?,?,?,1)",
  )
    .bind(id, title, now, now, "processing", "deepgram")
    .run();
  await env.AUDIO.put(`audio/${id}`, req.body, { httpMetadata: { contentType: type } });
  if (env.JOBS) await env.JOBS.send({ id });
  else ctx.waitUntil(processOnServer(env, id));
  return json({ ok: true, id, title, url: `${url.origin}/#/m/${id}` });
}

/** Whole pipeline in the cloud, for audio that arrived without the app open. */
async function processOnServer(env: Env, id: string, force?: "whisper" | "deepgram"): Promise<void> {
  const m = await loadMeeting(env, id);
  if (!m || !env.AUDIO) return;
  try {
    await saveMeeting(env, id, { status: "processing", error: "" });
    const head = await env.AUDIO.head(`audio/${id}`);
    if (!head) throw new Error("The audio file is missing.");
    const type = head.httpMetadata?.contentType || "audio/mp4";
    // Voice Memos are roughly 0.5 MB a minute. Good enough to pick an engine.
    const estSeconds = (head.size / (0.5 * 1024 * 1024)) * 60;
    const usage = await getUsage(env);
    const left = usage.limit - usage.neurons;
    // Deepgram is the only engine that hears who is talking, so it's the default for cloud jobs.
    // Set SHARED_ENGINE to "auto" to use it only while the free allowance covers the memo.
    const policy = force || env.SHARED_ENGINE || "deepgram";
    let engine: "whisper" | "deepgram" =
      policy === "whisper" ? "whisper"
      : policy === "deepgram" ? "deepgram"
      : (estSeconds / 60) * (NEURONS_PER_MIN.deepgram + SUMMARY_NEURONS_PER_MIN) <= left ? "deepgram" : "whisper";

    let segs: RawSeg[] = [];
    let duration = 0;
    if (engine === "whisper") {
      try {
        if (head.size > WHISPER_WHOLE_FILE_MAX) throw new Error("too long for one Whisper pass");
        const obj = await env.AUDIO.get(`audio/${id}`);
        segs = (await whisperSegments(env, await obj!.arrayBuffer(), estSeconds, m.vocab)).map((s) => ({ ...s, speaker: 0 }));
        duration = segs.length ? segs[segs.length - 1].end : estSeconds;
      } catch (e) {
        console.warn("Whisper pass failed, using Deepgram", String(e));
        engine = "deepgram";
      }
    }
    if (engine === "deepgram") {
      const obj = await env.AUDIO.get(`audio/${id}`);
      const r = await deepgramSegments(env, obj!.body, type, 0, m.vocab);
      segs = r.segs;
      duration = r.duration;
    }
    if (!segs.length) throw new Error("No speech was found in this recording.");

    const ids = [...new Set(segs.map((s) => s.speaker ?? 0))].sort((a, b) => a - b);
    const speakers: Speaker[] = ids.map((n) => ({ id: `S${n + 1}`, name: `Speaker ${n + 1}` }));
    const segments: Segment[] = segs.map((s, k) => ({ id: `c${k}`, start: s.start, end: s.end, speaker: `S${(s.speaker ?? 0) + 1}`, text: s.text }));
    await saveMeeting(env, id, { segments, speakers, duration, engine, status: "processing" });

    if (engine === "whisper" && segments.length > 1) await guessSpeakers(env, id, {}).catch(() => undefined);
    const res = await summarize(env, id, {});
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as any).error || "The summary failed.");
  } catch (e) {
    await saveMeeting(env, id, { status: "error", error: String((e as Error).message || e) });
  }
}

// ---------- AI steps on a saved meeting ----------

async function summarize(env: Env, id: string, body: { template?: string; instructions?: string }): Promise<Response> {
  const m = await loadMeeting(env, id);
  if (!m) return fail(404, "Not found");
  if (!m.segments.length) return fail(400, "There's no transcript to summarize yet.");
  const template = body.template || m.template || "general";
  await saveMeeting(env, id, { status: "summarizing", template });
  try {
    const { system, user } = summaryPrompt(m, template, body.instructions || "");
    const raw = await llm(env, system, user, 6000, "medium");
    const parsed = parseSummary(raw, m);
    // Keep the items you added or ticked off; replace the AI ones.
    const keep = m.actions.filter((a) => a.manual || a.done);
    const keepText = new Set(keep.map((a) => a.text.toLowerCase()));
    const fresh = parsed.actions.filter((a) => !keepText.has(a.text.toLowerCase()));
    const titleIsDefault = !m.title || /^(untitled|recording|new note|audio|voice memo|new recording)/i.test(m.title);
    const saved = await saveMeeting(env, id, {
      status: "ready",
      error: "",
      summary: parsed.summary,
      actions: [...keep, ...fresh],
      title: titleIsDefault && parsed.title ? parsed.title : m.title,
    });
    return json(saved);
  } catch (e) {
    await saveMeeting(env, id, { status: "ready", error: "Summary failed: " + String((e as Error).message || e) });
    return fail(502, String((e as Error).message || e));
  }
}

async function refreshActions(env: Env, id: string): Promise<Response> {
  const m = await loadMeeting(env, id);
  if (!m) return fail(404, "Not found");
  const { system, user } = actionsPrompt(m);
  const raw = await llm(env, system, user, 1500);
  const parsed = parseSummary("---ACTIONS---\n" + raw, m);
  const keep = m.actions.filter((a) => a.manual || a.done);
  const keepText = new Set(keep.map((a) => a.text.toLowerCase()));
  const saved = await saveMeeting(env, id, { actions: [...keep, ...parsed.actions.filter((a) => !keepText.has(a.text.toLowerCase()))] });
  return json(saved);
}

async function guessSpeakers(env: Env, id: string, body: { count?: number }): Promise<Response> {
  const m = await loadMeeting(env, id);
  if (!m) return fail(404, "Not found");
  if (m.segments.length < 2) return json(m);
  const { system, user } = speakerPrompt(m, body.count || 0);
  const raw = await llm(env, system, user, 4000, "medium");
  const guess = parseSpeakerGuess(raw, m.segments.length);
  if (!guess) return fail(502, "Couldn't work out the speakers. You can still assign them by hand.");
  const speakers: Speaker[] = guess.labels.map((label, i) => ({ id: `S${i + 1}`, name: guess.names[label] || `Speaker ${i + 1}` }));
  const idOf = new Map(guess.labels.map((l, i) => [l, `S${i + 1}`]));
  const segments = m.segments.map((s, i) => ({ ...s, speaker: idOf.get(guess.assign[i]) || "S1" }));
  return json(await saveMeeting(env, id, { speakers, segments }));
}

// ---------- audio in R2 (optional) ----------

async function audioGet(env: Env, req: Request, id: string): Promise<Response> {
  if (!env.AUDIO) return fail(404, "No cloud audio storage");
  const range = req.headers.get("range");
  const obj = await env.AUDIO.get(`audio/${id}`, range ? { range: req.headers } : undefined);
  if (!obj) return fail(404, "No audio");
  const headers = new Headers({ "accept-ranges": "bytes", "cache-control": "private, max-age=3600" });
  obj.writeHttpMetadata(headers);
  if (range && "range" in obj && obj.range) {
    const r = obj.range as { offset?: number; length?: number; suffix?: number };
    const offset = r.offset ?? (r.suffix ? obj.size - r.suffix : 0);
    const length = r.length ?? obj.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
    headers.set("content-length", String(length));
    return new Response((obj as R2ObjectBody).body, { status: 206, headers });
  }
  headers.set("content-length", String(obj.size));
  return new Response((obj as R2ObjectBody).body, { headers });
}

// ---------- router ----------

async function api(req: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "");
  const method = req.method;

  if (path === "/api/session" && method === "GET") {
    const authed = await isAuthed(req, env);
    if (!env.APP_PASSWORD) return json({ authed: false, setupNeeded: true });
    return json(authed ? { authed, usage: await getUsage(env), cloudAudio: !!env.AUDIO, mock: !!env.MOCK_AI } : { authed });
  }

  if (path === "/api/login" && method === "POST") {
    const { password } = (await req.json().catch(() => ({}))) as { password?: string };
    if (!env.APP_PASSWORD) return fail(500, "Set APP_PASSWORD first (see README).");
    const given = await hmac("cmp", String(password || ""));
    const real = await hmac("cmp", env.APP_PASSWORD);
    if (!safeEqual(given, real)) {
      await new Promise((r) => setTimeout(r, 800)); // slows down guessing
      return fail(401, "Wrong password");
    }
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(await makeSession(env), SESSION_DAYS * 86400, req) });
  }

  if (path === "/api/logout" && method === "POST") {
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0, req) });
  }

  if (path === "/api/inbox" && method === "POST") return inbox(req, env, ctx, url);

  if (!(await isAuthed(req, env))) return fail(401, "Sign in first");

  if (path === "/api/share-info" && method === "GET") {
    return json({ ready: !!env.AUDIO, url: `${url.origin}/api/inbox`, key: await inboxKey(env) });
  }

  if (path === "/api/usage" && method === "GET") return json(await getUsage(env));

  if (path === "/api/transcribe" && method === "POST") {
    const engine = url.searchParams.get("engine");
    try {
      if (engine === "deepgram") return await transcribeDeepgram(env, req, url);
      return await transcribeWhisper(env, req, url);
    } catch (e) {
      const msg = String((e as Error).message || e);
      const capped = /neuron|quota|limit|429|exceeded/i.test(msg);
      return fail(capped ? 429 : 502, capped ? "Today's free AI allowance is used up. It resets at 00:00 UTC (7pm Eastern)." : "Transcription failed: " + msg);
    }
  }

  if (path === "/api/meetings" && method === "GET") {
    const q = (url.searchParams.get("q") || "").trim();
    const stmt = q
      ? env.DB.prepare(
          `SELECT ${LIST_COLS} FROM meetings WHERE title LIKE ?1 OR summary LIKE ?1 OR segments LIKE ?1 OR notes LIKE ?1 ORDER BY created_at DESC LIMIT 200`,
        ).bind(`%${q}%`)
      : env.DB.prepare(`SELECT ${LIST_COLS} FROM meetings ORDER BY created_at DESC LIMIT 500`);
    const { results } = await stmt.all();
    return json(results);
  }

  if (path === "/api/meetings" && method === "POST") {
    const b = (await req.json().catch(() => ({}))) as Partial<Meeting>;
    const id = uid();
    const now = Date.now();
    await env.DB.prepare(
      "INSERT INTO meetings (id, title, created_at, updated_at, duration, status, engine, template, vocab) VALUES (?,?,?,?,?,?,?,?,?)",
    )
      .bind(id, (b.title || "New recording").slice(0, 200), b.created_at || now, now, b.duration || 0, "transcribing", b.engine || "whisper", b.template || "general", b.vocab || "")
      .run();
    return json(await loadMeeting(env, id), 201);
  }

  if (path === "/api/actions" && method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, title, created_at, actions FROM meetings WHERE actions != '[]' ORDER BY created_at DESC LIMIT 300").all();
    return json(results.map((r: any) => ({ id: r.id, title: r.title, created_at: r.created_at, actions: parseJSON(r.actions, []) })));
  }

  const m = path.match(/^\/api\/meetings\/([a-z0-9]+)(?:\/([a-z-]+))?$/);
  if (m) {
    const [, id, sub] = m;
    if (!sub && method === "GET") {
      const meeting = await loadMeeting(env, id);
      return meeting ? json(meeting) : fail(404, "Not found");
    }
    if (!sub && method === "PUT") {
      const patch = (await req.json().catch(() => ({}))) as Patch;
      const allowed: (keyof Patch)[] = ["title", "status", "duration", "speakers", "segments", "summary", "actions", "notes", "vocab", "template", "engine", "error", "has_audio"];
      const clean: Patch = {};
      for (const k of allowed) if (k in patch) (clean as any)[k] = (patch as any)[k];
      const saved = await saveMeeting(env, id, clean);
      return saved ? json(saved) : fail(404, "Not found");
    }
    if (!sub && method === "DELETE") {
      await env.DB.prepare("DELETE FROM meetings WHERE id = ?").bind(id).run();
      if (env.AUDIO) await env.AUDIO.delete(`audio/${id}`);
      return json({ ok: true });
    }
    if (sub === "summarize" && method === "POST") return summarize(env, id, (await req.json().catch(() => ({}))) as { template?: string; instructions?: string });
    if (sub === "actions" && method === "POST") return refreshActions(env, id);
    if (sub === "speakers" && method === "POST") return guessSpeakers(env, id, (await req.json().catch(() => ({}))) as { count?: number });
    if (sub === "process" && method === "POST") {
      if (!env.AUDIO || !(await env.AUDIO.head(`audio/${id}`))) return fail(404, "No cloud copy of this audio.");
      const { engine } = (await req.json().catch(() => ({}))) as { engine?: "whisper" | "deepgram" };
      await saveMeeting(env, id, { status: "processing", error: "" });
      if (env.JOBS) await env.JOBS.send({ id, engine });
      else ctx.waitUntil(processOnServer(env, id, engine));
      return json(await loadMeeting(env, id));
    }
    if (sub === "audio" && method === "GET") return audioGet(env, req, id);
    if (sub === "audio" && method === "PUT") {
      if (!env.AUDIO) return fail(404, "No cloud audio storage");
      await env.AUDIO.put(`audio/${id}`, req.body, { httpMetadata: { contentType: req.headers.get("content-type") || "audio/mpeg" } });
      await saveMeeting(env, id, { has_audio: 1 });
      return json({ ok: true });
    }
  }

  return fail(404, "Unknown endpoint");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await api(req, env, url, ctx);
      } catch (e) {
        console.error(e);
        return fail(500, String((e as Error).message || e));
      }
    }
    return env.ASSETS.fetch(req);
  },
  // Cloud processing queue: one recording per message, up to 15 minutes each.
  async queue(batch: MessageBatch<{ id: string; engine?: "whisper" | "deepgram" }>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      await processOnServer(env, msg.body.id, msg.body.engine);
      msg.ack();
    }
  },
} satisfies ExportedHandler<Env, { id: string; engine?: "whisper" | "deepgram" }>;
