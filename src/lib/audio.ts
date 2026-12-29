// Audio on the device: decode uploads to 16 kHz mono, cut into ~5 minute WAV pieces at quiet
// moments, and record from the mic straight into those pieces (no big decode afterwards).

export const RATE = 16_000;
export const CHUNK_SECONDS = 300;
const SEARCH_SECONDS = 25; // look this far back from the chunk limit for a quiet spot

export interface Prepared {
  chunks: { blob: Blob; start: number; seconds: number }[];
  duration: number;
}

export function wavBlob(pcm: Int16Array): Blob {
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  v.setUint32(4, 36 + pcm.byteLength, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, pcm.byteLength, true);
  return new Blob([buf, pcm.buffer as ArrayBuffer], { type: "audio/wav" });
}

/** Index of the quietest 0.3 s window inside [from, to). `get(i)` returns a sample in -1..1. */
function quietestPoint(get: (i: number) => number, from: number, to: number): number {
  const win = Math.floor(RATE * 0.3);
  const hop = Math.floor(win / 2);
  let best = to;
  let bestE = Infinity;
  for (let s = Math.max(0, from); s + win <= to; s += hop) {
    let e = 0;
    for (let i = s; i < s + win; i += 4) {
      const x = get(i);
      e += x * x;
    }
    if (e < bestE) {
      bestE = e;
      best = s + Math.floor(win / 2);
    }
  }
  return best;
}

/** Media duration from metadata, without decoding. 0 if the browser can't tell. */
export function probeDuration(file: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement("audio");
    const done = (d: number) => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(d) ? d : 0);
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      if (el.duration === Infinity) {
        // Chrome reports Infinity for some webm files until it seeks to the end.
        el.currentTime = 1e9;
        el.ontimeupdate = () => {
          el.ontimeupdate = null;
          done(el.duration);
        };
      } else done(el.duration);
    };
    el.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    el.src = url;
  });
}

/** Decode any audio or video file the browser can play into 16 kHz mono WAV chunks. */
export async function prepareFile(file: Blob, onProgress?: (p: number) => void): Promise<Prepared> {
  const bytes = await file.arrayBuffer();
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({ sampleRate: RATE });
  } catch {
    ctx = new AudioContext();
  }
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error("This file couldn't be read. Try an MP3, M4A, WAV or MP4 export.");
  } finally {
    ctx.close().catch(() => {});
  }
  const srcRate = decoded.sampleRate;
  const ratio = srcRate / RATE;
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, c) => decoded.getChannelData(c));
  const total = Math.floor(decoded.length / ratio);
  // Mono sample at the 16 kHz index i (box average when the source rate is higher).
  const get = (i: number) => {
    const a = Math.floor(i * ratio);
    const b = Math.max(a + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (const ch of channels) for (let j = a; j < b && j < ch.length; j++) sum += ch[j];
    return sum / (channels.length * (b - a));
  };

  const chunks: Prepared["chunks"] = [];
  let start = 0;
  const max = CHUNK_SECONDS * RATE;
  while (start < total) {
    let end = Math.min(total, start + max);
    if (end < total) end = quietestPoint(get, end - SEARCH_SECONDS * RATE, end);
    const pcm = new Int16Array(end - start);
    for (let i = 0; i < pcm.length; i++) {
      const x = Math.max(-1, Math.min(1, get(start + i)));
      pcm[i] = x < 0 ? x * 0x8000 : x * 0x7fff;
    }
    chunks.push({ blob: wavBlob(pcm), start: start / RATE, seconds: pcm.length / RATE });
    start = end;
    onProgress?.(start / total);
    await new Promise((r) => setTimeout(r, 0)); // keep the page responsive
  }
  return { chunks, duration: total / RATE };
}

