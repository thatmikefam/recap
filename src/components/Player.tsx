import { useEffect, useRef, useState } from "react";
import { clock } from "../lib/format";
import { Icon } from "./Icon";

export interface PlayerApi {
  seek: (t: number, play?: boolean) => void;
}

const SPEEDS = [1, 1.25, 1.5, 2];

export function Player({ src, duration, onReady, onTime }: { src: string; duration: number; onReady: (p: PlayerApi) => void; onTime: (t: number) => void }) {
  const el = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(duration);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    onReady({
      seek: (time, play = true) => {
        const a = el.current;
        if (!a) return;
        a.currentTime = Math.max(0, time - 0.3);
        if (play) a.play().catch(() => {});
      },
    });
  }, [onReady]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.code === "Space") {
        e.preventDefault();
        const a = el.current;
        if (a) a.paused ? a.play() : a.pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="player">
      <audio
        ref={el}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDur(e.currentTarget.duration)}
        onTimeUpdate={(e) => {
          setT(e.currentTarget.currentTime);
          onTime(e.currentTarget.currentTime);
        }}
      />
      <button className="play" aria-label={playing ? "Pause" : "Play"} onClick={() => (playing ? el.current?.pause() : el.current?.play())}>
        <Icon name={playing ? "pause" : "play"} size={18} />
      </button>
      <span className="player-time">{clock(t)}</span>
      <input
        className="scrub"
        type="range"
        min={0}
        max={dur || 1}
        step={0.1}
        value={t}
        aria-label="Position"
        onChange={(e) => {
          if (el.current) el.current.currentTime = Number(e.target.value);
        }}
        style={{ ["--p" as string]: `${(t / (dur || 1)) * 100}%` }}
      />
      <span className="player-time muted">{clock(dur)}</span>
      <button
        className="speed"
        aria-label="Playback speed"
        onClick={() => {
          const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
          setSpeed(next);
          if (el.current) el.current.playbackRate = next;
        }}
      >
        {speed}x
      </button>
    </div>
  );
}
