import json
import shutil
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from demo_song import generate_demo_song
from pipeline import process_song_package

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
SONGS_DIR = DATA_DIR / "songs"
SONGS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Karaoke Times API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _load_song_meta(song_dir: Path) -> Optional[Dict[str, Any]]:
    pkg = song_dir / "package.json"
    if not pkg.exists():
        return None
    try:
        return json.loads(pkg.read_text(encoding="utf-8"))
    except Exception:
        return None


@app.on_event("startup")
def ensure_demo_song() -> None:
    demo_dir = SONGS_DIR / "demo-neon-midnight"
    if not (demo_dir / "package.json").exists():
        generate_demo_song(demo_dir)


@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "service": "karaoke-times"}


@app.get("/api/songs")
def list_songs() -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for d in sorted(SONGS_DIR.iterdir()):
        if not d.is_dir():
            continue
        meta = _load_song_meta(d)
        if meta:
            items.append(
                {
                    "id": meta["id"],
                    "title": meta["title"],
                    "artist": meta.get("artist", "Unknown"),
                    "duration": meta.get("duration", 0),
                    "status": meta.get("status", "ready"),
                    "separationEngine": meta.get("separationEngine", ""),
                    "hasLyrics": len(meta.get("lyrics", [])) > 0,
                    "noteCount": len(meta.get("pitchNotes", [])),
                }
            )
    return items


@app.post("/api/songs/demo")
def create_demo_song() -> Dict[str, Any]:
    demo_dir = SONGS_DIR / "demo-neon-midnight"
    return generate_demo_song(demo_dir)


@app.get("/api/songs/{song_id}")
def get_song(song_id: str) -> Dict[str, Any]:
    song_dir = SONGS_DIR / song_id
    meta = _load_song_meta(song_dir)
    if not meta:
        raise HTTPException(status_code=404, detail="Song not found")
    return meta


@app.get("/api/songs/{song_id}/audio/{stem}")
def get_song_audio(song_id: str, stem: str) -> FileResponse:
    if stem not in ("instrumental", "vocals"):
        raise HTTPException(status_code=400, detail="Invalid stem")
    audio_path = SONGS_DIR / song_id / f"{stem}.wav"
    if not audio_path.exists():
        raise HTTPException(status_code=404, detail="Audio stem not found")
    return FileResponse(audio_path, media_type="audio/wav", filename=f"{song_id}-{stem}.wav")


def _run_import_job(
    song_id: str,
    title: str,
    artist: str,
    input_path: Path,
    song_dir: Path,
    lyrics_text: Optional[str],
) -> None:
    try:
        process_song_package(song_id, title, artist, input_path, song_dir, lyrics_text)
    except Exception as exc:
        err_meta = {
            "id": song_id,
            "title": title,
            "artist": artist,
            "duration": 0,
            "status": "error",
            "error": str(exc),
            "lyrics": [],
            "pitchNotes": [],
        }
        (song_dir / "package.json").write_text(json.dumps(err_meta, indent=2), encoding="utf-8")


@app.post("/api/songs/import")
async def import_song(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    title: str = Form(""),
    artist: str = Form("Unknown Artist"),
    lyrics: str = Form(""),
) -> Dict[str, Any]:
    song_id = f"song-{uuid.uuid4().hex[:10]}"
    song_dir = SONGS_DIR / song_id
    song_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "audio.mp3").suffix or ".mp3"
    raw_path = song_dir / f"original{ext}"
    with raw_path.open("wb") as out_f:
        shutil.copyfileobj(file.file, out_f)

    clean_title = title.strip() or Path(file.filename or "Untitled").stem
    clean_artist = artist.strip() or "Unknown Artist"

    pending_meta = {
        "id": song_id,
        "title": clean_title,
        "artist": clean_artist,
        "duration": 0,
        "status": "processing",
        "lyrics": [],
        "pitchNotes": [],
    }
    (song_dir / "package.json").write_text(json.dumps(pending_meta, indent=2), encoding="utf-8")

    background_tasks.add_task(
        _run_import_job, song_id, clean_title, clean_artist, raw_path, song_dir, lyrics
    )
    return pending_meta


@app.delete("/api/songs/{song_id}")
def delete_song(song_id: str) -> Dict[str, str]:
    song_dir = SONGS_DIR / song_id
    if not song_dir.exists():
        raise HTTPException(status_code=404, detail="Song not found")
    shutil.rmtree(song_dir, ignore_errors=True)
    return {"deleted": song_id}


@app.post("/api/songs/{song_id}/recordings")
async def upload_recording(song_id: str, file: UploadFile = File(...)) -> Dict[str, str]:
    song_dir = SONGS_DIR / song_id
    if not song_dir.exists():
        raise HTTPException(status_code=404, detail="Song not found")
    rec_dir = song_dir / "recordings"
    rec_dir.mkdir(parents=True, exist_ok=True)
    rec_id = f"take-{uuid.uuid4().hex[:8]}"
    rec_path = rec_dir / f"{rec_id}.wav"
    with rec_path.open("wb") as out_f:
        shutil.copyfileobj(file.file, out_f)
    return {"recordingId": rec_id, "url": f"/api/songs/{song_id}/recordings/{rec_id}"}


@app.get("/api/songs/{song_id}/recordings/{rec_id}")
def get_recording(song_id: str, rec_id: str) -> FileResponse:
    rec_path = SONGS_DIR / song_id / "recordings" / f"{rec_id}.wav"
    if not rec_path.exists():
        raise HTTPException(status_code=404, detail="Recording not found")
    return FileResponse(rec_path, media_type="audio/wav", filename=f"{song_id}-{rec_id}.wav")
