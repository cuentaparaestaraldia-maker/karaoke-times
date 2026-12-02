import json
import math
import os
import re
import shutil
import subprocess
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import av
import numpy as np

SAMPLE_RATE = 44100
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]


def midi_to_note_name(midi: int) -> str:
    octave = (midi // 12) - 1
    name = NOTE_NAMES[midi % 12]
    return f"{name}{octave}"


def hz_to_midi(hz: float) -> float:
    if hz <= 0:
        return 0.0
    return 69.0 + 12.0 * math.log2(hz / 440.0)


def decode_audio_to_stereo(input_path: Path, target_sr: int = SAMPLE_RATE) -> np.ndarray:
    """Decode any audio file supported by FFmpeg/PyAV into float32 stereo [2, N]."""
    container = av.open(str(input_path))
    resampler = av.AudioResampler(format="fltp", layout="stereo", rate=target_sr)
    chunks: List[np.ndarray] = []

    for frame in container.decode(audio=0):
        resampled = resampler.resample(frame)
        for rf in resampled:
            arr = rf.to_ndarray()  # shape: (2, samples)
            chunks.append(arr.astype(np.float32))

    # Flush resampler
    for rf in resampler.resample(None):
        arr = rf.to_ndarray()
        chunks.append(arr.astype(np.float32))

    container.close()
    if not chunks:
        raise ValueError("No audio frames decoded from file.")
    audio = np.concatenate(chunks, axis=1)
    # Normalize peak slightly below 1.0 to avoid clipping
    peak = float(np.max(np.abs(audio)))
    if peak > 0.99:
        audio = audio * (0.95 / peak)
    return audio


def write_wav_stereo(path: Path, stereo: np.ndarray, sr: int = SAMPLE_RATE) -> None:
    """Write float32 [2, N] array to 16-bit PCM WAV."""
    clipped = np.clip(stereo, -1.0, 1.0)
    pcm = (clipped.T * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def separate_stems(
    input_path: Path, out_dir: Path, stereo: np.ndarray, sr: int = SAMPLE_RATE
) -> Tuple[Path, Path, str]:
    """
    Separate vocals & instrumental.
    1) Try Demucs (`htdemucs`) if installed for studio-grade AI separation.
    2) Fallback to fast Mid-Side + Vocal-Band attenuation DSP so it works immediately offline.
    """
    inst_path = out_dir / "instrumental.wav"
    vox_path = out_dir / "vocals.wav"

    if shutil.which("demucs") is not None:
        try:
            tmp_dir = out_dir / "_demucs_tmp"
            tmp_dir.mkdir(parents=True, exist_ok=True)
            subprocess.run(
                [
                    "demucs",
                    "--two-stems=vocals",
                    "-n",
                    "htdemucs",
                    "-o",
                    str(tmp_dir),
                    str(input_path),
                ],
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            stem_dir = tmp_dir / "htdemucs" / input_path.stem
            no_vocals = stem_dir / "no_vocals.wav"
            vocals = stem_dir / "vocals.wav"
            if no_vocals.exists() and vocals.exists():
                shutil.move(str(no_vocals), str(inst_path))
                shutil.move(str(vocals), str(vox_path))
                shutil.rmtree(tmp_dir, ignore_errors=True)
                return inst_path, vox_path, "demucs-htdemucs"
        except Exception:
            pass

    # Fast DSP fallback: Mid-Side separation + FFT vocal-band attenuation
    left = stereo[0]
    right = stereo[1]
    mid = 0.5 * (left + right)
    side = 0.5 * (left - right)

    # FFT filter on mid channel to separate vocal band (180 Hz - 4200 Hz)
    n = len(mid)
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    mid_fft = np.fft.rfft(mid)

    # Smooth vocal mask
    vocal_mask = np.zeros_like(freqs, dtype=np.float32)
    in_band = (freqs >= 160.0) & (freqs <= 4500.0)
    vocal_mask[in_band] = 0.82
    # Fade edges
    low_edge = (freqs >= 100.0) & (freqs < 160.0)
    vocal_mask[low_edge] = 0.82 * ((freqs[low_edge] - 100.0) / 60.0)
    high_edge = (freqs > 4500.0) & (freqs <= 6500.0)
    vocal_mask[high_edge] = 0.82 * (1.0 - (freqs[high_edge] - 4500.0) / 2000.0)

    extracted_vocal_mono = np.fft.irfft(mid_fft * vocal_mask, n=n).astype(np.float32)
    residual_mid = np.fft.irfft(mid_fft * (1.0 - vocal_mask), n=n).astype(np.float32)

    inst_left = residual_mid + side * 1.15
    inst_right = residual_mid - side * 1.15
    instrumental = np.stack([inst_left, inst_right], axis=0)
    vocals = np.stack([extracted_vocal_mono, extracted_vocal_mono], axis=0)

    write_wav_stereo(inst_path, instrumental, sr)
    write_wav_stereo(vox_path, vocals, sr)
    return inst_path, vox_path, "dsp-midside-fft"


def yin_pitch_frame(frame: np.ndarray, sr: int, fmin: float = 75.0, fmax: float = 950.0, threshold: float = 0.15) -> Tuple[float, float]:
    """Vectorized YIN pitch detector for a single audio frame. Returns (hz, confidence)."""
    n = len(frame)
    max_tau = min(n // 2, int(sr / fmin))
    min_tau = max(2, int(sr / fmax))
    if max_tau <= min_tau:
        return 0.0, 0.0

    # Check RMS energy first
    rms = float(np.sqrt(np.mean(frame * frame)))
    if rms < 0.012:
        return 0.0, 0.0

    # Autocorrelation via FFT for O(N log N) speed
    fft_size = 1 << (2 * n - 1).bit_length()
    f_fft = np.fft.rfft(frame, n=fft_size)
    acf = np.fft.irfft(f_fft * np.conj(f_fft), n=fft_size)[:n]

    # Difference function d(tau) = E0 + E_tau - 2*acf(tau)
    sq = frame * frame
    cum_sq = np.concatenate(([0.0], np.cumsum(sq)))
    taus = np.arange(0, max_tau + 1)
    # Valid window length W = n - max_tau
    w = n - max_tau
    e0 = cum_sq[w]
    e_tau = cum_sq[taus + w] - cum_sq[taus]
    d = np.maximum(0.0, e0 + e_tau - 2.0 * acf[: max_tau + 1])

    # Cumulative mean normalized difference function (CMNDF)
    cmndf = np.ones_like(d)
    running_sum = np.cumsum(d[1:])
    cmndf[1:] = d[1:] * np.arange(1, len(d)) / np.maximum(running_sum, 1e-12)

    # Search for first local minimum below threshold
    tau = min_tau
    best_tau = 0
    while tau < max_tau - 1:
        if cmndf[tau] < threshold:
            while tau + 1 < max_tau and cmndf[tau + 1] < cmndf[tau]:
                tau += 1
            best_tau = tau
            break
        tau += 1

    if best_tau == 0:
        sub = cmndf[min_tau:max_tau]
        if len(sub) == 0:
            return 0.0, 0.0
        idx = int(np.argmin(sub)) + min_tau
        if cmndf[idx] > 0.35:
            return 0.0, 0.0
        best_tau = idx

    # Parabolic interpolation
    if 1 <= best_tau < max_tau - 1:
        s0, s1, s2 = cmndf[best_tau - 1], cmndf[best_tau], cmndf[best_tau + 1]
        denom = 2.0 * (2.0 * s1 - s2 - s0)
        if abs(denom) > 1e-9:
            best_tau_f = best_tau + (s0 - s2) / denom
        else:
            best_tau_f = float(best_tau)
    else:
        best_tau_f = float(best_tau)

    hz = sr / max(best_tau_f, 1.0)
    conf = max(0.0, min(1.0, 1.0 - float(cmndf[best_tau])))
    return hz, conf


def extract_pitch_notes(vocals_wav: Path, sr: int = SAMPLE_RATE) -> List[Dict[str, Any]]:
    """Extract quantized musical note bars from the vocal stem for the piano roll."""
    with wave.open(str(vocals_wav), "rb") as wf:
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)
        n_ch = wf.getnchannels()
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if n_ch == 2:
        mono = 0.5 * (samples[0::2] + samples[1::2])
    else:
        mono = samples

    frame_len = 2048
    hop_len = 882  # ~20ms at 44.1kHz
    frames_midi: List[Tuple[float, int, float]] = []

    for start in range(0, len(mono) - frame_len, hop_len):
        t = start / sr
        hz, conf = yin_pitch_frame(mono[start : start + frame_len], sr)
        if hz > 0 and conf > 0.45:
            midi = int(round(hz_to_midi(hz)))
            if 36 <= midi <= 88:
                frames_midi.append((t, midi, conf))
                continue
        frames_midi.append((t, 0, 0.0))

    # Group consecutive frames with same MIDI (±1 semitone tolerance smoothed) into notes
    notes: List[Dict[str, Any]] = []
    dt = hop_len / sr
    cur_midi = 0
    cur_start = 0.0
    cur_confs: List[float] = []

    for t, midi, conf in frames_midi:
        if midi == 0:
            if cur_midi != 0 and (t - cur_start) >= 0.08:
                notes.append(
                    {
                        "start": round(cur_start, 3),
                        "end": round(t, 3),
                        "midi": cur_midi,
                        "noteName": midi_to_note_name(cur_midi),
                        "confidence": round(float(np.mean(cur_confs)), 2),
                    }
                )
            cur_midi = 0
            cur_confs = []
        else:
            if cur_midi == 0:
                cur_midi = midi
                cur_start = t
                cur_confs = [conf]
            elif abs(midi - cur_midi) <= 0:
                cur_confs.append(conf)
            else:
                if (t - cur_start) >= 0.08:
                    notes.append(
                        {
                            "start": round(cur_start, 3),
                            "end": round(t, 3),
                            "midi": cur_midi,
                            "noteName": midi_to_note_name(cur_midi),
                            "confidence": round(float(np.mean(cur_confs)), 2),
                        }
                    )
                cur_midi = midi
                cur_start = t
                cur_confs = [conf]

    if cur_midi != 0 and len(frames_midi) > 0:
        end_t = frames_midi[-1][0] + dt
        if (end_t - cur_start) >= 0.08:
            notes.append(
                {
                    "start": round(cur_start, 3),
                    "end": round(end_t, 3),
                    "midi": cur_midi,
                    "noteName": midi_to_note_name(cur_midi),
                    "confidence": round(float(np.mean(cur_confs)), 2),
                }
            )

    return notes


LRC_LINE_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)")
WORD_TIME_RE = re.compile(r"<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]+)")


def _parse_ts(m: str, s: str, ms: Optional[str]) -> float:
    frac = 0.0
    if ms:
        frac = int(ms) / (10 ** len(ms))
    return int(m) * 60 + int(s) + frac


def parse_or_align_lyrics(
    lyrics_text: Optional[str], duration: float, notes: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """
    Parse LRC (with optional <mm:ss.xx> word timestamps) or align plain lyrics
    to detected vocal activity windows.
    """
    if not lyrics_text or not lyrics_text.strip():
        return []

    raw_lines = [ln.strip() for ln in lyrics_text.splitlines() if ln.strip()]
    lrc_entries: List[Tuple[float, str]] = []

    for ln in raw_lines:
        m = LRC_LINE_RE.match(ln)
        if m:
            t = _parse_ts(m.group(1), m.group(2), m.group(3))
            text = m.group(4).strip()
            if text:
                lrc_entries.append((t, text))

    lines_out: List[Dict[str, Any]] = []

    if lrc_entries:
        lrc_entries.sort(key=lambda x: x[0])
        for idx, (start_t, text) in enumerate(lrc_entries):
            end_t = lrc_entries[idx + 1][0] - 0.05 if idx + 1 < len(lrc_entries) else min(duration, start_t + 4.5)
            end_t = max(start_t + 0.5, end_t)

            # Check for enhanced LRC word tags <mm:ss.xx>
            word_matches = WORD_TIME_RE.findall(text)
            words: List[Dict[str, Any]] = []
            if word_matches:
                for w_idx, (wm, ws, wms, wtxt) in enumerate(word_matches):
                    w_start = _parse_ts(wm, ws, wms)
                    w_end = (
                        _parse_ts(word_matches[w_idx + 1][0], word_matches[w_idx + 1][1], word_matches[w_idx + 1][2])
                        if w_idx + 1 < len(word_matches)
                        else end_t
                    )
                    clean = wtxt.strip()
                    if clean:
                        words.append(
                            {"text": clean, "start": round(w_start, 3), "end": round(max(w_start + 0.1, w_end), 3)}
                        )
            else:
                tokens = text.split()
                total_chars = sum(max(1, len(tok)) for tok in tokens)
                cursor = start_t
                span = max(0.4, end_t - start_t)
                for tok in tokens:
                    w_dur = span * (max(1, len(tok)) / total_chars)
                    words.append(
                        {"text": tok, "start": round(cursor, 3), "end": round(cursor + w_dur, 3)}
                    )
                    cursor += w_dur

            clean_line_text = " ".join(w["text"] for w in words)
            lines_out.append(
                {
                    "start": round(start_t, 3),
                    "end": round(end_t, 3),
                    "text": clean_line_text,
                    "words": words,
                }
            )
        return lines_out

    # Plain text: distribute across vocal activity range
    v_start = notes[0]["start"] if notes else 1.5
    v_end = notes[-1]["end"] if notes else max(duration - 1.5, v_start + len(raw_lines) * 3.0)
    span = max(2.0, v_end - v_start)
    line_dur = span / len(raw_lines)

    for idx, text in enumerate(raw_lines):
        ls = v_start + idx * line_dur
        le = ls + line_dur * 0.92
        tokens = text.split()
        total_chars = sum(max(1, len(tok)) for tok in tokens)
        cursor = ls
        words = []
        for tok in tokens:
            w_dur = (le - ls) * (max(1, len(tok)) / total_chars)
            words.append({"text": tok, "start": round(cursor, 3), "end": round(cursor + w_dur, 3)})
            cursor += w_dur
        lines_out.append(
            {
                "start": round(ls, 3),
                "end": round(le, 3),
                "text": text,
                "words": words,
            }
        )
    return lines_out


def process_song_package(
    song_id: str,
    title: str,
    artist: str,
    input_path: Path,
    song_dir: Path,
    lyrics_text: Optional[str] = None,
) -> Dict[str, Any]:
    """Run full pipeline: decode -> separate stems -> pitch notes -> align lyrics."""
    song_dir.mkdir(parents=True, exist_ok=True)
    stereo = decode_audio_to_stereo(input_path, SAMPLE_RATE)
    duration = round(stereo.shape[1] / SAMPLE_RATE, 3)

    inst_path, vox_path, sep_engine = separate_stems(input_path, song_dir, stereo, SAMPLE_RATE)
    notes = extract_pitch_notes(vox_path, SAMPLE_RATE)
    lyrics = parse_or_align_lyrics(lyrics_text, duration, notes)

    meta = {
        "id": song_id,
        "title": title,
        "artist": artist,
        "duration": duration,
        "sampleRate": SAMPLE_RATE,
        "separationEngine": sep_engine,
        "pitchEngine": "yin-numpy",
        "lyrics": lyrics,
        "pitchNotes": notes,
        "status": "ready",
    }
    (song_dir / "package.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta
