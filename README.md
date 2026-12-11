# Vocal Pitch Monitor

A free, fully client-side vocal pitch monitor inspired by [Singing Carrots](https://singingcarrots.com/pitch-monitor). Sing or play into your microphone and see the detected note in real time on an interactive piano, with a cents-accuracy bar showing flat/sharp intonation.

## Run

No build step. Serve the folder over HTTP (required for microphone access):

```bash
npx serve .
# or
python3 -m http.server 8000
```

Then open http://localhost:8000 and allow microphone access.

## How it works

- `index.html` / `style.css` / `app.js` — static app, no dependencies
- Microphone input via `getUserMedia` into a Web Audio `AnalyserNode`
- Pitch detection with the YIN algorithm (cumulative mean normalized difference + parabolic interpolation), 50–1200 Hz range
- All signal processing happens in the browser; nothing leaves the device

## Files

- `index.html` — page structure (launch modal, pitch readout, accuracy bar, piano, recorder)
- `style.css` — styling
- `app.js` — audio pipeline, pitch detection, piano/trail rendering, recording
