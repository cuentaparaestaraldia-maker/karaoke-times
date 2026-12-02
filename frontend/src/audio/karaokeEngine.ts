import { DetectedPitch, detectPitchYIN } from "./pitchDetector";

/**
 * Sample-accurate Web Audio API engine for Karaoke Times.
 * Keeps instrumental + guide vocal stems locked to AudioContext.currentTime,
 * supports mic monitoring with optional reverb, real-time pitch analysis,
 * latency-compensated PCM recording, and WAV export.
 */
export class KaraokeAudioEngine {
  private ctx: AudioContext | null = null;
  private instBuffer: AudioBuffer | null = null;
  private voxBuffer: AudioBuffer | null = null;

  private instSource: AudioBufferSourceNode | null = null;
  private voxSource: AudioBufferSourceNode | null = null;

  private instGain: GainNode | null = null;
  private voxGain: GainNode | null = null;

  // Mic & recording
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micMonitorGain: GainNode | null = null;
  private micReverbGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private recorderNode: ScriptProcessorNode | null = null;
  private micTimeBuffer = new Float32Array(2048);

  private isPlayingState = false;
  private isRecordingState = false;
  private playbackRate = 1.0;

  // Clock tracking: songTime = offsetAtStart + (ctx.currentTime - ctxStartTime) * playbackRate
  private ctxStartTime = 0;
  private offsetAtStart = 0;
  private currentOffset = 0;

  // Recorded PCM chunks & exact song start position when recording began
  private recordedChunks: Float32Array[] = [];
  private recordStartSongTime = 0;

  private instVolume = 0.85;
  private voxVolume = 0.25;
  private monitorVolume = 0.0;
  private reverbAmount = 0.25;

  public getContextSync(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.instGain = this.ctx.createGain();
      this.voxGain = this.ctx.createGain();
      this.instGain.gain.value = this.instVolume;
      this.voxGain.gain.value = this.voxVolume;
      this.instGain.connect(this.ctx.destination);
      this.voxGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  public async ensureContext(): Promise<AudioContext> {
    const ctx = this.getContextSync();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    return ctx;
  }

  public async loadStems(instrumentalUrl: string, vocalsUrl: string): Promise<number> {
    this.stop();
    const ctx = this.getContextSync();
    const [instResp, voxResp] = await Promise.all([
      fetch(instrumentalUrl),
      fetch(vocalsUrl),
    ]);
    const [instArr, voxArr] = await Promise.all([
      instResp.arrayBuffer(),
      voxResp.arrayBuffer(),
    ]);
    const [instBuf, voxBuf] = await Promise.all([
      ctx.decodeAudioData(instArr),
      ctx.decodeAudioData(voxArr),
    ]);
    this.instBuffer = instBuf;
    this.voxBuffer = voxBuf;
    this.currentOffset = 0;
    return instBuf.duration;
  }

  public async loadBuffers(instBuf: AudioBuffer, voxBuf: AudioBuffer): Promise<number> {
    this.stop();
    this.getContextSync();
    this.instBuffer = instBuf;
    this.voxBuffer = voxBuf;
    this.currentOffset = 0;
    return instBuf.duration;
  }

  public getDuration(): number {
    return this.instBuffer ? this.instBuffer.duration : 0;
  }

  public getSampleRate(): number {
    return this.ctx ? this.ctx.sampleRate : 44100;
  }

  public getCurrentTime(): number {
    if (!this.isPlayingState || !this.ctx) {
      return this.currentOffset;
    }
    const elapsed = (this.ctx.currentTime - this.ctxStartTime) * this.playbackRate;
    const t = this.offsetAtStart + elapsed;
    const dur = this.getDuration();
    if (dur > 0 && t >= dur) {
      return dur;
    }
    return Math.max(0, t);
  }

  public isPlaying(): boolean {
    return this.isPlayingState;
  }

  public isRecording(): boolean {
    return this.isRecordingState;
  }

  public async play(fromTime?: number): Promise<void> {
    const ctx = await this.ensureContext();
    if (!this.instBuffer || !this.instGain || !this.voxGain) return;

    this.stopSources();

    const startOffset =
      fromTime !== undefined ? Math.max(0, Math.min(fromTime, this.instBuffer.duration)) : this.currentOffset;

    const instSrc = ctx.createBufferSource();
    instSrc.buffer = this.instBuffer;
    instSrc.playbackRate.value = this.playbackRate;
    instSrc.connect(this.instGain);

    let voxSrc: AudioBufferSourceNode | null = null;
    if (this.voxBuffer) {
      voxSrc = ctx.createBufferSource();
      voxSrc.buffer = this.voxBuffer;
      voxSrc.playbackRate.value = this.playbackRate;
      voxSrc.connect(this.voxGain);
    }

    // Schedule both stems on the exact same hardware timestamp
    const when = ctx.currentTime + 0.03;
    instSrc.start(when, startOffset);
    voxSrc?.start(when, startOffset);

    this.instSource = instSrc;
    this.voxSource = voxSrc;
    this.ctxStartTime = when;
    this.offsetAtStart = startOffset;
    this.currentOffset = startOffset;
    this.isPlayingState = true;
  }

  public pause(): void {
    if (!this.isPlayingState) return;
    this.currentOffset = this.getCurrentTime();
    this.stopSources();
    this.isPlayingState = false;
  }

  public stop(): void {
    this.stopSources();
    this.isPlayingState = false;
    this.currentOffset = 0;
  }

  public seek(timeSec: number): void {
    const clamped = Math.max(0, Math.min(timeSec, this.getDuration()));
    this.currentOffset = clamped;
    if (this.isPlayingState) {
      void this.play(clamped);
    }
  }

  public setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.65, Math.min(1.25, rate));
    if (this.isPlayingState) {
      this.currentOffset = this.getCurrentTime();
      this.playbackRate = clamped;
      void this.play(this.currentOffset);
    } else {
      this.playbackRate = clamped;
    }
  }

  public setInstrumentalVolume(v: number): void {
    this.instVolume = v;
    if (this.instGain && this.ctx) {
      this.instGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }
  }

  public setVocalGuideVolume(v: number): void {
    this.voxVolume = v;
    if (this.voxGain && this.ctx) {
      this.voxGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }
  }

  public setMicMonitorVolume(v: number): void {
    this.monitorVolume = v;
    if (this.micMonitorGain && this.ctx) {
      this.micMonitorGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
    }
  }

  public setReverbAmount(v: number): void {
    this.reverbAmount = v;
    if (this.micReverbGain && this.ctx) {
      this.micReverbGain.gain.setTargetAtTime(v * this.monitorVolume, this.ctx.currentTime, 0.02);
    }
  }

  private stopSources(): void {
    try {
      this.instSource?.stop();
    } catch {
      // already stopped
    }
    try {
      this.voxSource?.stop();
    } catch {
      // already stopped
    }
    this.instSource?.disconnect();
    this.voxSource?.disconnect();
    this.instSource = null;
    this.voxSource = null;
  }

  private createReverbImpulse(ctx: AudioContext, seconds = 1.4, decay = 2.6): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return impulse;
  }

  public async enableMicrophone(): Promise<void> {
    if (this.micStream) return;
    const ctx = await this.ensureContext();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
    });
    this.micStream = stream;
    this.micSource = ctx.createMediaStreamSource(stream);

    this.micAnalyser = ctx.createAnalyser();
    this.micAnalyser.fftSize = 2048;

    this.micMonitorGain = ctx.createGain();
    this.micMonitorGain.gain.value = this.monitorVolume;

    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.createReverbImpulse(ctx);
    this.micReverbGain = ctx.createGain();
    this.micReverbGain.gain.value = this.reverbAmount * this.monitorVolume;

    // PCM capture node
    this.recorderNode = ctx.createScriptProcessor(2048, 1, 1);
    const silentSink = ctx.createGain();
    silentSink.gain.value = 0;

    this.recorderNode.onaudioprocess = (ev) => {
      if (!this.isRecordingState) return;
      const input = ev.inputBuffer.getChannelData(0);
      this.recordedChunks.push(new Float32Array(input));
    };

    this.micSource.connect(this.micAnalyser);
    this.micSource.connect(this.micMonitorGain);
    this.micMonitorGain.connect(ctx.destination);

    this.micSource.connect(this.convolver);
    this.convolver.connect(this.micReverbGain);
    this.micReverbGain.connect(ctx.destination);

    this.micSource.connect(this.recorderNode);
    this.recorderNode.connect(silentSink);
    silentSink.connect(ctx.destination);
  }

  public disableMicrophone(): void {
    this.isRecordingState = false;
    this.recorderNode?.disconnect();
    this.micSource?.disconnect();
    this.micAnalyser?.disconnect();
    this.micMonitorGain?.disconnect();
    this.micReverbGain?.disconnect();
    this.convolver?.disconnect();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.micSource = null;
    this.micAnalyser = null;
    this.recorderNode = null;
  }

  public getLiveMicLevelAndPitch(): { level: number; pitch: DetectedPitch | null } {
    if (!this.micAnalyser || !this.ctx) {
      return { level: 0, pitch: null };
    }
    this.micAnalyser.getFloatTimeDomainData(this.micTimeBuffer);
    let rms = 0;
    for (let i = 0; i < this.micTimeBuffer.length; i++) {
      rms += this.micTimeBuffer[i] * this.micTimeBuffer[i];
    }
    const level = Math.min(1, Math.sqrt(rms / this.micTimeBuffer.length) * 4.5);
    const pitch = detectPitchYIN(this.micTimeBuffer, this.ctx.sampleRate);
    return { level, pitch };
  }

  public async startRecording(): Promise<void> {
    await this.enableMicrophone();
    this.recordedChunks = [];
    this.recordStartSongTime = this.getCurrentTime();
    this.isRecordingState = true;
  }

  public stopRecording(latencyOffsetMs: number): {
    audioBuffer: AudioBuffer;
    wavBlob: Blob;
    startSongTime: number;
  } | null {
    this.isRecordingState = false;
    if (!this.ctx || this.recordedChunks.length === 0) return null;

    const sr = this.ctx.sampleRate;
    const totalSamples = this.recordedChunks.reduce((acc, c) => acc + c.length, 0);
    const raw = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of this.recordedChunks) {
      raw.set(chunk, offset);
      offset += chunk.length;
    }

    // Apply latency compensation: trim `latencyOffsetMs` from start if positive,
    // or prepend silence if negative, so the take aligns dead-on with the instrumental.
    const shiftSamples = Math.round((latencyOffsetMs / 1000) * sr);
    let aligned: Float32Array;
    if (shiftSamples > 0 && shiftSamples < raw.length) {
      aligned = raw.slice(shiftSamples);
    } else if (shiftSamples < 0) {
      const pad = Math.abs(shiftSamples);
      aligned = new Float32Array(raw.length + pad);
      aligned.set(raw, pad);
    } else {
      aligned = raw;
    }

    const buf = this.ctx.createBuffer(1, aligned.length, sr);
    buf.getChannelData(0).set(aligned);

    const wavBlob = encodeMonoWav(aligned, sr);
    return {
      audioBuffer: buf,
      wavBlob,
      startSongTime: this.recordStartSongTime,
    };
  }

  public getInstrumentalBuffer(): AudioBuffer | null {
    return this.instBuffer;
  }

  public getVocalGuideBuffer(): AudioBuffer | null {
    return this.voxBuffer;
  }
}

export function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    pos += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}
