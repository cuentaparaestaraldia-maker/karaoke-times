# Karaoke Times — Desktop Studio MVP

App de karaoke de escritorio con entrada de micrófono, grabación compensada por latencia, separación de stems con sonido original, sincronía palabra a palabra y guía visual anticipada de entonación (piano roll + YIN en tiempo real).

## Características incluidas en el MVP (Fase 1)
- **Sonido original (stems)**: separa `instrumental.wav` y `vocals.wav` usando `demucs` (si está instalado) o un separador DSP Mid-Side + FFT sin latencia.
- **Voz guía ajustable**: slider para dejar la voz original baja como referencia o silenciarla por completo.
- **Sincronía exacta**: reloj hardware de `AudioContext.currentTime` + calibrador interactivo de latencia de micro/auriculares (`ms`).
- **Guía anticipada de entonación**: piano roll a 60fps que muestra las notas objetivo 4 segundos por delante del cursor, con detector de pitch **YIN** en tiempo real para tu micrófono.
- **Modo práctica**: velocidad (`0.75x`, `0.85x`, `1.0x`), desplazamiento visual de tono y bucle A-B.
- **Grabación y mezcla**: graba tu toma alineada con la latencia calibrada, escucha la mezcla con el instrumental original y descárgala en `.wav`.
- **Canción Demo incluida**: *Neon Midnight (Demo)* lista para cantar sin necesidad de subir nada.

## Cómo ejecutar en local

### 1. Backend (Python)
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```
> Opcional para calidad de estudio en tu PC: instala `demucs` (`pip install demucs`) y el pipeline lo detectará automáticamente.

### 2. Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev
```
Abre `http://localhost:5173`.
