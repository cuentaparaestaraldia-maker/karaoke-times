import { detectPitchYIN, midiToNoteName } from "./pitchDetector";
import { LyricLine, LyricWord, PitchNote, SongPackage } from "../types";

export interface LocalSongEntry {
  pkg: SongPackage;
  instrumentalBuffer: AudioBuffer;
  vocalsBuffer: AudioBuffer;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function adsrEnvelope(n: number, sr: number, attack = 0.02, release = 0.08): Float32Array {
  const env = new Float32Array(n);
  env.fill(1);
  const a = Math.min(Math.floor(n / 2), Math.floor(attack * sr));
  const r = Math.min(Math.floor(n / 2), Math.floor(release * sr));
  for (let i = 0; i < a; i++) env[i] = i / Math.max(1, a);
  for (let i = 0; i < r; i++) env[n - r + i] = 1 - i / Math.max(1, r);
  return env;
}

function synthPadChord(midis: number[], dur: number, sr: number): Float32Array {
  const n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const env = adsrEnvelope(n, sr, 0.06, 0.2);
  const invLen = 1 / Math.max(1, midis.length);

  for (const m of midis) {
    const f = midiToHz(m);
    const w1 = (2 * Math.PI * f) / sr;
    const w2 = (4 * Math.PI * f) / sr;
    for (let i = 0; i < n; i++) {
      out[i] += (0.35 * Math.sin(w1 * i) + 0.12 * Math.sin(w2 * i)) * invLen;
    }
  }
  for (let i = 0; i < n; i++) out[i] *= env[i];
  return out;
}

function synthLeadVocal(midi: number, dur: number, sr: number): Float32Array {
  const n = Math.floor(dur * sr);
  const out = new Float32Array(n);
  const env = adsrEnvelope(n, sr, 0.025, 0.06);
  const f = midiToHz(midi);
  let phase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const vibDepth = Math.max(0, Math.min(1, (t - 0.12) * 4));
    const instFreq = f * (1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t) * vibDepth);
    phase += (2 * Math.PI * instFreq) / sr;
    const wave =
      0.65 * Math.sin(phase) +
      0.25 * Math.sin(2 * phase) +
      0.1 * Math.sin(3 * phase);
    out[i] = wave * 0.36 * env[i];
  }
  return out;
}

/**
 * Generates the ready-to-sing 110 BPM synth-pop demo song directly in Web Audio.
 */
