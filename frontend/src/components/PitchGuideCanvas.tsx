import React, { useEffect, useRef } from "react";
import { PitchNote, PitchSample } from "../types";

interface PitchGuideCanvasProps {
  notes: PitchNote[];
  currentTime: number;
  liveTrail: PitchSample[];
  keyShiftSemitones: number;
  isPlaying: boolean;
}

const LOOKBEHIND_SEC = 1.4;
const LOOKAHEAD_SEC = 4.2;

export const PitchGuideCanvas: React.FC<PitchGuideCanvasProps> = ({
  notes,
  currentTime,
  liveTrail,
  keyShiftSemitones,
  isPlaying,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = rect.width;
    const h = rect.height;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#0d0d18");
    bg.addColorStop(1, "#07070e");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Determine dynamic MIDI range from notes (with padding)
    let minMidi = 55;
    let maxMidi = 79;
    if (notes.length > 0) {
      let lo = 127;
      let hi = 0;
      for (const n of notes) {
        const m = n.midi + keyShiftSemitones;
        if (m < lo) lo = m;
        if (m > hi) hi = m;
      }
      minMidi = Math.max(36, lo - 4);
      maxMidi = Math.min(92, hi + 4);
      if (maxMidi - minMidi < 14) {
        const mid = Math.round((minMidi + maxMidi) / 2);
        minMidi = mid - 7;
        maxMidi = mid + 7;
      }
    }

    const midiToY = (midi: number) => {
      const norm = (midi - minMidi) / Math.max(1, maxMidi - minMidi);
      return h - 18 - norm * (h - 36);
    };

    const totalWindow = LOOKBEHIND_SEC + LOOKAHEAD_SEC;
    const playheadX = (LOOKBEHIND_SEC / totalWindow) * w;
    const timeToX = (t: number) => ((t - (currentTime - LOOKBEHIND_SEC)) / totalWindow) * w;

    // Horizontal pitch grid lines
    ctx.lineWidth = 1;
    for (let m = minMidi; m <= maxMidi; m++) {
      const y = midiToY(m);
      const isC = m % 12 === 0;
      ctx.strokeStyle = isC ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.035)";
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();

      if (isC || m % 12 === 5 || m % 12 === 9) {
        const oct = Math.floor(m / 12) - 1;
        const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
        ctx.fillStyle = "rgba(148,163,184,0.45)";
        ctx.font = "10px 'JetBrains Mono', monospace";
        ctx.fillText(`${names[m % 12]}${oct}`, 8, y + 3);
      }
    }

    // Subtle upcoming beat/second markers
    const firstSec = Math.floor(currentTime - LOOKBEHIND_SEC);
    const lastSec = Math.ceil(currentTime + LOOKAHEAD_SEC);
    for (let s = firstSec; s <= lastSec; s++) {
      if (s < 0) continue;
      const x = timeToX(s);
      ctx.strokeStyle = "rgba(255,255,255,0.04)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Draw target melody bars (piano roll)
    const barHeight = Math.max(12, Math.min(20, (h - 36) / (maxMidi - minMidi)));
    const tMin = currentTime - LOOKBEHIND_SEC - 0.5;
    const tMax = currentTime + LOOKAHEAD_SEC + 0.5;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.end < tMin || note.start > tMax) continue;

      const x1 = timeToX(note.start);
      const x2 = timeToX(note.end);
      const bw = Math.max(8, x2 - x1);
      const shiftedMidi = note.midi + keyShiftSemitones;
      const y = midiToY(shiftedMidi);

      const isActive = currentTime >= note.start && currentTime <= note.end;
      const isPast = note.end < currentTime;

      // Connector line to next note for pitch anticipation!
      if (i + 1 < notes.length) {
        const next = notes[i + 1];
        if (next.start - note.end < 0.7 && next.start < tMax) {
          const nx1 = timeToX(next.start);
          const ny = midiToY(next.midi + keyShiftSemitones);
          ctx.strokeStyle = "rgba(192, 132, 252, 0.28)";
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x1 + bw, y);
          ctx.lineTo(nx1, ny);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Glow for active or upcoming note
      if (isActive) {
        ctx.shadowColor = "#e879f9";
        ctx.shadowBlur = 16;
      } else {
        ctx.shadowBlur = 0;
      }

      const grad = ctx.createLinearGradient(x1, 0, x1 + bw, 0);
      if (isActive) {
        grad.addColorStop(0, "#f0abfc");
        grad.addColorStop(1, "#c084fc");
      } else if (isPast) {
        grad.addColorStop(0, "rgba(139, 92, 246, 0.32)");
        grad.addColorStop(1, "rgba(168, 85, 247, 0.25)");
      } else {
        grad.addColorStop(0, "rgba(168, 85, 247, 0.78)");
        grad.addColorStop(1, "rgba(56, 189, 248, 0.72)");
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x1, y - barHeight / 2, bw, barHeight, barHeight / 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Border
      ctx.strokeStyle = isActive ? "#ffffff" : "rgba(255,255,255,0.25)";
      ctx.lineWidth = isActive ? 1.5 : 1;
      ctx.stroke();

      // Label inside or above bar (syllable/word + note)
      if (bw > 24) {
        ctx.fillStyle = isPast ? "rgba(255,255,255,0.5)" : "#ffffff";
        ctx.font = "600 10px Inter, sans-serif";
        const label = note.word ? `${note.word}` : note.noteName;
        ctx.fillText(label, x1 + 6, y + 3.5, bw - 10);
      }
    }

    // Draw live mic pitch trail
    if (liveTrail.length > 1) {
      for (let i = 1; i < liveTrail.length; i++) {
        const p0 = liveTrail[i - 1];
        const p1 = liveTrail[i];
        if (p1.time < currentTime - LOOKBEHIND_SEC || p0.time > currentTime + 0.1) continue;
        if (p1.time - p0.time > 0.18) continue; // break across silences

        const x0 = timeToX(p0.time);
        const y0 = midiToY(p0.midi);
        const x1 = timeToX(p1.time);
        const y1 = midiToY(p1.midi);

        let color = "#38bdf8"; // neutral
        if (p1.hitState === "hit") color = "#34d399";
        else if (p1.hitState === "close") color = "#fbbf24";
        else if (p1.hitState === "miss") color = "#fb7185";

        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    // Playhead vertical laser line
    const phGrad = ctx.createLinearGradient(0, 0, 0, h);
    phGrad.addColorStop(0, "rgba(244, 114, 182, 0.1)");
    phGrad.addColorStop(0.5, "rgba(244, 114, 182, 0.95)");
    phGrad.addColorStop(1, "rgba(244, 114, 182, 0.1)");
    ctx.strokeStyle = phGrad;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, h);
    ctx.stroke();

    // Live cursor dot at latest mic sample
    const latest = liveTrail[liveTrail.length - 1];
    if (latest && Math.abs(latest.time - currentTime) < 0.2) {
      const cy = midiToY(latest.midi);
      const dotColor =
        latest.hitState === "hit"
          ? "#34d399"
          : latest.hitState === "close"
            ? "#fbbf24"
            : latest.hitState === "miss"
              ? "#fb7185"
              : "#38bdf8";
      ctx.shadowColor = dotColor;
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(playheadX, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = dotColor;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // Top-right legend
    ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
    ctx.beginPath();
    ctx.roundRect(w - 236, 10, 224, 24, 8);
    ctx.fill();
    ctx.font = "500 11px Inter, sans-serif";
    ctx.fillStyle = "#c084fc";
    ctx.fillText("● Guía", w - 224, 26);
    ctx.fillStyle = "#34d399";
    ctx.fillText("● Afinado", w - 172, 26);
    ctx.fillStyle = "#fbbf24";
    ctx.fillText("● Cerca", w - 108, 26);
    ctx.fillStyle = "#fb7185";
    ctx.fillText("● Desviado", w - 58, 26);

    if (!isPlaying && notes.length > 0 && currentTime < 0.05) {
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = "500 12px Inter, sans-serif";
      ctx.fillText("Pulsa Play o Espacio para ver la guía anticipada →", playheadX + 14, 26);
    }

    ctx.restore();
  }, [notes, currentTime, liveTrail, keyShiftSemitones, isPlaying]);

  return (
    <div className="relative w-full h-56 md:h-64 rounded-2xl overflow-hidden border border-white/10 shadow-2xl">
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
};
