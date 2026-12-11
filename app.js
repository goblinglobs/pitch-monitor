'use strict';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MIDI_MIN = 36;
const MIDI_MAX = 83;
const MIN_FREQ = 50;
const MAX_FREQ = 1200;
const SILENCE_RMS = 0.01;
const HISTORY_LEN = 5;

let audioCtx = null;
const analyser = { node: null };
let micStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let recording = false;
let recordStart = 0;
let recordTimer = null;
let lastRecordingUrl = null;
let replayEl = null;
let replayWrap = null;

const pitchHistory = [];
let lastMidi = -1;

const keyElements = new Map();
let pianoEl, trailCanvas, trailCtx, offscreen, offscreenCtx;
let pitchLabelEl, centsLabelEl, centsMarkerEl, tooltipEl, recordBtn, recordStatus, recordTimeEl;

function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function freqToMidi(f) {
  return 69 + 12 * Math.log2(f / 440);
}

function midiToName(m) {
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

function yinPitch(buf, sampleRate) {
  const size = buf.length;
  const half = size >> 1;
  const diff = new Float32Array(half);
  for (let tau = 0; tau < half; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const d = buf[i] - buf[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmnd = new Float32Array(half);
  cmnd[0] = 1;
  let running = 0;
  for (let tau = 1; tau < half; tau++) {
    running += diff[tau];
    cmnd[tau] = running > 0 ? diff[tau] * tau / running : 1;
  }

  const minTau = Math.max(2, Math.floor(sampleRate / MAX_FREQ));
  const maxTau = Math.min(half - 2, Math.floor(sampleRate / MIN_FREQ));

  let tau = -1;
  for (let t = minTau; t <= maxTau; t++) {
    if (cmnd[t] < 0.1) {
      while (t + 1 <= maxTau && cmnd[t + 1] < cmnd[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau === -1) return -1;

  let refined = tau;
  const a = cmnd[tau - 1];
  const b = cmnd[tau];
  const c = cmnd[tau + 1];
  const denom = a - 2 * b + c;
  if (denom !== 0) {
    refined = tau + (a - c) / (2 * denom);
  }
  return sampleRate / refined;
}

function rms(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

function buildPiano() {
  pianoEl.innerHTML = '';
  keyElements.clear();

  const whites = [];
  for (let m = MIDI_MIN; m <= MIDI_MAX; m++) {
    if (NOTE_NAMES[m % 12].length === 1) whites.push(m);
  }
  const whiteCount = whites.length;

  for (let m = MIDI_MIN; m <= MIDI_MAX; m++) {
    const isBlack = NOTE_NAMES[m % 12].length === 2;
    const key = document.createElement('div');
    key.className = isBlack ? 'key key-black' : 'key key-white';
    key.dataset.midi = m;

    if (isBlack) {
      const whiteIndex = whites.filter(w => w < m).length;
      const whiteWidthPct = 100 / whiteCount;
      key.style.width = (whiteWidthPct * 0.62) + '%';
      key.style.left = (whiteIndex * whiteWidthPct - whiteWidthPct * 0.31) + '%';
    } else {
      if (NOTE_NAMES[m % 12] === 'C') {
        const name = document.createElement('span');
        name.className = 'key-name';
        name.textContent = midiToName(m);
        key.appendChild(name);
      }
    }

    key.addEventListener('mouseenter', (e) => showTooltip(e.target, m));
    key.addEventListener('mousemove', moveTooltip);
    key.addEventListener('mouseleave', hideTooltip);

    pianoEl.appendChild(key);
    keyElements.set(m, key);
  }
}

function showTooltip(keyEl, midi) {
  tooltipEl.textContent = midiToName(midi);
  tooltipEl.hidden = false;
  positionTooltip(keyEl);
}

function moveTooltip(e) {
  tooltipEl.style.left = e.offsetX + e.target.offsetWidth / 2 + 'px';
  tooltipEl.style.top = e.offsetY + 'px';
}

function positionTooltip(keyEl) {
  tooltipEl.style.left = keyEl.offsetLeft + keyEl.offsetWidth / 2 + 'px';
  tooltipEl.style.top = keyEl.offsetTop + 10 + 'px';
}

function hideTooltip() {
  tooltipEl.hidden = true;
}

function keyCenterX(midi) {
  const el = keyElements.get(midi);
  if (!el) return pianoEl.clientWidth / 2;
  return el.offsetLeft + el.offsetWidth / 2;
}

function setActiveKey(midi) {
  if (midi === lastMidi) return;
  if (lastMidi !== -1 && keyElements.has(lastMidi)) {
    keyElements.get(lastMidi).classList.remove('active');
  }
  if (keyElements.has(midi)) {
    keyElements.get(midi).classList.add('active');
  }
  lastMidi = midi;
}

function updatePitchUI(freq) {
  const midiFloat = freqToMidi(freq);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);

  setActiveKey(midi);
  pitchLabelEl.textContent = midiToName(midi);
  centsLabelEl.textContent = (cents > 0 ? '+' : '') + cents + '¢';

  const clamped = Math.max(-50, Math.min(50, cents));
  centsMarkerEl.style.left = ((clamped + 50) / 100 * 100) + '%';

  const x = keyCenterX(midi) / pianoEl.clientWidth * trailCanvas.width;
  pushTrailPoint(x);

  pitchHistory.push(freq);
  if (pitchHistory.length > HISTORY_LEN) pitchHistory.shift();
}

function clearPitchUI() {
  setActiveKey(-1);
  pitchLabelEl.textContent = '–';
  centsLabelEl.textContent = '';
  centsMarkerEl.style.left = '50%';
}

function pushTrailPoint(x) {
  const w = trailCanvas.width;
  const h = trailCanvas.height;
  offscreenCtx.clearRect(0, 0, w, h);
  offscreenCtx.drawImage(trailCanvas, 0, 0);
  trailCtx.clearRect(0, 0, w, h);
  trailCtx.globalAlpha = 0.92;
  trailCtx.drawImage(offscreen, 0, 3);
  trailCtx.globalAlpha = 1;
  trailCtx.fillStyle = '#e8442e';
  trailCtx.fillRect(x - 2, 0, 4, 5);
}

function fadeTrail() {
  const w = trailCanvas.width;
  const h = trailCanvas.height;
  trailCtx.fillStyle = 'rgba(255,255,255,0.06)';
  trailCtx.fillRect(0, 0, w, h);
}

function detectLoop() {
  requestAnimationFrame(detectLoop);
  if (!analyser.node) return;

  const buf = new Float32Array(analyser.node.fftSize);
  analyser.node.getFloatTimeDomainData(buf);

  if (rms(buf) < SILENCE_RMS) {
    clearPitchUI();
    fadeTrail();
    pitchHistory.length = 0;
    return;
  }

  const freq = yinPitch(buf, audioCtx.sampleRate);
  if (freq > 0 && freq >= MIN_FREQ && freq <= MAX_FREQ) {
    let f = freq;
    if (pitchHistory.length > 0) {
      const sorted = [...pitchHistory].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)];
      f = median * 0.5 + freq * 0.5;
    }
    updatePitchUI(f);
  } else {
    clearPitchUI();
    fadeTrail();
  }
}

async function initAudio() {
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });
  } catch (err) {
    document.getElementById('mic-error').hidden = false;
    return;
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaStreamSource(micStream);
  analyser.node = audioCtx.createAnalyser();
  analyser.node.fftSize = 2048;
  analyser.node.smoothingTimeConstant = 0;
  source.connect(analyser.node);

  recordBtn.disabled = false;
  detectLoop();
}

function toggleRecording() {
  if (!recording) {
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(micStream);
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      if (lastRecordingUrl) URL.revokeObjectURL(lastRecordingUrl);
      lastRecordingUrl = URL.createObjectURL(blob);
      replayEl.src = lastRecordingUrl;
      replayWrap.hidden = false;
    };
    mediaRecorder.start();
    recording = true;
    replayEl.pause();
    recordStart = Date.now();
    recordBtn.classList.add('recording');
    recordBtn.innerHTML = '&#9632; Stop &amp; download';
    recordStatus.hidden = false;
    recordTimer = setInterval(() => {
      const s = Math.floor((Date.now() - recordStart) / 1000);
      recordTimeEl.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  } else {
    mediaRecorder.stop();
    recording = false;
    clearInterval(recordTimer);
    recordBtn.classList.remove('recording');
    recordBtn.innerHTML = '&#9679; Record your singing';
    recordStatus.hidden = true;
  }
}

function init() {
  pianoEl = document.getElementById('piano');
  trailCanvas = document.getElementById('pitch-trail');
  trailCtx = trailCanvas.getContext('2d');
  offscreen = document.createElement('canvas');
  offscreenCtx = offscreen.getContext('2d');
  pitchLabelEl = document.getElementById('pitch-label');
  centsLabelEl = document.getElementById('cents-label');
  centsMarkerEl = document.getElementById('cents-marker');
  tooltipEl = document.getElementById('key-tooltip');
  recordBtn = document.getElementById('record-btn');
  recordStatus = document.getElementById('record-status');
  recordTimeEl = document.getElementById('record-time');
  replayEl = document.getElementById('replay');
  replayWrap = document.getElementById('replay-wrap');

  buildPiano();

  const resize = () => {
    trailCanvas.width = pianoEl.clientWidth;
    offscreen.width = trailCanvas.width;
    offscreen.height = trailCanvas.height;
  };
  resize();
  window.addEventListener('resize', resize);

  initAudio();
  recordBtn.addEventListener('click', toggleRecording);
}

document.addEventListener('DOMContentLoaded', init);
