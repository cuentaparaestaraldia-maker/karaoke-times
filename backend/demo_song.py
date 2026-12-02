import json
import math
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np

from pipeline import SAMPLE_RATE, midi_to_note_name, write_wav_stereo


def _midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def _adsr_env(n: int, sr: int, attack: float = 0.02, release: float = 0.08) -> np.ndarray:
    a = min(n // 2, int(attack * sr))
    r = min(n // 2, int(release * sr))
    env = np.ones(n, dtype=np.float32)
    if a > 0:
        env[:a] = np.linspace(0.0, 1.0, a, dtype=np.float32)
    if r > 0:
        env[-r:] = np.linspace(1.0, 0.0, r, dtype=np.float32)
    return env


def _synth_pad_chord(midis: List[int], dur: float, sr: int = SAMPLE_RATE) -> np.ndarray:
    n = int(dur * sr)
    t = np.arange(n, dtype=np.float32) / sr
    out = np.zeros(n, dtype=np.float32)
    for m in midis:
        f = _midi_to_hz(m)
        out += 0.35 * np.sin(2 * math.pi * f * t) + 0.12 * np.sin(4 * math.pi * f * t)
    out = out / max(1, len(midis))
    return out * _adsr_env(n, sr, attack=0.06, release=0.2)


def _synth_lead_vocal(midi: int, dur: float, sr: int = SAMPLE_RATE) -> np.ndarray:
    n = int(dur * sr)
    t = np.arange(n, dtype=np.float32) / sr
    f = _midi_to_hz(midi)
    # Gentle vocal-like vibrato after 120ms
    vib = 1.0 + 0.004 * np.sin(2 * math.pi * 5.2 * t) * np.clip((t - 0.12) * 4.0, 0.0, 1.0)
    phase = 2 * math.pi * np.cumsum(f * vib) / sr
    # Warm harmonic blend (fundamental + 2nd + 3rd formant-like)
    wave = (
        0.65 * np.sin(phase)
        + 0.25 * np.sin(2.0 * phase)
        + 0.10 * np.sin(3.0 * phase)
    )
    return (wave * 0.36 * _adsr_env(n, sr, attack=0.025, release=0.06)).astype(np.float32)


def generate_demo_song(song_dir: Path) -> Dict[str, Any]:
    """Generate a ready-to-sing 110 BPM synth-pop demo song with exact stems, notes, and word sync."""
    song_dir.mkdir(parents=True, exist_ok=True)
    bpm = 110.0
    beat = 60.0 / bpm  # ~0.5454s
    bar = beat * 4.0   # ~2.1818s
    total_bars = 16
    duration = total_bars * bar
    n_samples = int(duration * SAMPLE_RATE)

    inst_l = np.zeros(n_samples, dtype=np.float32)
    inst_r = np.zeros(n_samples, dtype=np.float32)
    vox = np.zeros(n_samples, dtype=np.float32)

    # Chord progression: Fmaj7 -> G6 -> Em7 -> Am7 (4 bars per cycle, 4 cycles)
    chords = [
        ([53, 57, 60, 64], 41),  # Fmaj7, bass F2
        ([55, 59, 62, 64], 43),  # G6, bass G2
        ([52, 55, 59, 62], 40),  # Em7, bass E2
        ([57, 60, 64, 67], 45),  # Am7, bass A2
    ]

    for b_idx in range(total_bars):
        chord_midis, bass_midi = chords[b_idx % 4]
        start_s = int(b_idx * bar * SAMPLE_RATE)
        pad = _synth_pad_chord(chord_midis, bar, SAMPLE_RATE)
        end_s = min(n_samples, start_s + len(pad))
        seg = pad[: end_s - start_s]
        inst_l[start_s:end_s] += seg * 0.65
        inst_r[start_s:end_s] += seg * 0.65

        # Bass pulses on beats 1, 2.5, 3
        for b_off, b_dur in [(0.0, 0.9), (1.5, 0.5), (2.0, 0.9), (3.0, 0.8)]:
            bs = int((b_idx * bar + b_off * beat) * SAMPLE_RATE)
            bf = _midi_to_hz(bass_midi)
            bn = int(b_dur * beat * SAMPLE_RATE)
            bt = np.arange(bn, dtype=np.float32) / SAMPLE_RATE
            bass = 0.28 * np.sin(2 * math.pi * bf * bt) * _adsr_env(bn, SAMPLE_RATE, 0.01, 0.08)
            be = min(n_samples, bs + bn)
            inst_l[bs:be] += bass[: be - bs]
            inst_r[bs:be] += bass[: be - bs]

        # Soft drums on each beat
        for step in range(4):
            ds = int((b_idx * bar + step * beat) * SAMPLE_RATE)
            # Kick on 0, 2
            if step in (0, 2):
                kn = int(0.16 * SAMPLE_RATE)
                kt = np.arange(kn, dtype=np.float32) / SAMPLE_RATE
                kf = 110.0 * np.exp(-kt * 22.0) + 42.0
                kick = 0.35 * np.sin(2 * math.pi * np.cumsum(kf) / SAMPLE_RATE) * np.exp(-kt * 12.0)
                ke = min(n_samples, ds + kn)
                inst_l[ds:ke] += kick[: ke - ds]
                inst_r[ds:ke] += kick[: ke - ds]
            # Snare/clap on 1, 3
            if step in (1, 3):
                sn = int(0.11 * SAMPLE_RATE)
                st = np.arange(sn, dtype=np.float32) / SAMPLE_RATE
                rng = np.random.default_rng(b_idx * 10 + step)
                snare = 0.14 * rng.standard_normal(sn).astype(np.float32) * np.exp(-st * 28.0)
                se = min(n_samples, ds + sn)
                inst_l[ds:se] += snare[: se - ds]
                inst_r[ds:se] += snare[: se - ds]

    # Vocal melody & lyrics starting at bar 2 (after 2-bar intro = ~4.36s countdown!)
    # Format: (bar_offset_beats, dur_beats, midi, word, line_idx)
    melody: List[Tuple[float, float, int, str, int]] = [
        # Line 0 (bars 2-3)
        (8.0, 0.9, 69, "Luces", 0),
        (9.0, 0.9, 71, "de", 0),
        (10.0, 1.4, 72, "neón", 0),
        (12.0, 0.9, 71, "brillan", 0),
        (13.0, 0.9, 69, "en", 0),
        (14.0, 1.4, 67, "mi", 0),
        (15.5, 1.0, 69, "voz,", 0),
        # Line 1 (bars 4-5)
        (16.5, 0.9, 69, "sigue", 1),
        (17.5, 0.9, 72, "el", 1),
        (18.5, 1.4, 74, "ritmo", 1),
        (20.0, 0.9, 72, "sin", 1),
        (21.0, 1.0, 71, "miedo", 1),
        (22.0, 1.8, 69, "hoy.", 1),
        # Line 2 (bars 6-7)
        (24.0, 0.9, 72, "Sube", 2),
        (25.0, 0.9, 74, "el", 2),
        (26.0, 1.4, 76, "tono", 2),
        (28.0, 0.9, 74, "con", 2),
        (29.0, 0.9, 72, "el", 2),
        (30.0, 1.8, 71, "corazón,", 2),
        # Line 3 (bars 8-10)
        (32.0, 0.9, 69, "canta", 3),
        (33.0, 0.9, 71, "fuerte", 3),
        (34.0, 1.4, 72, "esta", 3),
        (36.0, 1.4, 76, "canción,", 3),
        (38.0, 1.9, 74, "otra", 3),
        (40.0, 2.5, 72, "vez.", 3),
        # Line 4 (bars 11-13)
        (44.0, 0.9, 72, "No", 4),
        (45.0, 0.9, 74, "te", 4),
        (46.0, 1.4, 76, "pares", 4),
        (48.0, 0.9, 79, "ahora", 4),
        (49.0, 0.9, 76, "que", 4),
        (50.0, 1.8, 74, "suena", 4),
        (52.0, 2.5, 72, "bien.", 4),
    ]

    pitch_notes: List[Dict[str, Any]] = []
    lines_map: Dict[int, List[Dict[str, Any]]] = {}

    for b_pos, b_dur, midi, word, line_idx in melody:
        start_t = b_pos * beat
        dur_t = b_dur * beat
        end_t = start_t + dur_t
        vs = int(start_s_val := start_t * SAMPLE_RATE)
        tone = _synth_lead_vocal(midi, dur_t, SAMPLE_RATE)
        ve = min(n_samples, vs + len(tone))
        vox[vs:ve] += tone[: ve - vs]

        pitch_notes.append(
            {
                "start": round(start_t, 3),
                "end": round(end_t, 3),
                "midi": midi,
                "noteName": midi_to_note_name(midi),
                "confidence": 1.0,
                "word": word,
            }
        )
        lines_map.setdefault(line_idx, []).append(
            {"text": word, "start": round(start_t, 3), "end": round(end_t, 3)}
        )

    lyrics: List[Dict[str, Any]] = []
    for idx in sorted(lines_map.keys()):
        words = lines_map[idx]
        lyrics.append(
            {
                "start": words[0]["start"],
                "end": words[-1]["end"],
                "text": " ".join(w["text"] for w in words),
                "words": words,
            }
        )

    write_wav_stereo(song_dir / "instrumental.wav", np.stack([inst_l, inst_r], axis=0), SAMPLE_RATE)
    write_wav_stereo(song_dir / "vocals.wav", np.stack([vox, vox], axis=0), SAMPLE_RATE)

    meta = {
        "id": "demo-neon-midnight",
        "title": "Neon Midnight (Demo)",
        "artist": "Karaoke Times Studio",
        "duration": round(duration, 3),
        "sampleRate": SAMPLE_RATE,
        "separationEngine": "studio-multitrack",
        "pitchEngine": "exact-midi",
        "lyrics": lyrics,
        "pitchNotes": pitch_notes,
        "status": "ready",
    }
    (song_dir / "package.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta
