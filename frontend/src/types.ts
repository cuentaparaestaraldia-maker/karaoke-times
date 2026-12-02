export interface LyricWord {
  text: string;
  start: number;
  end: number;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  words: LyricWord[];
}

export interface PitchNote {
  start: number;
  end: number;
  midi: number;
  noteName: string;
  confidence: number;
  word?: string;
}

export interface SongSummary {
  id: string;
  title: string;
  artist: string;
  duration: number;
  status: "processing" | "ready" | "error";
  separationEngine?: string;
  hasLyrics: boolean;
  noteCount: number;
}

export interface SongPackage {
  id: string;
  title: string;
  artist: string;
  duration: number;
  sampleRate: number;
  separationEngine: string;
  pitchEngine: string;
  lyrics: LyricLine[];
  pitchNotes: PitchNote[];
  status: "processing" | "ready" | "error";
  error?: string;
}

export interface PitchSample {
  time: number;
  hz: number;
  midi: number;
  clarity: number;
  centsOff: number;
  hitState: "hit" | "close" | "miss" | "neutral";
}

export interface RecordingTake {
  id: string;
  songId: string;
  createdAt: string;
  audioBuffer: AudioBuffer;
  wavBlob: Blob;
  latencyOffsetMs: number;
  score: {
    accuracy: number;
    hitNotes: number;
    totalNotes: number;
  };
}
