# Text-to-speech for the tutorial narration using the open Kokoro model (pip install kokoro-onnx soundfile; model files
# kokoro.onnx + voices.bin come from the kokoro-onnx GitHub releases). Usage: python say.py narration.json am_onyx 0.95 <outDir>
import sys, json, soundfile as sf
from kokoro_onnx import Kokoro
k = Kokoro("kokoro.onnx", "voices.bin")
lines = json.load(open(sys.argv[1])); voice = sys.argv[2]; speed = float(sys.argv[3]); out = sys.argv[4]
for i, t in enumerate(lines):
    a, sr = k.create(t, voice=voice, speed=speed, lang="en-us"); sf.write(f"{out}/{i:02d}.wav", a, sr); print(i, round(len(a)/sr, 2))