export function generateClientDemoSong(ctx: AudioContext): LocalSongEntry {
  const sr = ctx.sampleRate;
  const bpm = 110;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const totalBars = 16;
  const duration = totalBars * bar;
  const nSamples = Math.floor(duration * sr);

  const instL = new Float32Array(nSamples);
  const instR = new Float32Array(nSamples);
  const vox = new Float32Array(nSamples);

  const chords: Array<[number[], number]> = [
    [[53, 57, 60, 64], 41], // Fmaj7
    [[55, 59, 62, 64], 43], // G6
    [[52, 55, 59, 62], 40], // Em7
    [[57, 60, 64, 67], 45], // Am7
  ];

  // Deterministic pseudo-random for crisp snare
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  for (let bIdx = 0; bIdx < totalBars; bIdx++) {
    const [chordMidis, bassMidi] = chords[bIdx % 4];
    const startS = Math.floor(bIdx * bar * sr);
    const pad = synthPadChord(chordMidis, bar, sr);
    const endS = Math.min(nSamples, startS + pad.length);
    for (let i = startS; i < endS; i++) {
      const v = pad[i - startS] * 0.65;
      instL[i] += v;
      instR[i] += v;
    }

    const bassPattern: Array<[number, number]> = [
      [0.0, 0.9],
      [1.5, 0.5],
      [2.0, 0.9],
      [3.0, 0.8],
    ];
    for (const [bOff, bDur] of bassPattern) {
      const bs = Math.floor((bIdx * bar + bOff * beat) * sr);
      const bf = midiToHz(bassMidi);
      const bn = Math.floor(bDur * beat * sr);
      const benv = adsrEnvelope(bn, sr, 0.01, 0.08);
      const be = Math.min(nSamples, bs + bn);
      for (let i = bs; i < be; i++) {
        const k = i - bs;
        const v = 0.28 * Math.sin((2 * Math.PI * bf * k) / sr) * benv[k];
        instL[i] += v;
        instR[i] += v;
      }
    }

    for (let step = 0; step < 4; step++) {
      const ds = Math.floor((bIdx * bar + step * beat) * sr);
      if (step === 0 || step === 2) {
        const kn = Math.floor(0.16 * sr);
        const ke = Math.min(nSamples, ds + kn);
        let kPhase = 0;
        for (let i = ds; i < ke; i++) {
          const kt = (i - ds) / sr;
          const kf = 110 * Math.exp(-kt * 22) + 42;
          kPhase += (2 * Math.PI * kf) / sr;
          const kick = 0.35 * Math.sin(kPhase) * Math.exp(-kt * 12);
          instL[i] += kick;
          instR[i] += kick;
        }
      } else {
        const sn = Math.floor(0.11 * sr);
        const se = Math.min(nSamples, ds + sn);
        for (let i = ds; i < se; i++) {
          const st = (i - ds) / sr;
          const snare = 0.14 * nextRand() * Math.exp(-st * 28);
          instL[i] += snare;
          instR[i] += snare;
        }
      }
    }
  }

  const melody: Array<[number, number, number, string, number]> = [
    [8.0, 0.9, 69, "Luces", 0],
    [9.0, 0.9, 71, "de", 0],
    [10.0, 1.4, 72, "neón", 0],
    [12.0, 0.9, 71, "brillan", 0],
    [13.0, 0.9, 69, "en", 0],
    [14.0, 1.4, 67, "mi", 0],
    [15.5, 1.0, 69, "voz,", 0],

    [16.5, 0.9, 69, "sigue", 1],
    [17.5, 0.9, 72, "el", 1],
    [18.5, 1.4, 74, "ritmo", 1],
    [20.0, 0.9, 72, "sin", 1],
    [21.0, 1.0, 71, "miedo", 1],
    [22.0, 1.8, 69, "hoy.", 1],

    [24.0, 0.9, 72, "Sube", 2],
    [25.0, 0.9, 74, "el", 2],
    [26.0, 1.4, 76, "tono", 2],
    [28.0, 0.9, 74, "con", 2],
    [29.0, 0.9, 72, "el", 2],
    [30.0, 1.8, 71, "corazón,", 2],

    [32.0, 0.9, 69, "canta", 3],
    [33.0, 0.9, 71, "fuerte", 3],
    [34.0, 1.4, 72, "esta", 3],
    [36.0, 1.4, 76, "canción,", 3],
    [38.0, 1.9, 74, "otra", 3],
    [40.0, 2.5, 72, "vez.", 3],

    [44.0, 0.9, 72, "No", 4],
    [45.0, 0.9, 74, "te", 4],
    [46.0, 1.4, 76, "pares", 4],
    [48.0, 0.9, 79, "ahora", 4],
    [49.0, 0.9, 76, "que", 4],
    [50.0, 1.8, 74, "suena", 4],
    [52.0, 2.5, 72, "bien.", 4],
  ];

  const pitchNotes: PitchNote[] = [];
  const linesMap = new Map<number, LyricWord[]>();

  for (const [bPos, bDur, midi, word, lineIdx] of melody) {
    const startT = bPos * beat;
    const durT = bDur * beat;
    const endT = startT + durT;
    const vs = Math.floor(startT * sr);
    const tone = synthLeadVocal(midi, durT, sr);
    const ve = Math.min(nSamples, vs + tone.length);
    for (let i = vs; i < ve; i++) {
      vox[i] += tone[i - vs];
    }

    pitchNotes.push({
      start: Number(startT.toFixed(3)),
      end: Number(endT.toFixed(3)),
      midi,
      noteName: midiToNoteName(midi),
      confidence: 1.0,
      word,
    });

    const arr = linesMap.get(lineIdx) ?? [];
    arr.push({
      text: word,
      start: Number(startT.toFixed(3)),
      end: Number(endT.toFixed(3)),
    });
    linesMap.set(lineIdx, arr);
  }

  const lyrics: LyricLine[] = Array.from(linesMap.keys())
    .sort((a, b) => a - b)
    .map((idx) => {
      const words = linesMap.get(idx)!;
      return {
        start: words[0].start,
        end: words[words.length - 1].end,
        text: words.map((w) => w.text).join(" "),
        words,
      };
    });

  const instrumentalBuffer = ctx.createBuffer(2, nSamples, sr);
  instrumentalBuffer.getChannelData(0).set(instL);
  instrumentalBuffer.getChannelData(1).set(instR);

  const vocalsBuffer = ctx.createBuffer(2, nSamples, sr);
  vocalsBuffer.getChannelData(0).set(vox);
  vocalsBuffer.getChannelData(1).set(vox);

  const pkg: SongPackage = {
    id: "demo-neon-midnight",
    title: "Neon Midnight (Demo)",
    artist: "Karaoke Times Studio",
    duration: Number(duration.toFixed(3)),
    sampleRate: sr,
    separationEngine: "studio-multitrack (browser)",
    pitchEngine: "exact-midi",
    lyrics,
    pitchNotes,
    status: "ready",
  };

  return { pkg, instrumentalBuffer, vocalsBuffer };
}