// ---------- recording ----------

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor(o) { super(); this.ratio = sampleRate / ${RATE}; this.acc = 0; this.n = 0; this.pos = 0;
    this.out = new Float32Array(${RATE / 4}); this.k = 0; this.paused = false;
    this.port.onmessage = (e) => { this.paused = !!e.data.paused; }; }
  process(inputs) {
    const input = inputs[0]; if (!input || !input.length || this.paused) return true;
    const ch = input.length, len = input[0].length;
    for (let i = 0; i < len; i++) {
      let s = 0; for (let c = 0; c < ch; c++) s += input[c][i];
      this.acc += s / ch; this.n++; this.pos += 1;
      if (this.pos >= this.ratio) { this.pos -= this.ratio; this.out[this.k++] = this.acc / this.n; this.acc = 0; this.n = 0;
        if (this.k === this.out.length) { this.port.postMessage(this.out.slice(0)); this.k = 0; } }
    }
    return true;
  }
}
registerProcessor("recap-tap", Tap);`;

function pickMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";
}

export class Recorder {
  private stream?: MediaStream;
  private ctx?: AudioContext;
  private node?: AudioWorkletNode;
  private media?: MediaRecorder;
  private parts: Blob[] = [];
  private buf: Float32Array[] = [];
  private bufLen = 0;
  private done: Prepared["chunks"] = [];
  private samples = 0;
  private wake?: { release: () => Promise<void> } | null;
  paused = false;
  onLevel?: (level: number) => void;

  get seconds() {
    return this.samples / RATE;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "recap-tap");
    this.node.port.onmessage = (e: MessageEvent<Float32Array>) => this.take(e.data);
    src.connect(this.node);
    // Some browsers only pull audio through a node that reaches the speakers; keep it silent.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(this.ctx.destination);
    await this.ctx.resume();

    const mime = pickMime();
    this.media = new MediaRecorder(this.stream, mime ? { mimeType: mime, audioBitsPerSecond: 48_000 } : undefined);
    this.media.ondataavailable = (e) => e.data.size && this.parts.push(e.data);
    this.media.start(5000);
    await this.keepAwake();
    document.addEventListener("visibilitychange", this.onVisible);
  }

  private onVisible = () => {
    if (document.visibilityState === "visible" && !this.wake) this.keepAwake();
  };

  private async keepAwake() {
    try {
      this.wake = await (navigator as any).wakeLock?.request("screen");
      (this.wake as any)?.addEventListener?.("release", () => (this.wake = null));
    } catch {
      this.wake = null;
    }
  }

  private take(frame: Float32Array) {
    this.buf.push(frame);
    this.bufLen += frame.length;
    this.samples += frame.length;
    let peak = 0;
    for (let i = 0; i < frame.length; i += 8) peak = Math.max(peak, Math.abs(frame[i]));
    this.onLevel?.(peak);
    if (this.bufLen >= CHUNK_SECONDS * RATE) this.flush(false);
  }

  private flush(final: boolean) {
    if (!this.bufLen) return;
    const all = new Float32Array(this.bufLen);
    let o = 0;
    for (const f of this.buf) {
      all.set(f, o);
      o += f.length;
    }
    const cut = final ? all.length : quietestPoint((i) => all[i], all.length - SEARCH_SECONDS * RATE, all.length);
    const pcm = new Int16Array(cut);
    for (let i = 0; i < cut; i++) {
      const x = Math.max(-1, Math.min(1, all[i]));
      pcm[i] = x < 0 ? x * 0x8000 : x * 0x7fff;
    }
    const start = this.done.reduce((s, c) => s + c.seconds, 0);
    this.done.push({ blob: wavBlob(pcm), start, seconds: cut / RATE });
    const rest = all.slice(cut);
    this.buf = rest.length ? [rest] : [];
    this.bufLen = rest.length;
  }

  pause(on: boolean) {
    this.paused = on;
    this.node?.port.postMessage({ paused: on });
    if (on) this.media?.state === "recording" && this.media.pause();
    else this.media?.state === "paused" && this.media.resume();
  }

  async stop(): Promise<Prepared & { file: Blob }> {
    const stopped = new Promise<void>((r) => {
      if (!this.media || this.media.state === "inactive") return r();
      this.media.onstop = () => r();
      this.media.stop();
    });
    await stopped;
    this.flush(true);
    this.cleanup();
    const file = new Blob(this.parts, { type: this.media?.mimeType || "audio/webm" });
    return { chunks: this.done, duration: this.seconds, file };
  }

  cancel() {
    try {
      this.media?.state !== "inactive" && this.media?.stop();
    } catch {
      /* already stopped */
    }
    this.cleanup();
  }

  private cleanup() {
    document.removeEventListener("visibilitychange", this.onVisible);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.node?.disconnect();
    this.ctx?.close().catch(() => {});
    this.wake?.release().catch(() => {});
    this.wake = null;
  }
}
