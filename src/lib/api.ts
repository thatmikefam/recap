import type { ActionItem, Meeting, MeetingListItem, SessionInfo, Usage } from "../../shared/types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", ...init });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  if (!res.ok) {
    if (res.status === 401 && path !== "/api/login") window.dispatchEvent(new Event("recap:signed-out"));
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

const body = (data: unknown): RequestInit => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(data),
});

export const api = {
  session: () => call<SessionInfo & { setupNeeded?: boolean }>("/api/session"),
  login: (password: string) => call<{ ok: true }>("/api/login", { method: "POST", ...body({ password }) }),
  logout: () => call<{ ok: true }>("/api/logout", { method: "POST" }),
  usage: () => call<Usage>("/api/usage"),
  list: (q = "") => call<MeetingListItem[]>(`/api/meetings${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  get: (id: string) => call<Meeting>(`/api/meetings/${id}`),
  create: (data: Partial<Meeting>) => call<Meeting>("/api/meetings", { method: "POST", ...body(data) }),
  update: (id: string, patch: Partial<Meeting>) => call<Meeting>(`/api/meetings/${id}`, { method: "PUT", ...body(patch) }),
  remove: (id: string) => call<{ ok: true }>(`/api/meetings/${id}`, { method: "DELETE" }),
  summarize: (id: string, template?: string, instructions?: string) =>
    call<Meeting>(`/api/meetings/${id}/summarize`, { method: "POST", ...body({ template, instructions }) }),
  findActions: (id: string) => call<Meeting>(`/api/meetings/${id}/actions`, { method: "POST" }),
  guessSpeakers: (id: string, count: number) => call<Meeting>(`/api/meetings/${id}/speakers`, { method: "POST", ...body({ count }) }),
  shareInfo: () => call<{ ready: boolean; url: string; key: string }>("/api/share-info"),
  reprocess: (id: string, engine?: "whisper" | "deepgram") =>
    call<Meeting>(`/api/meetings/${id}/process`, { method: "POST", ...body({ engine }) }),
  allActions: () => call<{ id: string; title: string; created_at: number; actions: ActionItem[] }[]>("/api/actions"),
  uploadAudio: (id: string, blob: Blob) =>
    call<{ ok: true }>(`/api/meetings/${id}/audio`, { method: "PUT", headers: { "content-type": blob.type || "audio/mpeg" }, body: blob }),
  audioUrl: (id: string) => `/api/meetings/${id}/audio`,
  transcribe: async (
    engine: "whisper" | "deepgram",
    audio: Blob,
    opts: { seconds: number; prompt?: string; lang?: string; signal?: AbortSignal },
  ) => {
    const q = new URLSearchParams({ engine, seconds: String(Math.round(opts.seconds)) });
    if (opts.prompt) q.set("prompt", opts.prompt.slice(0, 600));
    if (opts.lang) q.set("lang", opts.lang);
    return call<{ segments: { start: number; end: number; text: string; speaker?: number }[] }>(`/api/transcribe?${q}`, {
      method: "POST",
      headers: { "content-type": audio.type || "audio/wav" },
      body: audio,
      signal: opts.signal,
    });
  },
};
