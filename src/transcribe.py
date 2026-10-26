# Transcribe un audio con faster-whisper (CPU) e imprime "[hh:mm:ss] texto" por segmento.
import sys
from faster_whisper import WhisperModel

audio, model_name, lang = sys.argv[1], sys.argv[2], sys.argv[3]
model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=8)
segments, info = model.transcribe(audio, language=lang or None, vad_filter=True, beam_size=1)

def ts(s):
    s = int(s)
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"

for seg in segments:
    text = seg.text.strip()
    if text:
        print(f"[{ts(seg.start)}] {text}", flush=True)