/**
 * Separates vocals and instrumental directly in the browser using
 * Mid-Side decomposition + native Web Audio OfflineAudioContext vocal-band filtering.
 */
async function separateStemsInBrowser(
  ctx: AudioContext,
  decoded: AudioBuffer
): Promise<{ instrumentalBuffer: AudioBuffer; vocalsBuffer: AudioBuffer }> {
  const sr = decoded.sampleRate;
  const len = decoded.length;
  const left = decoded.getChannelData(0);
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;

  const mid = new Float32Array(len);
  const side = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    mid[i] = 0.5 * (left[i] + right[i]);
    side[i] = 0.5 * (left[i] - right[i]);
  }

  // Isolate vocal frequency band (170 Hz - 4200 Hz) from the center (Mid) channel
  const offline = new OfflineAudioContext(1, len, sr);
  const midBuf = offline.createBuffer(1, len, sr);
  midBuf.getChannelData(0).set(mid);

  const src = offline.createBufferSource();
  src.buffer = midBuf;

  const hp = offline.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 175;
  hp.Q.value = 0.7;

  const lp = offline.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 4200;
  lp.Q.value = 0.7;

  src.connect(hp);
  hp.connect(lp);
  lp.connect(offline.destination);
  src.start(0);

  const renderedVocal = await offline.startRendering();
  const vocalMono = renderedVocal.getChannelData(0);

  const instBuf = ctx.createBuffer(2, len, sr);
  const instL = instBuf.getChannelData(0);
  const instR = instBuf.getChannelData(1);

  const voxBuf = ctx.createBuffer(2, len, sr);
  const voxL = voxBuf.getChannelData(0);
  const voxR = voxBuf.getChannelData(1);

  // Subtract attenuated center vocal band while keeping full stereo instruments + bass/kick
  const vocalCancel = 0.85;
  const sideBoost = 1.15;

  for (let i = 0; i < len; i++) {
    const v = vocalMono[i];
    const residualMid = mid[i] - v * vocalCancel;
    const s = side[i] * sideBoost;
    instL[i] = Math.max(-0.99, Math.min(0.99, residualMid + s));
    instR[i] = Math.max(-0.99, Math.min(0.99, residualMid - s));
    voxL[i] = v;
    voxR[i] = v;
  }

  return { instrumentalBuffer: instBuf, vocalsBuffer: voxBuf };
}

