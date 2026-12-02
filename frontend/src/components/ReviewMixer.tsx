import React, { useEffect, useRef, useState } from "react";
import { Award, Download, Pause, Play, Sliders, X } from "lucide-react";
import { RecordingTake } from "../types";
import { encodeMonoWav } from "../audio/karaokeEngine";

interface ReviewMixerProps {
  take: RecordingTake;
  instrumentalBuffer: AudioBuffer | null;
  vocalGuideBuffer: AudioBuffer | null;
  onClose: () => void;
}

export const ReviewMixer: React.FC<ReviewMixerProps> = ({
  take,
  instrumentalBuffer,
  vocalGuideBuffer,
  onClose,
}) => {
  const [playing, setPlaying] = useState(false);
  const [voiceVol, setVoiceVol] = useState(1.0);
  const [instVol, setInstVol] = useState(0.75);
  const [guideVol, setGuideVol] = useState(0.0);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const voiceGainRef = useRef<GainNode | null>(null);
  const instGainRef = useRef<GainNode | null>(null);
  const guideGainRef = useRef<GainNode | null>(null);

  const stopPlayback = () => {
    for (const s of sourcesRef.current) {
      try {
        s.stop();
      } catch {
        // ignore
      }
      s.disconnect();
    }
    sourcesRef.current = [];
    setPlaying(false);
  };

  useEffect(() => {
    return () => {
      stopPlayback();
      ctxRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (voiceGainRef.current && ctxRef.current) {
      voiceGainRef.current.gain.setTargetAtTime(voiceVol, ctxRef.current.currentTime, 0.02);
    }
  }, [voiceVol]);

  useEffect(() => {
    if (instGainRef.current && ctxRef.current) {
      instGainRef.current.gain.setTargetAtTime(instVol, ctxRef.current.currentTime, 0.02);
    }
  }, [instVol]);

  useEffect(() => {
    if (guideGainRef.current && ctxRef.current) {
      guideGainRef.current.gain.setTargetAtTime(guideVol, ctxRef.current.currentTime, 0.02);
    }
  }, [guideVol]);

  const togglePlay = async () => {
    if (playing) {
      stopPlayback();
      return;
    }
    const ctx = ctxRef.current ?? new AudioContext();
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();

    const vg = ctx.createGain();
    vg.gain.value = voiceVol;
    vg.connect(ctx.destination);
    voiceGainRef.current = vg;

    const ig = ctx.createGain();
    ig.gain.value = instVol;
    ig.connect(ctx.destination);
    instGainRef.current = ig;

    const gg = ctx.createGain();
    gg.gain.value = guideVol;
    gg.connect(ctx.destination);
    guideGainRef.current = gg;

    const when = ctx.currentTime + 0.03;
    const srcs: AudioBufferSourceNode[] = [];

    const voiceSrc = ctx.createBufferSource();
    voiceSrc.buffer = take.audioBuffer;
    voiceSrc.connect(vg);
    voiceSrc.start(when);
    voiceSrc.onended = () => setPlaying(false);
    srcs.push(voiceSrc);

    if (instrumentalBuffer) {
      const instSrc = ctx.createBufferSource();
      instSrc.buffer = instrumentalBuffer;
      instSrc.connect(ig);
      instSrc.start(when);
      srcs.push(instSrc);
    }

    if (vocalGuideBuffer) {
      const guideSrc = ctx.createBufferSource();
      guideSrc.buffer = vocalGuideBuffer;
      guideSrc.connect(gg);
      guideSrc.start(when);
      srcs.push(guideSrc);
    }

    sourcesRef.current = srcs;
    setPlaying(true);
  };

  const handleDownloadMix = () => {
    // Simple mono mixdown of voice + instrumental
    const voiceData = take.audioBuffer.getChannelData(0);
    const len = voiceData.length;
    const mix = new Float32Array(len);
    const instL = instrumentalBuffer ? instrumentalBuffer.getChannelData(0) : null;
    for (let i = 0; i < len; i++) {
      const v = voiceData[i] * voiceVol;
      const ins = instL && i < instL.length ? instL[i] * instVol : 0;
      mix[i] = Math.max(-0.99, Math.min(0.99, v + ins));
    }
    const blob = encodeMonoWav(mix, take.audioBuffer.sampleRate);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `karaoke-times-mix-${take.id}.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#131320] border border-white/15 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-fuchsia-400" />
            <h2 className="text-lg font-bold">Tu Grabación y Mezcla</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Score summary */}
        <div className="rounded-xl bg-gradient-to-br from-fuchsia-500/15 to-cyan-500/10 border border-fuchsia-400/25 p-4 mb-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Award className="w-9 h-9 text-amber-400" />
            <div>
              <div className="text-xs text-slate-400 uppercase tracking-wider">Afinación</div>
              <div className="text-2xl font-extrabold text-white">{take.score.accuracy}%</div>
            </div>
          </div>
          <div className="text-right text-xs text-slate-300">
            <div>Latencia aplicada: <span className="font-mono text-cyan-300">{take.latencyOffsetMs} ms</span></div>
            <div className="text-slate-400 mt-0.5">
              Notas afinadas: {take.score.hitNotes} / {take.score.totalNotes}
            </div>
          </div>
        </div>

        {/* Mix sliders */}
        <div className="space-y-3.5 mb-6">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-200 font-medium">Tu Voz</span>
              <span className="font-mono text-fuchsia-300">{Math.round(voiceVol * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={voiceVol}
              onChange={(e) => setVoiceVol(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-200 font-medium">Instrumental Original</span>
              <span className="font-mono text-cyan-300">{Math.round(instVol * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.05}
              value={instVol}
              onChange={(e) => setInstVol(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-slate-200 font-medium">Voz Guía (referencia)</span>
              <span className="font-mono text-slate-300">{Math.round(guideVol * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={guideVol}
              onChange={(e) => setGuideVol(Number(e.target.value))}
              className="w-full studio-slider"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={togglePlay}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 font-semibold text-sm transition"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {playing ? "Detener" : "Escuchar mi toma"}
          </button>
          <button
            onClick={handleDownloadMix}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-medium"
            title="Descargar mezcla en WAV"
          >
            <Download className="w-4 h-4" /> WAV
          </button>
        </div>
      </div>
    </div>
  );
};
