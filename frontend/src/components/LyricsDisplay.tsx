import React from "react";
import { LyricLine } from "../types";

interface LyricsDisplayProps {
  lyrics: LyricLine[];
  currentTime: number;
  onSeekToLine?: (time: number) => void;
}

export const LyricsDisplay: React.FC<LyricsDisplayProps> = ({
  lyrics,
  currentTime,
  onSeekToLine,
}) => {
  if (lyrics.length === 0) {
    return (
      <div className="py-10 text-center text-slate-400 text-sm">
        Esta canción no tiene letra cargada. Puedes seguir la melodía en el piano roll de arriba.
      </div>
    );
  }

  // Find active or upcoming line
  let activeIdx = lyrics.findIndex(
    (line) => currentTime >= line.start - 0.35 && currentTime <= line.end + 0.35
  );
  if (activeIdx === -1) {
    activeIdx = lyrics.findIndex((line) => line.start > currentTime);
    if (activeIdx === -1) activeIdx = lyrics.length - 1;
  }

  const activeLine = lyrics[activeIdx];
  const nextLine = activeIdx + 1 < lyrics.length ? lyrics[activeIdx + 1] : null;
  const prevLine = activeIdx > 0 ? lyrics[activeIdx - 1] : null;

  // Lead-in countdown (3..2..1) if more than 0.4s before activeLine.start
  const timeUntilStart = activeLine ? activeLine.start - currentTime : 0;
  const showCountdown = timeUntilStart > 0.25 && timeUntilStart <= 3.2;
  const countdownDots = showCountdown ? Math.ceil(timeUntilStart) : 0;

  return (
    <div className="w-full rounded-2xl bg-white/[0.03] border border-white/10 px-6 py-6 flex flex-col items-center justify-center min-h-[170px] relative overflow-hidden">
      {/* Subtle countdown dots */}
      {showCountdown && (
        <div className="absolute top-3 right-4 flex items-center gap-1.5 text-xs font-mono text-fuchsia-300">
          <span className="uppercase tracking-wider text-[10px] text-slate-400 mr-1">Entrada</span>
          {[3, 2, 1].map((d) => (
            <span
              key={d}
              className={`w-2.5 h-2.5 rounded-full transition-all duration-150 ${
                countdownDots >= d
                  ? "bg-fuchsia-400 shadow-[0_0_8px_#e879f9] scale-110"
                  : "bg-white/15"
              }`}
            />
          ))}
        </div>
      )}

      {/* Previous line (faded) */}
      <div className="h-6 text-sm text-slate-500 truncate max-w-full mb-2">
        {prevLine ? prevLine.text : ""}
      </div>

      {/* Active line with word-by-word fill */}
      {activeLine && (
        <div
          onClick={() => onSeekToLine?.(activeLine.start)}
          className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 text-2xl md:text-3xl font-extrabold tracking-tight text-center cursor-pointer"
          title="Click para saltar a esta frase"
        >
          {activeLine.words.map((w, idx) => {
            const dur = Math.max(0.05, w.end - w.start);
            const progress = Math.max(0, Math.min(1, (currentTime - w.start) / dur));
            const isCurrent = currentTime >= w.start && currentTime <= w.end;
            const isDone = currentTime > w.end;

            return (
              <span
                key={`${idx}-${w.text}`}
                className={`relative inline-block transition-transform duration-100 ${
                  isCurrent ? "scale-105" : "scale-100"
                }`}
              >
                {/* Base un-sung text */}
                <span className={isDone ? "text-fuchsia-300" : "text-slate-500/80"}>
                  {w.text}
                </span>
                {/* Sweeping highlight overlay */}
                {!isDone && progress > 0 && (
                  <span
                    aria-hidden
                    className="absolute inset-0 overflow-hidden whitespace-nowrap text-transparent bg-clip-text bg-gradient-to-r from-fuchsia-300 via-pink-300 to-cyan-300 drop-shadow-[0_0_12px_rgba(232,121,249,0.55)]"
                    style={{ width: `${Math.round(progress * 100)}%` }}
                  >
                    {w.text}
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* Next line preview */}
      <div
        onClick={() => nextLine && onSeekToLine?.(nextLine.start)}
        className="mt-3 h-6 text-base text-slate-400/80 hover:text-slate-200 transition-colors cursor-pointer truncate max-w-full"
      >
        {nextLine ? nextLine.text : "♪ Fin de la canción ♪"}
      </div>
    </div>
  );
};