/**
 * Extracts quantized PitchNote bars from the isolated vocal buffer using YIN.
 * Yields periodically so the browser UI stays responsive.
 */
async function extractPitchNotesInBrowser(
  vocalsBuffer: AudioBuffer,
  onProgress?: (pct: number) => void
): Promise<PitchNote[]> {
  const sr = vocalsBuffer.sampleRate;
  const mono = vocalsBuffer.getChannelData(0);
  const frameLen = 2048;
  const hopLen = Math.floor(sr * 0.032); // ~32ms frames
  const totalFrames = Math.max(1, Math.floor((mono.length - frameLen) / hopLen));

  const frames: Array<[number, number, number]> = [];
  const slice = new Float32Array(frameLen);

  for (let f = 0; f < totalFrames; f++) {
    const start = f * hopLen;
    slice.set(mono.subarray(start, start + frameLen));
    const t = start / sr;
    const res = detectPitchYIN(slice, sr, 0.16);
    if (res && res.clarity > 0.5) {
      const midi = Math.round(res.midi);
      if (midi >= 36 && midi <= 88) {
        frames.push([t, midi, res.clarity]);
      } else {
        frames.push([t, 0, 0]);
      }
    } else {
      frames.push([t, 0, 0]);
    }

    if (f % 140 === 0) {
      onProgress?.(Math.round((f / totalFrames) * 100));
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  onProgress?.(100);

  const notes: PitchNote[] = [];
  const dt = hopLen / sr;
  let curMidi = 0;
  let curStart = 0;
  let confSum = 0;
  let confCnt = 0;

  const flush = (endT: number) => {
    if (curMidi !== 0 && endT - curStart >= 0.09) {
      notes.push({
        start: Number(curStart.toFixed(3)),
        end: Number(endT.toFixed(3)),
        midi: curMidi,
        noteName: midiToNoteName(curMidi),
        confidence: Number((confSum / Math.max(1, confCnt)).toFixed(2)),
      });
    }
    curMidi = 0;
    confSum = 0;
    confCnt = 0;
  };

  for (const [t, midi, conf] of frames) {
    if (midi === 0) {
      flush(t);
    } else if (curMidi === 0) {
      curMidi = midi;
      curStart = t;
      confSum = conf;
      confCnt = 1;
    } else if (midi === curMidi) {
      confSum += conf;
      confCnt += 1;
    } else {
      flush(t);
      curMidi = midi;
      curStart = t;
      confSum = conf;
      confCnt = 1;
    }
  }
  if (frames.length > 0) {
    flush(frames[frames.length - 1][0] + dt);
  }
  return notes;
}

const LRC_LINE_RE = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/;
const WORD_TIME_RE = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)/g;

function parseTs(m: string, s: string, ms?: string): number {
  const frac = ms ? Number(ms) / Math.pow(10, ms.length) : 0;
  return Number(m) * 60 + Number(s) + frac;
}

function parseOrAlignLyrics(
  lyricsText: string,
  duration: number,
  notes: PitchNote[]
): LyricLine[] {
  const trimmed = lyricsText.trim();
  if (!trimmed) return [];

  const rawLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const lrcEntries: Array<[number, string]> = [];
  for (const ln of rawLines) {
    const m = ln.match(LRC_LINE_RE);
    if (m) {
      const t = parseTs(m[1], m[2], m[3]);
      const text = m[4].trim();
      if (text) lrcEntries.push([t, text]);
    }
  }

  if (lrcEntries.length > 0) {
    lrcEntries.sort((a, b) => a[0] - b[0]);
    return lrcEntries.map(([startT, text], idx) => {
      const nextStart =
        idx + 1 < lrcEntries.length ? lrcEntries[idx + 1][0] - 0.05 : Math.min(duration, startT + 4.5);
      const endT = Math.max(startT + 0.5, nextStart);

      const matches = Array.from(text.matchAll(WORD_TIME_RE));
      let words: LyricWord[] = [];
      if (matches.length > 0) {
        words = matches
          .map((wm, wIdx) => {
            const wStart = parseTs(wm[1], wm[2], wm[3]);
            const wEnd =
              wIdx + 1 < matches.length
                ? parseTs(matches[wIdx + 1][1], matches[wIdx + 1][2], matches[wIdx + 1][3])
                : endT;
            return {
              text: wm[4].trim(),
              start: Number(wStart.toFixed(3)),
              end: Number(Math.max(wStart + 0.1, wEnd).toFixed(3)),
            };
          })
          .filter((w) => w.text.length > 0);
      } else {
        const tokens = text.split(/\s+/);
        const totalChars = tokens.reduce((acc, tok) => acc + Math.max(1, tok.length), 0);
        let cursor = startT;
        const span = Math.max(0.4, endT - startT);
        words = tokens.map((tok) => {
          const wDur = span * (Math.max(1, tok.length) / totalChars);
          const item = {
            text: tok,
            start: Number(cursor.toFixed(3)),
            end: Number((cursor + wDur).toFixed(3)),
          };
          cursor += wDur;
          return item;
        });
      }

      return {
        start: Number(startT.toFixed(3)),
        end: Number(endT.toFixed(3)),
        text: words.map((w) => w.text).join(" "),
        words,
      };
    });
  }

  // Plain text fallback across vocal activity window
  const vStart = notes.length > 0 ? notes[0].start : 1.5;
  const vEnd =
    notes.length > 0
      ? notes[notes.length - 1].end
      : Math.max(duration - 1.5, vStart + rawLines.length * 3);
  const span = Math.max(2, vEnd - vStart);
  const lineDur = span / rawLines.length;

  return rawLines.map((text, idx) => {
    const ls = vStart + idx * lineDur;
    const le = ls + lineDur * 0.92;
    const tokens = text.split(/\s+/);
    const totalChars = tokens.reduce((acc, tok) => acc + Math.max(1, tok.length), 0);
    let cursor = ls;
    const words = tokens.map((tok) => {
      const wDur = (le - ls) * (Math.max(1, tok.length) / totalChars);
      const item = {
        text: tok,
        start: Number(cursor.toFixed(3)),
        end: Number((cursor + wDur).toFixed(3)),
      };
      cursor += wDur;
      return item;
    });
    return {
      start: Number(ls.toFixed(3)),
      end: Number(le.toFixed(3)),
      text,
      words,
    };
  });
}

/**
 * Full client-side song import pipeline:
 * File -> decodeAudioData -> Mid-Side+Filter stem separation -> YIN pitch notes -> lyric sync.
 */
export async function importSongInBrowser(
  ctx: AudioContext,
  file: File,
  title: string,
  artist: string,
  lyricsText: string,
  onStatus?: (msg: string) => void
): Promise<LocalSongEntry> {
  onStatus?.("Decodificando audio...");
  const arrayBuf = await file.arrayBuffer();
  const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));

  onStatus?.("Separando voz e instrumental...");
  const { instrumentalBuffer, vocalsBuffer } = await separateStemsInBrowser(ctx, decoded);

  onStatus?.("Analizando melodía (YIN)...");
  const pitchNotes = await extractPitchNotesInBrowser(vocalsBuffer, (pct) => {
    onStatus?.(`Analizando melodía (YIN)... ${pct}%`);
  });

  onStatus?.("Sincronizando letra...");
  const lyrics = parseOrAlignLyrics(lyricsText, decoded.duration, pitchNotes);

  const id = `local-${Date.now().toString(36)}`;
  const pkg: SongPackage = {
    id,
    title: title.trim() || file.name.replace(/\.[^/.]+$/, ""),
    artist: artist.trim() || "Artista desconocido",
    duration: Number(decoded.duration.toFixed(3)),
    sampleRate: decoded.sampleRate,
    separationEngine: "web-audio-midside",
    pitchEngine: "yin-browser",
    lyrics,
    pitchNotes,
    status: "ready",
  };

  return { pkg, instrumentalBuffer, vocalsBuffer };
}
