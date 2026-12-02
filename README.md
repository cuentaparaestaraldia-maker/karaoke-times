# Karaoke Times — Studio

App de karaoke con entrada de micrófono, grabación compensada por latencia, separación de stems, sincronía palabra a palabra y guía visual anticipada de entonación (piano roll + YIN en tiempo real).

## Pruébala ya en tu navegador (GitHub Pages)
👉 **https://cuentaparaestaraldia-maker.github.io/karaoke-times/**

Funciona **100 % en el navegador** sin instalar nada (Web Audio API):
- **Canción Demo incluida** (*Neon Midnight*) lista para cantar al instante.
- **Importa tus propias canciones** (`.mp3`, `.wav`, `.m4a`, `.flac`) con separación de voz e instrumental Mid-Side + filtros DSP en el navegador y extracción de melodía YIN.
- **Voz guía ajustable** (deja la voz original baja como referencia o silénciala del todo).
- **Guía anticipada de entonación**: piano roll a 60 fps con 4,2 s de vista por delante + trazo de tu voz en tiempo real.
- **Calibración de latencia** interactiva (test de 6 clics) y grabación compensada con mezclador final y descarga `.wav`.
- **Modo práctica**: velocidad (`0.75x`, `0.85x`, `1.0x`), ajuste visual de tono y bucle A-B.

## Modo opcional con Backend Python local (separación IA con Demucs)
Si quieres calidad de estudio con **Demucs** en tu ordenador, el frontend detecta automáticamente el backend local cuando lo arrancas:

### 1. Backend (Python)
```bash
cd backend
pip install -r requirements.txt
# Opcional: pip install demucs
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```
