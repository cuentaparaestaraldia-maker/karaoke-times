import React, { useState } from "react";
import { FileAudio, Upload, X } from "lucide-react";

interface ImportModalProps {
  onImport: (
    file: File,
    title: string,
    artist: string,
    lyrics: string,
    onStatus: (msg: string) => void
  ) => Promise<void>;
  onClose: () => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({ onImport, onClose }) => {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");

  const handleFilePick = (f: File | null) => {
    if (!f) return;
    setFile(f);
    if (!title) {
      setTitle(f.name.replace(/\.[^/.]+$/, ""));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("Selecciona un archivo de audio (.mp3, .wav, .m4a, .ogg).");
      return;
    }
    setSubmitting(true);
    setStatusMsg("Preparando...");
    setError("");
    try {
      await onImport(file, title || file.name, artist || "Artista desconocido", lyrics, setStatusMsg);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al importar la canción");
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#131320] border border-white/15 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Upload className="w-5 h-5 text-cyan-400" />
            <h2 className="text-lg font-bold">Importar canción propia</h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block border-2 border-dashed border-white/15 hover:border-fuchsia-400/60 rounded-xl p-5 text-center cursor-pointer transition bg-black/25">
            <input
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
            />
            <FileAudio className="w-8 h-8 text-fuchsia-400 mx-auto mb-2" />
            {file ? (
              <div className="text-sm font-medium text-white">{file.name}</div>
            ) : (
              <div className="text-sm text-slate-300">
                Haz clic para elegir tu archivo <span className="text-slate-400">(.mp3, .wav, .m4a, .flac)</span>
              </div>
            )}
          </label>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Título</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Nombre de la canción"
                className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm focus:outline-none focus:border-fuchsia-400"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Artista</label>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Artista"
                className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-sm focus:outline-none focus:border-fuchsia-400"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              Letra (opcional — soporta formato <code className="text-fuchsia-300">.lrc</code> con{" "}
              <code>[mm:ss.xx]</code> o texto normal)
            </label>
            <textarea
              rows={5}
              value={lyrics}
              onChange={(e) => setLyrics(e.target.value)}
              placeholder={"[00:12.50] Primera frase de la canción\n[00:16.20] Segunda frase..."}
              className="w-full rounded-xl bg-black/40 border border-white/10 px-3 py-2 text-xs font-mono focus:outline-none focus:border-fuchsia-400"
            />
          </div>

          {error && <div className="text-xs text-rose-400">{error}</div>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-sm text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-cyan-600 hover:brightness-110 disabled:opacity-50 text-sm font-semibold"
            >
              {submitting ? statusMsg || "Procesando stems y tono..." : "Separar y crear karaoke"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
