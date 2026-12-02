const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function hzToMidiFloat(hz: number): number {
  if (hz <= 0) return 0;
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const octave = Math.floor(rounded / 12) - 1;
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  return `${name}${octave}`;
}

export interface DetectedPitch {
  hz: number;
  midi: number;
  noteName: string;
  clarity: number;
}

/**
 * Real-time YIN pitch detector on a time-domain Float32Array buffer.
 * Optimized for low-latency live singing feedback (75 Hz - 950 Hz).
 */
export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  threshold = 0.16
): DetectedPitch | null {
  const n = buffer.length;
  let rms = 0;
  for (let i = 0; i < n; i++) {
    rms += buffer[i] * buffer[i];
  }
  rms = Math.sqrt(rms / n);
  if (rms < 0.01) return null;

  const minTau = Math.max(2, Math.floor(sampleRate / 950));
  const maxTau = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 75));
  if (maxTau <= minTau) return null;

  const half = Math.floor(n / 2);
  const diff = new Float32Array(maxTau + 1);

  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const delta = buffer[i] - buffer[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  let bestTau = 0;
  for (let tau = minTau; tau < maxTau - 1; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === 0) {
    let minVal = 1;
    let minIdx = 0;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        minIdx = tau;
      }
    }
    if (minVal > 0.32) return null;
    bestTau = minIdx;
  }

  // Parabolic interpolation for sub-sample accuracy
  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < maxTau - 1) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      refinedTau = bestTau + (s0 - s2) / denom;
    }
  }

  const hz = sampleRate / refinedTau;
  const clarity = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  if (hz < 70 || hz > 1000 || clarity < 0.55) return null;

  const midi = hzToMidiFloat(hz);
  return {
    hz,
    midi,
    noteName: midiToNoteName(midi),
    clarity,
  };
}
