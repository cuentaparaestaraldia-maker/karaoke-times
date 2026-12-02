import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Disc3,
  Headphones,
  Mic,
  MicOff,
  Music2,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";
import {
  generateClientDemoSong,
  importSongInBrowser,
  LocalSongEntry,
} from "./audio/clientProcessor";
import { KaraokeAudioEngine } from "./audio/karaokeEngine";
import { ImportModal } from "./components/ImportModal";
import { LatencyCalibrator } from "./components/LatencyCalibrator";
import { LyricsDisplay } from "./components/LyricsDisplay";
import { PitchGuideCanvas } from "./components/PitchGuideCanvas";
import { ReviewMixer } from "./components/ReviewMixer";
import { PitchSample, RecordingTake, SongPackage, SongSummary } from "./types";

const LATENCY_STORAGE_KEY = "karaoke_times_latency_ms";

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function toSummary(pkg: SongPackage): SongSummary {
  return {
    id: pkg.id,
    title: pkg.title,
    artist: pkg.artist,
    duration: pkg.duration,
    status: pkg.status,
    separationEngine: pkg.separationEngine,
    hasLyrics: pkg.lyrics.length > 0,
    noteCount: pkg.pitchNotes.length,
  };
}

export default function App() {
  const engineRef = useRef<KaraokeAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new KaraokeAudioEngine();
  }
  const engine = engineRef.current;

  // Auto-detected mode: "backend" if local FastAPI is running, otherwise "browser" (GitHub Pages / standalone)
  const [backendAvailable, setBackendAvailable] = useState<boolean>(false);
  const localSongsRef = useRef<Map<string, LocalSongEntry>>(new Map());

  const [songs, setSongs] = useState<SongSummary[]>([]);
  const [activeSong, setActiveSong] = useState<SongPackage | null>(null);
  const [loadingSong, setLoadingSong] = useState(false);

  // Playback & UI state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Stem & mic controls
  const [instVol, setInstVol] = useState(0.85);
  const [guideVol, setGuideVol] = useState(0.25);
  const [micEnabled, setMicEnabled] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [monitorVol, setMonitorVol] = useState(0.0);
  const [reverbAmt, setReverbAmt] = useState(0.25);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [keyShift, setKeyShift] = useState(0);

  // Practice A-B Loop
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);

  // Recording & Scoring
  const [isRecording, setIsRecording] = useState(false);
  const [takes, setTakes] = useState<RecordingTake[]>([]);
  const [reviewTake, setReviewTake] = useState<RecordingTake | null>(null);
  const [liveTrail, setLiveTrail] = useState<PitchSample[]>([]);
  const [liveScore, setLiveScore] = useState({ hits: 0, total: 0 });
  const liveScoreRef = useRef({ hits: 0, total: 0 });
  const lastSampleTimeRef = useRef(0);

  // Modals & calibration
  const [showImport, setShowImport] = useState(false);
  const [showCalibrator, setShowCalibrator] = useState(false);
  const [latencyOffsetMs, setLatencyOffsetMs] = useState<number>(() => {
    const saved = localStorage.getItem(LATENCY_STORAGE_KEY);
    return saved ? Number(saved) : 45;
  });

  const refreshLocalSongList = useCallback(() => {
    const list = Array.from(localSongsRef.current.values()).map((e) => toSummary(e.pkg));
    setSongs(list);
    return list;
  }, []);

  const fetchBackendSongs = useCallback(async () => {
    const res = await fetch("/api/songs");
    if (res.ok) {
      const data: SongSummary[] = await res.json();
      setSongs(data);
      return data;
    }
    return [];
  }, []);

  const loadSong = useCallback(
    async (songId: string, useBackendOverride?: boolean) => {
      const useBackend = useBackendOverride ?? backendAvailable;
      setLoadingSong(true);
      setIsPlaying(false);
      setLiveTrail([]);
      setLiveScore({ hits: 0, total: 0 });
      liveScoreRef.current = { hits: 0, total: 0 };
      setLoopA(null);
      setLoopB(null);

      try {
        const localEntry = localSongsRef.current.get(songId);
        if (!useBackend || localEntry) {
          if (!localEntry) return;
          setActiveSong(localEntry.pkg);
          const dur = await engine.loadBuffers(
            localEntry.instrumentalBuffer,
            localEntry.vocalsBuffer
          );
          setDuration(dur);
          setCurrentTime(0);
          return;
        }

        const res = await fetch(`/api/songs/${songId}`);
        if (!res.ok) throw new Error("No se pudo cargar la canción");
        const pkg: SongPackage = await res.json();
        setActiveSong(pkg);

        if (pkg.status === "ready") {
          const dur = await engine.loadStems(
            `/api/songs/${songId}/audio/instrumental`,
            `/api/songs/${songId}/audio/vocals`
          );
          setDuration(dur);
          setCurrentTime(0);
        }
      } finally {
        setLoadingSong(false);
      }
    },
    [backendAvailable, engine]
  );

  // Initial load: probe backend quickly; fall back to 100% browser mode seamlessly
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      let hasBackend = false;
      try {
        const ctrl = new AbortController();
        const timer = window.setTimeout(() => ctrl.abort(), 900);
        const res = await fetch("/api/health", { signal: ctrl.signal });
        window.clearTimeout(timer);
        if (res.ok) {
          const ct = res.headers.get("content-type") || "";
          if (ct.includes("application/json")) {
            hasBackend = true;
          }
        }
      } catch {
        hasBackend = false;
      }

      if (cancelled) return;
      setBackendAvailable(hasBackend);

      if (hasBackend) {
        const list = await fetchBackendSongs();
        if (list.length > 0 && !cancelled) {
          const ready = list.find((s) => s.status === "ready") ?? list[0];
          await loadSong(ready.id, true);
          return;
        }
      }

      // 100% browser mode: synthesize demo song locally with Web Audio API
      const ctx = engine.getContextSync();
      const demo = generateClientDemoSong(ctx);
      localSongsRef.current.set(demo.pkg.id, demo);
      if (!cancelled) {
        refreshLocalSongList();
        await loadSong(demo.pkg.id, false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll processing songs in backend mode
  useEffect(() => {
    if (!backendAvailable) return;
    const hasProcessing = songs.some((s) => s.status === "processing");
    if (!hasProcessing) return;
    const id = window.setInterval(() => {
      void fetchBackendSongs();
    }, 1800);
    return () => window.clearInterval(id);
  }, [backendAvailable, songs, fetchBackendSongs]);

  // 60fps animation loop: audio clock + A-B loop + live mic pitch tracking
  useEffect(() => {
    let rafId = 0;

    const tick = () => {
      const t = engine.getCurrentTime();
      setCurrentTime(t);

      // Handle end of song
      if (engine.isPlaying() && duration > 0 && t >= duration - 0.03) {
        engine.pause();
        setIsPlaying(false);
      }

      // Handle A-B loop
      if (engine.isPlaying() && loopA !== null && loopB !== null && loopB > loopA + 0.5) {
        if (t >= loopB) {
          engine.seek(loopA);
        }
      }

      // Live mic pitch & level
      if (micEnabled) {
        const { level, pitch } = engine.getLiveMicLevelAndPitch();
        setMicLevel(level);

        if (pitch && t - lastSampleTimeRef.current > 0.025) {
          lastSampleTimeRef.current = t;
          let hitState: PitchSample["hitState"] = "neutral";
          let centsOff = 0;

          if (activeSong && activeSong.pitchNotes.length > 0) {
            const target = activeSong.pitchNotes.find(
              (n) => t >= n.start - 0.06 && t <= n.end + 0.06
            );
            if (target) {
              const targetMidi = target.midi + keyShift;
              let diffSemis = pitch.midi - targetMidi;
              while (diffSemis > 6) diffSemis -= 12;
              while (diffSemis < -6) diffSemis += 12;
              centsOff = Math.round(diffSemis * 100);
              const absCents = Math.abs(centsOff);

              if (absCents <= 55) hitState = "hit";
              else if (absCents <= 115) hitState = "close";
              else hitState = "miss";

              if (engine.isPlaying()) {
                liveScoreRef.current.total += 1;
                if (hitState === "hit") liveScoreRef.current.hits += 1;
                else if (hitState === "close") liveScoreRef.current.hits += 0.5;
                setLiveScore({ ...liveScoreRef.current });
              }
            }
          }

          const sample: PitchSample = {
            time: t,
            hz: pitch.hz,
            midi: pitch.midi,
            clarity: pitch.clarity,
            centsOff,
            hitState,
          };

          setLiveTrail((prev) => {
            const cutoff = t - 6.0;
            const filtered = prev.length > 260 ? prev.filter((p) => p.time >= cutoff) : prev;
            return [...filtered, sample];
          });
        }
      } else {
        setMicLevel(0);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [engine, duration, loopA, loopB, micEnabled, activeSong, keyShift]);

  const togglePlay = useCallback(async () => {
    if (!activeSong || activeSong.status !== "ready") return;
    if (engine.isPlaying()) {
      engine.pause();
      setIsPlaying(false);
    } else {
      await engine.play();
      setIsPlaying(true);
    }
  }, [activeSong, engine]);

  const toggleMic = async () => {
    if (micEnabled) {
      engine.disableMicrophone();
      setMicEnabled(false);
    } else {
      try {
        await engine.enableMicrophone();
        setMicEnabled(true);
      } catch {
        alert("No se pudo acceder al micrófono. Revisa los permisos del navegador.");
      }
    }
  };

  const toggleRecording = async () => {
    if (!activeSong) return;
    if (isRecording) {
      const res = engine.stopRecording(latencyOffsetMs);
      setIsRecording(false);
      engine.pause();
      setIsPlaying(false);

      if (res) {
        const acc =
          liveScoreRef.current.total > 0
            ? Math.round((liveScoreRef.current.hits / liveScoreRef.current.total) * 100)
            : 100;
        const newTake: RecordingTake = {
          id: `${Date.now()}`,
          songId: activeSong.id,
          createdAt: new Date().toLocaleTimeString(),
          audioBuffer: res.audioBuffer,
          wavBlob: res.wavBlob,
          latencyOffsetMs,
          score: {
            accuracy: acc,
            hitNotes: Math.round(liveScoreRef.current.hits),
            totalNotes: liveScoreRef.current.total,
          },
        };
        setTakes((prev) => [newTake, ...prev]);
        setReviewTake(newTake);
      }
    } else {
      try {
        setMicEnabled(true);
        liveScoreRef.current = { hits: 0, total: 0 };
        setLiveScore({ hits: 0, total: 0 });
        setLiveTrail([]);
        engine.seek(0);
        await engine.startRecording();
        await engine.play(0);
        setIsRecording(true);
        setIsPlaying(true);
      } catch {
        alert("No se pudo iniciar la grabación. Verifica los permisos del micrófono.");
      }
    }
  };

  const handleImport = async (
    file: File,
    title: string,
    artist: string,
    lyrics: string,
    onStatus: (msg: string) => void
  ) => {
    if (backendAvailable) {
      onStatus("Subiendo y procesando en servidor...");
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", title);
      fd.append("artist", artist);
      fd.append("lyrics", lyrics);
      const res = await fetch("/api/songs/import", { method: "POST", body: fd });
      if (!res.ok) throw new Error("Error al subir la canción");
      const created = await res.json();
      await fetchBackendSongs();
      setTimeout(() => {
        void loadSong(created.id, true);
      }, 1500);
      return;
    }

    // 100% in-browser processing
    const ctx = await engine.ensureContext();
    const entry = await importSongInBrowser(ctx, file, title, artist, lyrics, onStatus);
    localSongsRef.current.set(entry.pkg.id, entry);
    refreshLocalSongList();
    await loadSong(entry.pkg.id, false);
  };

  const handleDeleteSong = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (backendAvailable && !localSongsRef.current.has(id)) {
      await fetch(`/api/songs/${id}`, { method: "DELETE" });
      const list = await fetchBackendSongs();
      if (activeSong?.id === id) {
        setActiveSong(null);
        engine.stop();
        setIsPlaying(false);
        if (list.length > 0) void loadSong(list[0].id, true);
      }
    } else {
      localSongsRef.current.delete(id);
      const list = refreshLocalSongList();
      if (activeSong?.id === id) {
        setActiveSong(null);
        engine.stop();
        setIsPlaying(false);
        if (list.length > 0) void loadSong(list[0].id, false);
      }
    }
  };

  // Keyboard shortcut: Space to Play/Pause
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        showImport ||
        showCalibrator
      ) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        void togglePlay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, showImport, showCalibrator]);

  const accuracyPct =
    liveScore.total > 0 ? Math.round((liveScore.hits / liveScore.total) * 100) : null;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Sidebar: Song Library */}
      <aside className="w-full lg:w-72 shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 bg-black/30 p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-fuchsia-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-fuchsia-500/25">
              <Mic className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-extrabold text-base tracking-tight leading-none">Karaoke Times</h1>
              <span className="text-[11px] text-fuchsia-300/80 font-medium">
                {backendAvailable ? "Studio + Backend Local" : "Web Studio (En tu navegador)"}
              </span>
            </div>
          </div>
          <button
            onClick={() => setShowImport(true)}
            className="p-2 rounded-xl bg-fuchsia-600/90 hover:bg-fuchsia-500 text-white transition shadow"
            title="Importar canción propia (.mp3, .wav, .m4a)"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold px-1">
          Biblioteca ({songs.length})
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5 max-h-56 lg:max-h-none">
          {songs.map((s) => {
            const isActive = activeSong?.id === s.id;
            return (
              <div
                key={s.id}
                onClick={() => s.status === "ready" && void loadSong(s.id)}
                className={`group flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition border ${
                  isActive
                    ? "bg-fuchsia-500/15 border-fuchsia-400/40 text-white"
                    : "bg-white/[0.02] hover:bg-white/[0.06] border-transparent text-slate-300"
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="text-sm font-semibold truncate">{s.title}</div>
                  <div className="text-xs text-slate-400 truncate flex items-center gap-1.5">
                    <span>{s.artist}</span>
                    {s.status === "processing" && (
                      <span className="text-amber-300 font-mono">· procesando...</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-mono text-slate-500">
                    {formatTime(s.duration)}
                  </span>
                  {s.id !== "demo-neon-midnight" && (
                    <button
                      onClick={(e) => void handleDeleteSong(s.id, e)}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Recorded Takes */}
        {takes.length > 0 && (
          <div className="pt-3 border-t border-white/10">
            <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold px-1 mb-2">
              Tus Grabaciones ({takes.length})
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {takes.map((tk) => (
                <button
                  key={tk.id}
                  onClick={() => setReviewTake(tk)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-left text-xs transition"
                >
                  <span className="font-medium text-slate-200">Toma {tk.createdAt}</span>
                  <span className="font-mono text-emerald-300 font-bold">{tk.score.accuracy}%</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Calibration button */}
        <button
          onClick={() => setShowCalibrator(true)}
          className="mt-auto flex items-center justify-between px-3 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs transition"
        >
          <span className="flex items-center gap-2 text-slate-300">
            <Activity className="w-4 h-4 text-cyan-400" /> Calibración de latencia
          </span>
          <span className="font-mono text-cyan-300 font-bold">{latencyOffsetMs} ms</span>
        </button>
      </aside>

      {/* Main Stage */}
      <main className="flex-1 p-4 md:p-6 flex flex-col gap-4 max-w-6xl mx-auto w-full">
        {/* Top bar: Song info + Live score + Engine badge */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Disc3 className={`w-5 h-5 text-fuchsia-400 ${isPlaying ? "animate-spin" : ""}`} />
              <h2 className="text-xl md:text-2xl font-extrabold tracking-tight">
                {activeSong ? activeSong.title : "Cargando estudio..."}
              </h2>
            </div>
            {activeSong && (
              <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5">
                <span>{activeSong.artist}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-cyan-300/90 font-mono">
                  <Sparkles className="w-3 h-3" /> {activeSong.separationEngine}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            {accuracyPct !== null && (
              <div className="px-3.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-xs flex items-center gap-2">
                <span className="text-slate-300">Afinación en vivo</span>
                <span className="font-mono font-bold text-emerald-300 text-sm">{accuracyPct}%</span>
              </div>
            )}

            <button
              onClick={() => void toggleMic()}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
                micEnabled
                  ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                  : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
              }`}
            >
              {micEnabled ? <Mic className="w-4 h-4 text-cyan-300" /> : <MicOff className="w-4 h-4" />}
              {micEnabled ? "Micro activo" : "Activar micro"}
              {micEnabled && (
                <span className="w-10 h-1.5 bg-black/50 rounded-full overflow-hidden ml-1">
                  <span
                    className="block h-full bg-gradient-to-r from-emerald-400 to-fuchsia-400 transition-all duration-75"
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                </span>
              )}
            </button>
          </div>
        </header>

        {/* Anticipatory Piano Roll */}
        <PitchGuideCanvas
          notes={activeSong?.pitchNotes ?? []}
          currentTime={currentTime}
          liveTrail={liveTrail}
          keyShiftSemitones={keyShift}
          isPlaying={isPlaying}
        />

        {/* Synced Word-by-Word Lyrics */}
        <LyricsDisplay
          lyrics={activeSong?.lyrics ?? []}
          currentTime={currentTime}
          onSeekToLine={(t) => {
            engine.seek(t);
            setCurrentTime(t);
          }}
        />

        {/* Transport & Timeline */}
        <section className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-4">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-slate-400 w-10">{formatTime(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.05}
              value={currentTime}
              onChange={(e) => {
                const t = Number(e.target.value);
                engine.seek(t);
                setCurrentTime(t);
              }}
              className="flex-1 studio-slider"
            />
            <span className="text-xs font-mono text-slate-400 w-10 text-right">
              {formatTime(duration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* Play / Record / Reset */}
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => {
                  engine.seek(0);
                  setCurrentTime(0);
                }}
                className="p-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 transition"
                title="Volver al inicio"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                onClick={() => void togglePlay()}
                disabled={loadingSong || !activeSong || activeSong.status !== "ready"}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white text-slate-950 hover:bg-slate-200 disabled:opacity-40 font-bold text-sm transition shadow-lg"
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                {isPlaying ? "Pausar" : "Cantar"}
              </button>

              <button
                onClick={() => void toggleRecording()}
                disabled={loadingSong || !activeSong || activeSong.status !== "ready"}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm transition ${
                  isRecording
                    ? "bg-rose-600 hover:bg-rose-500 text-white animate-pulse shadow-lg shadow-rose-600/30"
                    : "bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200"
                }`}
              >
                {isRecording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
                {isRecording ? "Detener grabación" : "Grabar toma"}
              </button>
            </div>

            {/* Practice tools: Speed, Key Shift, A-B Loop */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-1.5 bg-black/35 border border-white/10 rounded-xl px-2.5 py-1.5">
                <span className="text-slate-400">Velocidad</span>
                {[0.75, 0.85, 1.0].map((r) => (
                  <button
                    key={r}
                    onClick={() => {
                      setPlaybackRate(r);
                      engine.setPlaybackRate(r);
                    }}
                    className={`px-1.5 py-0.5 rounded font-mono ${
                      playbackRate === r
                        ? "bg-fuchsia-500 text-white"
                        : "text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {r}x
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 bg-black/35 border border-white/10 rounded-xl px-2.5 py-1.5">
                <span className="text-slate-400">Guía tono</span>
                <button
                  onClick={() => setKeyShift((k) => Math.max(-6, k - 1))}
                  className="px-1.5 rounded bg-white/5 hover:bg-white/15"
                >
                  -
                </button>
                <span className="font-mono w-7 text-center text-cyan-300">
                  {keyShift > 0 ? `+${keyShift}` : keyShift}
                </span>
                <button
                  onClick={() => setKeyShift((k) => Math.min(6, k + 1))}
                  className="px-1.5 rounded bg-white/5 hover:bg-white/15"
                >
                  +
                </button>
              </div>

              <button
                onClick={() => {
                  if (loopA === null) setLoopA(currentTime);
                  else if (loopB === null) setLoopB(Math.max(loopA + 1, currentTime));
                  else {
                    setLoopA(null);
                    setLoopB(null);
                  }
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition ${
                  loopA !== null && loopB !== null
                    ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                    : "bg-black/35 border-white/10 text-slate-300 hover:bg-white/10"
                }`}
                title="Click 1: fija A · Click 2: fija B · Click 3: limpia bucle"
              >
                <Repeat className="w-3.5 h-3.5" />
                {loopA === null
                  ? "Bucle A-B"
                  : loopB === null
                    ? `A=${formatTime(loopA)} (fija B)`
                    : `${formatTime(loopA)}–${formatTime(loopB)}`}
              </button>
            </div>
          </div>

          {/* Stem & Mic Mixer Sliders */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-white/10">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <Music2 className="w-3.5 h-3.5 text-cyan-400" /> Instrumental
                </span>
                <span className="font-mono text-cyan-300">{Math.round(instVol * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.2}
                step={0.05}
                value={instVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setInstVol(v);
                  engine.setInstrumentalVolume(v);
                }}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <Volume2 className="w-3.5 h-3.5 text-fuchsia-400" /> Voz Guía (original)
                </span>
                <span className="font-mono text-fuchsia-300">{Math.round(guideVol * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={guideVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setGuideVol(v);
                  engine.setVocalGuideVolume(v);
                }}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <Headphones className="w-3.5 h-3.5 text-emerald-400" /> Retorno Micro
                </span>
                <span className="font-mono text-emerald-300">{Math.round(monitorVol * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={monitorVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setMonitorVol(v);
                  engine.setMicMonitorVolume(v);
                }}
                className="w-full studio-slider"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <Sliders className="w-3.5 h-3.5 text-violet-400" /> Reverb Micro
                </span>
                <span className="font-mono text-violet-300">{Math.round(reverbAmt * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={reverbAmt}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setReverbAmt(v);
                  engine.setReverbAmount(v);
                }}
                className="w-full studio-slider"
              />
            </div>
          </div>
        </section>
      </main>

      {showImport && (
        <ImportModal onImport={handleImport} onClose={() => setShowImport(false)} />
      )}

      {showCalibrator && (
        <LatencyCalibrator
          currentOffsetMs={latencyOffsetMs}
          onSave={(ms) => {
            setLatencyOffsetMs(ms);
            localStorage.setItem(LATENCY_STORAGE_KEY, String(ms));
          }}
          onClose={() => setShowCalibrator(false)}
        />
      )}

      {reviewTake && (
        <ReviewMixer
          take={reviewTake}
          instrumentalBuffer={engine.getInstrumentalBuffer()}
          vocalGuideBuffer={engine.getVocalGuideBuffer()}
          onClose={() => setReviewTake(null)}
        />
      )}
    </div>
  );
}
