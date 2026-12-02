import React, { useEffect, useRef, useState } from "react";
import { Activity, Check, RotateCcw, X } from "lucide-react";

interface LatencyCalibratorProps {
  currentOffsetMs: number;
  onSave: (offsetMs: number) => void;
  onClose: () => void;
}

export const LatencyCalibrator: React.FC<LatencyCalibratorProps> = ({
  currentOffsetMs,
  onSave,
  onClose,
}) => {
  const [offsetMs, setOffsetMs] = useState(currentOffsetMs);
  const [running, setRunning] = useState(false);
  const [beatsLeft, setBeatsLeft] = useState(0);
  const [deltas, setDeltas] = useState<number[]>([]);

  const ctxRef = useRef<AudioContext | null>(null);
  const nextBeatTimesRef = useRef<number[]>([]);
  const timerRef = useRef<number | null>(null);

  const stopTest = () => {
    setRunning(false);
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
  };

  useEffect(() => {
    return () => {
      stopTest();
      ctxRef.current?.close();
    };
  }, []);

  const startTest = async () => {
    const ctx = ctxRef.current ?? new AudioContext({ latencyHint: "interactive" });
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();

    setDeltas([]);
    setRunning(true);
    setBeatsLeft(6);

    const intervalSec = 0.65; // ~92 BPM
    const baseTime = ctx.currentTime + 0.35;
    const scheduled: number[] = [];

    for (let i = 0; i < 6; i++) {
      const t = baseTime + i * intervalSec;
      scheduled.push(t);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = i === 0 ? 1050 : 780;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.1);
    }
    nextBeatTimesRef.current = scheduled;

    timerRef.current = window.setInterval(() => {
      const now = ctx.currentTime;
      const remaining = scheduled.filter((t) => t > now - 0.1).length;
      setBeatsLeft(remaining);
      if (now > scheduled[scheduled.length - 1] + 0.5) {
        stopTest();
      }
    }, 80);
  };

  const handleTap = () => {
    if (!running || !ctxRef.current) return;
    const now = ctxRef.current.currentTime;
    // Find nearest scheduled beat
    let bestDelta = Infinity;
    for (const bt of nextBeatTimesRef.current) {
      const d = (now - bt) * 1000;
      if (Math.abs(d) < Math.abs(bestDelta)) {
        bestDelta = d;
      }
    }
    if (Math.abs(bestDelta) < 300) {
      const next = [...deltas, Math.round(bestDelta)];
      setDeltas(next);
      const avg = Math.round(next.reduce((a, b) => a + b, 0) / next.length);
      setOffsetMs(avg);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#131320] border border-white/15 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-fuchsia-400" />
            <h2 className="text-lg font-bold">Calibrar latencia</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-sm text-slate-300 leading-relaxed mb-4">
          Para que tu grabación quede <strong>clavada al milisegundo</strong>, pulsa{" "}
          <em>Iniciar test</em> y toca el botón (o la barra espaciadora) al ritmo de los 6 clics.
        </p>

        <div className="rounded-xl bg-black/40 border border-white/10 p-4 mb-4 flex flex-col items-center gap-3">
          {!running ? (
            <button
              onClick={startTest}
              className="px-5 py-2.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 font-semibold text-sm transition"
            >
              Iniciar test de 6 clics
            </button>
          ) : (
            <button
              onClick={handleTap}
              onKeyDown={(e) => {
                if (e.code === "Space") {
                  e.preventDefault();
                  handleTap();
                }
              }}
              autoFocus
              className="w-full py-6 rounded-xl bg-gradient-to-r from-fuchsia-600 to-cyan-600 hover:brightness-110 active:scale-95 font-bold text-lg shadow-lg transition"
            >
              ¡TOCA AL RITMO! ({beatsLeft} clics)
            </button>
          )}

          {deltas.length > 0 && (
            <div className="text-xs text-slate-400 font-mono">
              Muestras: {deltas.map((d) => `${d}ms`).join(" · ")}
            </div>
          )}
        </div>

        <div className="mb-5">
          <div className="flex justify-between text-xs text-slate-300 mb-1.5">
            <span>Compensación manual</span>
            <span className="font-mono text-fuchsia-300 font-bold">{offsetMs} ms</span>
          </div>
          <input
            type="range"
            min={-150}
            max={300}
            step={5}
            value={offsetMs}
            onChange={(e) => setOffsetMs(Number(e.target.value))}
            className="w-full studio-slider"
          />
          <div className="flex justify-between text-[10px] text-slate-500 mt-1">
            <span>-150 ms</span>
            <span>0 ms</span>
            <span>+300 ms</span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => setOffsetMs(0)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset (0 ms)
          </button>
          <button
            onClick={() => {
              onSave(offsetMs);
              onClose();
            }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold"
          >
            <Check className="w-4 h-4" /> Guardar ({offsetMs} ms)
          </button>
        </div>
      </div>
    </div>
  );
};
