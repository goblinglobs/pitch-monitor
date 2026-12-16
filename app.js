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

const SETTINGS_KEY = 'pitchTrainSettings';
const HISTORY_KEY = 'pitchTrainHistory';
const ATTACK_WINDOW_MS = 300;
const defaultSettings = {
  toleranceCents: 5, // display only: live color + highlighted score
  toneLength: 1,
  holdLength: 3,
  toneOn: true,
  refSound: 'voice', // voice | piano | sine
  autoNext: false,
  rangeLow: 48,  // C3
  rangeHigh: 72, // C5
};

const train = {
  mode: 'train', // Train is the default mode on load
  phase: 'idle', // idle | reference | listen | hold | result
  targetMidi: null,
  attemptId: 0,
  attackSamples: [],
  attackStart: 0,
  holdStart: 0,
  holdVoicedMs: 0,
  holdInTune5: 0,
  holdInTune12: 0,
  holdInTune25: 0,
  holdCentsSum: 0,
  holdAbsCentsSum: 0,
  lastFrameTs: 0,
  pendingAttack: null,
  attempts: [], // session-only, feeds the stats line
  history: [], // persisted long-term attempts (decisions/006)
  streak: 0,
  bestStreak: 0,
  rangePick: null, // null | 'low' | 'high'
  settings: { ...defaultSettings },
};

let lastTargetMidi = -1;
let modeMonitorBtn, modeTrainBtn, trainPanel, trainStatus, randomBtn, nextBtn, trainResult, trainStats, holdBar, holdBarFill;
let rangeLowBtn, rangeHighBtn, setTolerance, setTonelen, setHoldlen, setToneon, setRefsound, setAutonext;
let exportBtn, importBtn, clearHistoryBtn, importFile;
let historyDetails, sessionList, sessionHoldHead, dayList, dayHoldHead, dayChart, chartCtx, chartMetric;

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
    key.addEventListener('click', () => onKeyClick(m));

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

function centsState(absC) {
  const tol = train.settings.toleranceCents;
  if (absC <= tol) return 'good';
  if (absC <= Math.max(12, tol)) return 'ok';
  return 'bad';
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

  const exercising = train.mode === 'train' && (train.phase === 'reference' || train.phase === 'listen' || train.phase === 'hold');
  const state = exercising ? centsState(Math.abs(cents)) : '';
  const trailColors = { good: '#2e9e44', ok: '#e8a13c', bad: '#e8442e' };
  const trailColor = trailColors[state] || '#e8442e';
  centsLabelEl.className = 'cents-label' + (state ? ' cents-' + state : '');

  const x = keyCenterX(midi) / pianoEl.clientWidth * trailCanvas.width;
  pushTrailPoint(x, trailColor);

  pitchHistory.push(freq);
  if (pitchHistory.length > HISTORY_LEN) pitchHistory.shift();

  onPitchFrame(midiFloat, cents);
}

function clearPitchUI() {
  setActiveKey(-1);
  pitchLabelEl.textContent = '–';
  centsLabelEl.textContent = '';
  centsLabelEl.className = 'cents-label';
  centsMarkerEl.style.left = '50%';
  onSilenceFrame();
}

function pushTrailPoint(x, color) {
  const w = trailCanvas.width;
  const h = trailCanvas.height;
  offscreenCtx.clearRect(0, 0, w, h);
  offscreenCtx.drawImage(trailCanvas, 0, 0);
  trailCtx.clearRect(0, 0, w, h);
  trailCtx.globalAlpha = 0.92;
  trailCtx.drawImage(offscreen, 0, 3);
  trailCtx.globalAlpha = 1;
  trailCtx.fillStyle = color;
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
  randomBtn.disabled = false;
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
    recordBtn.innerHTML = '&#9632; Stop';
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

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) Object.assign(train.settings, JSON.parse(raw));
  } catch (e) { /* ignore corrupt settings */ }
  if (![5, 12, 25].includes(train.settings.toleranceCents)) train.settings.toleranceCents = 5;
  if (!['voice', 'piano', 'sine'].includes(train.settings.refSound)) train.settings.refSound = 'voice';
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(train.settings));
  } catch (e) { /* storage unavailable */ }
}

// History entries are raw and setting-independent (decisions/002). On load
// and import, malformed entries are dropped and numbers clamped into range.
function sanitizeHistoryEntry(e) {
  if (!e || typeof e !== 'object') return null;
  if (typeof e.ts !== 'string' || isNaN(Date.parse(e.ts))) return null;
  if (!Number.isInteger(e.targetMidi) || e.targetMidi < 0 || e.targetMidi > 127) return null;
  const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : null);
  const attackCents = num(e.attackCents, -2400, 2400);
  const holdPct5 = num(e.holdPct5, 0, 100);
  const holdPct12 = num(e.holdPct12, 0, 100);
  const holdPct25 = num(e.holdPct25, 0, 100);
  const holdMeanCents = num(e.holdMeanCents, -2400, 2400);
  const holdMeanAbsCents = num(e.holdMeanAbsCents, 0, 2400);
  if (attackCents === null || holdPct5 === null || holdPct12 === null || holdPct25 === null ||
      holdMeanCents === null || holdMeanAbsCents === null) return null;
  return {
    ts: e.ts,
    target: typeof e.target === 'string' && e.target ? e.target : midiToName(e.targetMidi),
    targetMidi: e.targetMidi,
    attackCents,
    wrongNote: !!e.wrongNote,
    holdPct5, holdPct12, holdPct25,
    holdMeanCents, holdMeanAbsCents,
  };
}

function byTs(a, b) {
  return a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0;
}

function loadHistory() {
  train.history = [];
  let raw = null;
  try { raw = localStorage.getItem(HISTORY_KEY); } catch (e) { return; }
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    if (!data || data.version !== 1 || !Array.isArray(data.entries)) return;
    train.history = data.entries.map(sanitizeHistoryEntry).filter(Boolean).sort(byTs);
  } catch (e) {
    train.history = [];
  }
}

function saveHistory() {
  // No hard cap: on quota errors drop the oldest 10% and retry (decisions/006).
  let entries = train.history;
  for (;;) {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify({ version: 1, entries }));
      return;
    } catch (e) {
      if (entries.length === 0) return;
      entries = entries.slice(Math.ceil(entries.length / 10));
      train.history = entries;
    }
  }
}

async function exportHistory() {
  const payload = JSON.stringify({ version: 1, entries: train.history }, null, 2);
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: 'pitch-train-history.json',
        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
      });
      const w = await handle.createWritable();
      await w.write(payload);
      await w.close();
      setStatus('Saved ' + train.history.length + ' attempts to the chosen file');
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return; // user cancelled the picker
      // otherwise fall through to a plain download
    }
  }
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'pitch-train-history.json';
  a.click();
  URL.revokeObjectURL(url);
  setStatus('Downloaded history (' + train.history.length + ' attempts)');
}

function importHistoryFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || data.version !== 1 || !Array.isArray(data.entries)) {
        setStatus('Import failed: not a version 1 history file');
        return;
      }
      const seen = new Set(train.history.map(e => e.ts + '|' + e.targetMidi));
      let added = 0;
      for (const raw of data.entries) {
        const e = sanitizeHistoryEntry(raw);
        if (!e) continue;
        const key = e.ts + '|' + e.targetMidi;
        if (seen.has(key)) continue; // dedupe by ts + targetMidi; local wins (decisions/004, 006)
        seen.add(key);
        train.history.push(e);
        added++;
      }
      train.history.sort(byTs);
      saveHistory();
      renderHistoryViews();
      setStatus('Imported ' + added + ' new ' + (added === 1 ? 'entry' : 'entries') +
        ' — ' + train.history.length + ' saved in total');
    } catch (err) {
      setStatus('Import failed: could not parse the file');
    }
  };
  reader.onerror = () => setStatus('Import failed: could not read the file');
  reader.readAsText(file);
}

function clearHistory() {
  if (train.history.length === 0) { setStatus('No saved history yet'); return; }
  if (!confirm('Delete all ' + train.history.length + ' saved attempts? Export a backup first — this cannot be undone.')) return;
  train.history = [];
  saveHistory();
  renderHistoryViews();
  setStatus('History cleared');
}

function updateRangeButtons() {
  rangeLowBtn.textContent = train.rangePick === 'low' ? 'pick low…' : midiToName(train.settings.rangeLow);
  rangeHighBtn.textContent = train.rangePick === 'high' ? 'pick high…' : midiToName(train.settings.rangeHigh);
  rangeLowBtn.classList.toggle('armed', train.rangePick === 'low');
  rangeHighBtn.classList.toggle('armed', train.rangePick === 'high');
}

function applySettingsToUI() {
  setTolerance.value = String(train.settings.toleranceCents);
  setTonelen.value = String(train.settings.toneLength);
  setHoldlen.value = String(train.settings.holdLength);
  setToneon.value = train.settings.toneOn ? 'on' : 'off';
  setRefsound.value = train.settings.refSound;
  setAutonext.value = train.settings.autoNext ? 'auto' : 'manual';
  updateRangeButtons();
}

function setStatus(text) {
  trainStatus.textContent = text;
}

function setTargetHighlight(midi) {
  if (lastTargetMidi !== -1 && keyElements.has(lastTargetMidi)) {
    keyElements.get(lastTargetMidi).classList.remove('target');
  }
  if (midi !== -1 && keyElements.has(midi)) {
    keyElements.get(midi).classList.add('target');
  }
  lastTargetMidi = midi;
}

function playReference(midi) {
  return new Promise((resolve) => {
    if (!audioCtx) { resolve(); return; }
    const dur = train.settings.toneLength;
    const t = audioCtx.currentTime;
    const f0 = midiToFreq(midi);
    const master = audioCtx.createGain();
    master.gain.setValueAtTime(0.0001, t);
    master.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    master.gain.setValueAtTime(0.25, t + Math.max(0.02, dur - 0.05));
    master.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    master.connect(audioCtx.destination);

    const kind = train.settings.refSound;
    const oscs = [];
    if (kind === 'piano') {
      // additive harmonics; fundamental rings ~1s, higher ones decay faster
      const amps = [1, 0.5, 0.3, 0.18, 0.1, 0.06];
      amps.forEach((amp, k) => {
        const o = audioCtx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f0 * (k + 1);
        const g = audioCtx.createGain();
        const tau = 0.9 / Math.pow(k + 1, 0.5);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(amp * 0.25, t + 0.005);
        g.gain.setTargetAtTime(0.0001, t + 0.005, tau);
        o.connect(g);
        g.connect(master);
        oscs.push(o);
      });
    } else if (kind === 'voice') {
      // male "ah": sawtooth + vibrato through formant bandpass filters
      const o = audioCtx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f0;
      const lfo = audioCtx.createOscillator();
      lfo.frequency.value = 5.5;
      const lfoGain = audioCtx.createGain();
      lfoGain.gain.value = 7; // cents of vibrato depth
      lfo.connect(lfoGain);
      lfoGain.connect(o.detune);
      const formants = [[730, 80, 1.0], [1090, 90, 0.5], [2440, 120, 0.25]];
      for (const [ff, bw, g] of formants) {
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = ff;
        bp.Q.value = ff / bw;
        const fg = audioCtx.createGain();
        fg.gain.value = g;
        o.connect(bp);
        bp.connect(fg);
        fg.connect(master);
      }
      oscs.push(o, lfo);
    } else {
      const o = audioCtx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f0;
      o.connect(master);
      oscs.push(o);
    }

    oscs.forEach(o => { o.start(t); o.stop(t + dur + 0.1); });
    oscs[0].onended = () => resolve();
  });
}

function randomTarget() {
  const lo = Math.min(train.settings.rangeLow, train.settings.rangeHigh);
  const hi = Math.max(train.settings.rangeLow, train.settings.rangeHigh);
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function resetHoldBar() {
  holdBar.hidden = false;
  holdBarFill.style.width = '0%';
  holdBarFill.className = 'hold-bar-fill';
}

function updateHoldBar(now, cents) {
  const total = train.settings.holdLength * 1000;
  const pct = Math.min(100, (now - train.holdStart) / total * 100);
  holdBarFill.style.width = pct + '%';
  const state = centsState(Math.abs(cents));
  holdBarFill.className = 'hold-bar-fill' + (state === 'good' ? '' : ' ' + state);
}

function startAttempt(midi) {
  if (train.mode !== 'train') return;
  const id = ++train.attemptId;
  train.targetMidi = midi;
  setTargetHighlight(midi);
  train.attackSamples = [];
  train.attackStart = 0;
  train.pendingAttack = null;
  nextBtn.hidden = true;
  resetHoldBar();
  train.phase = train.settings.toneOn ? 'reference' : 'listen';
  setStatus(train.settings.toneOn ? 'Listen…' : 'Sing now…');
  if (train.settings.toneOn) {
    playReference(midi).then(() => {
      if (train.attemptId === id && train.mode === 'train' && train.phase === 'reference') {
        train.phase = 'listen';
        setStatus('Sing now…');
      }
    });
  }
}

function evaluateAttack() {
  const samples = train.attackSamples.slice().sort((a, b) => a - b);
  const attackMidiFloat = samples[Math.floor(samples.length / 2)];
  const sungMidi = Math.round(attackMidiFloat);
  train.pendingAttack = {
    wrongNote: sungMidi !== train.targetMidi,
    sungName: midiToName(sungMidi),
    attackCents: Math.round((attackMidiFloat - train.targetMidi) * 100),
  };
  train.phase = 'hold';
  train.holdStart = performance.now();
  train.holdVoicedMs = 0;
  train.holdInTune5 = 0;
  train.holdInTune12 = 0;
  train.holdInTune25 = 0;
  train.holdCentsSum = 0;
  train.holdAbsCentsSum = 0;
  train.lastFrameTs = 0;
  setStatus('Hold…');
}

function finishAttempt() {
  if (train.phase !== 'hold' || !train.pendingAttack) return;
  const a = train.pendingAttack;
  const pct = (ms) => train.holdVoicedMs > 0 ? Math.round(100 * ms / train.holdVoicedMs) : 0;
  const attempt = {
    ts: new Date().toISOString(),
    target: midiToName(train.targetMidi),
    targetMidi: train.targetMidi,
    attackCents: a.attackCents,
    wrongNote: a.wrongNote,
    holdPct5: pct(train.holdInTune5),
    holdPct12: pct(train.holdInTune12),
    holdPct25: pct(train.holdInTune25),
    holdMeanCents: train.holdVoicedMs > 0 ? Math.round(train.holdCentsSum / train.holdVoicedMs) : 0,
    holdMeanAbsCents: train.holdVoicedMs > 0 ? Math.round(train.holdAbsCentsSum / train.holdVoicedMs) : 0,
  };
  train.attempts.push(attempt);
  train.history.push(attempt);
  saveHistory();

  // streak is fixed at ±5¢, independent of the display tolerance setting
  if (!attempt.wrongNote && Math.abs(attempt.attackCents) <= 5) {
    train.streak++;
    train.bestStreak = Math.max(train.bestStreak, train.streak);
  } else {
    train.streak = 0;
  }

  train.phase = 'result';
  holdBarFill.style.width = '100%';
  renderResult(attempt);
  renderStats();
  renderHistoryViews();
  if (train.settings.autoNext) {
    setStatus('Next target…');
    const id = train.attemptId;
    setTimeout(() => {
      if (train.attemptId === id && train.mode === 'train' && train.phase === 'result') {
        startAttempt(randomTarget());
      }
    }, 1500);
  } else {
    setStatus('Press Next for a new target');
    nextBtn.hidden = false;
  }
}

function onPitchFrame(midiFloat, cents) {
  if (train.mode !== 'train') return;
  const now = performance.now();
  if (train.phase === 'listen') {
    if (train.attackStart === 0) train.attackStart = now;
    train.attackSamples.push(midiFloat);
    if (now - train.attackStart >= ATTACK_WINDOW_MS) evaluateAttack();
  } else if (train.phase === 'hold') {
    const dt = Math.min(100, train.lastFrameTs ? now - train.lastFrameTs : 16);
    const absC = Math.abs(cents);
    train.holdVoicedMs += dt;
    train.holdCentsSum += cents * dt;
    train.holdAbsCentsSum += absC * dt;
    if (absC <= 5) train.holdInTune5 += dt;
    if (absC <= 12) train.holdInTune12 += dt;
    if (absC <= 25) train.holdInTune25 += dt;
    updateHoldBar(now, cents);
    if (now - train.holdStart >= train.settings.holdLength * 1000) finishAttempt();
  }
  train.lastFrameTs = now;
}

function onSilenceFrame() {
  if (train.mode !== 'train') return;
  train.lastFrameTs = 0;
  if (train.phase === 'hold' && performance.now() - train.holdStart >= train.settings.holdLength * 1000) {
    finishAttempt();
  }
}

function onKeyClick(m) {
  if (train.mode !== 'train') return;
  if (train.rangePick) {
    if (train.rangePick === 'low') train.settings.rangeLow = m;
    else train.settings.rangeHigh = m;
    train.rangePick = null;
    saveSettings();
    updateRangeButtons();
    setStatus('Range set: ' + midiToName(Math.min(train.settings.rangeLow, train.settings.rangeHigh)) +
      '–' + midiToName(Math.max(train.settings.rangeLow, train.settings.rangeHigh)) + '. Pick a target or press Random');
    return;
  }
  startAttempt(m);
}

function armRangePick(which) {
  train.rangePick = train.rangePick === which ? null : which;
  updateRangeButtons();
  setStatus(train.rangePick ? 'Click a piano key to set the ' + which + ' end of the range' : 'Range picker cancelled');
}

function renderResult(a) {
  trainResult.hidden = false;
  trainResult.innerHTML = '';
  const mk = (label, value, cls) => {
    const item = document.createElement('span');
    item.className = 'result-item' + (cls ? ' ' + cls : '');
    const l = document.createElement('span');
    l.className = 'result-label';
    l.textContent = label;
    const v = document.createElement('span');
    v.className = 'result-value';
    v.textContent = value;
    item.appendChild(l);
    item.appendChild(v);
    return item;
  };
  trainResult.appendChild(mk('Target', a.target));
  const c = a.attackCents;
  const tol = train.settings.toleranceCents;
  const grade = Math.abs(c) <= tol ? 'dead on' : (Math.abs(c) <= 12 ? 'close' : 'off');
  const wrongName = train.pendingAttack ? train.pendingAttack.sungName : '';
  const attackText = (a.wrongNote ? 'wrong note: ' + wrongName + ' · ' : '') +
    (c > 0 ? '+' : '') + c + '¢ ' + grade;
  const cls = Math.abs(c) <= tol ? 'good' : (Math.abs(c) <= 12 ? 'ok' : 'bad');
  trainResult.appendChild(mk('Attack', attackText, cls));
  for (const t of [5, 12, 25]) {
    const p = a['holdPct' + t];
    const item = mk('Hold ±' + t + '¢', p + '%', p >= 80 ? 'good' : (p >= 50 ? 'ok' : 'bad'));
    if (t !== tol) item.classList.add('dim');
    trainResult.appendChild(item);
  }
  const hm = a.holdMeanCents;
  trainResult.appendChild(mk('Hold mean', (hm > 0 ? '+' : '') + hm + '¢', Math.abs(hm) <= tol ? 'good' : ''));
  const ha = a.holdMeanAbsCents;
  trainResult.appendChild(mk('Hold |mean|', ha + '¢', ha <= tol ? 'good' : (ha <= 12 ? 'ok' : 'bad')));
}

function renderStats() {
  const n = train.attempts.length;
  if (n === 0) {
    trainStats.textContent = '';
    return;
  }
  const avg = Math.round(train.attempts.reduce((s, a) => s + Math.abs(a.attackCents), 0) / n);
  trainStats.textContent = 'Attempts: ' + n +
    ' · Avg |attack|: ' + avg + '¢' +
    ' · Best streak: ' + train.bestStreak;
}

// ---- History views (decisions/007) ----

function dayKeyOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function dayLabelOf(ts) {
  const d = new Date(ts);
  return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function attackClass(c) {
  const a = Math.abs(c);
  return a <= train.settings.toleranceCents ? 'good' : (a <= 12 ? 'ok' : 'bad');
}

function median(nums) {
  const s = nums.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

// Aggregates raw history by local calendar day; train.history is kept sorted by ts.
function aggregateByDay() {
  const days = new Map();
  for (const e of train.history) {
    const key = dayKeyOf(e.ts);
    if (!days.has(key)) days.set(key, { key, label: dayLabelOf(e.ts), entries: [] });
    days.get(key).entries.push(e);
  }
  const rows = [];
  for (const v of days.values()) {
    const n = v.entries.length;
    let wrong = 0, centsSum = 0, correct = 0, inTune5 = 0, h5 = 0, h12 = 0, h25 = 0;
    const absVals = [];
    let streak = 0, best = 0;
    for (const e of v.entries) {
      absVals.push(Math.abs(e.attackCents));
      h5 += e.holdPct5; h12 += e.holdPct12; h25 += e.holdPct25;
      if (e.wrongNote) { wrong++; streak = 0; continue; }
      // bias = signed mean over correct-note attempts only; a wrong note is a
      // mistake, not a flat/sharp habit
      centsSum += e.attackCents; correct++;
      // streak is fixed at ±5¢, independent of the display tolerance setting
      if (Math.abs(e.attackCents) <= 5) { inTune5++; streak++; if (streak > best) best = streak; }
      else streak = 0;
    }
    rows.push({
      key: v.key, label: v.label, n, wrong,
      avgAttack: correct > 0 ? Math.round(centsSum / correct) : null,
      medAbsAttack: median(absVals),
      pct5: Math.round(100 * inTune5 / n),
      avgHold5: Math.round(h5 / n),
      avgHold12: Math.round(h12 / n),
      avgHold25: Math.round(h25 / n),
      bestStreak: best,
    });
  }
  rows.sort((a, b) => (a.key < b.key ? 1 : -1)); // newest day first
  return rows;
}

function tableRow(cells) {
  const tr = document.createElement('tr');
  for (const [cls, text] of cells) {
    const td = document.createElement('td');
    td.className = cls;
    td.textContent = text;
    tr.appendChild(td);
  }
  return tr;
}

function emptyRow(colSpan, text) {
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = colSpan;
  td.className = 'history-empty';
  td.textContent = text;
  tr.appendChild(td);
  return tr;
}

function renderSessionList() {
  sessionList.innerHTML = '';
  if (train.attempts.length === 0) {
    sessionList.appendChild(emptyRow(4, 'No attempts this session yet'));
    return;
  }
  const tol = train.settings.toleranceCents;
  sessionHoldHead.textContent = 'Hold ±' + tol + '¢';
  for (const a of train.attempts) {
    const t = new Date(a.ts);
    const time = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ':' + String(t.getSeconds()).padStart(2, '0');
    const c = a.attackCents;
    sessionList.appendChild(tableRow([
      ['h-time', time],
      ['h-target', a.target],
      [attackClass(c), (a.wrongNote ? 'wrong note · ' : '') + (c > 0 ? '+' : '') + c + '¢'],
      ['h-dim', a['holdPct' + tol] + '%'],
    ]));
  }
  const scroller = sessionList.parentElement;
  scroller.scrollTop = scroller.scrollHeight;
}

function renderDayList() {
  dayList.innerHTML = '';
  const rows = aggregateByDay();
  if (rows.length === 0) {
    dayList.appendChild(emptyRow(7, 'No saved attempts yet'));
    return;
  }
  const tol = train.settings.toleranceCents;
  dayHoldHead.textContent = 'Hold ±' + tol + '¢';
  for (const r of rows) {
    dayList.appendChild(tableRow([
      ['h-target', r.key],
      ['h-dim', r.n + (r.n === 1 ? ' attempt' : ' attempts') + (r.wrong ? ' · ' + r.wrong + ' wrong' : '')],
      [r.avgAttack === null ? 'h-dim' : attackClass(r.avgAttack),
        r.avgAttack === null ? '—' : (r.avgAttack > 0 ? '+' : '') + r.avgAttack + '¢'],
      [attackClass(r.medAbsAttack), r.medAbsAttack + '¢'],
      [r.pct5 >= 80 ? 'good' : r.pct5 >= 50 ? 'ok' : 'bad', r.pct5 + '%'],
      ['h-dim', r['avgHold' + tol] + '%'],
      ['h-dim', String(r.bestStreak)],
    ]));
  }
}

function drawDayChart() {
  const cw = dayChart.clientWidth;
  if (cw > 0 && dayChart.width !== cw) dayChart.width = cw;
  const ctx = chartCtx;
  const w = dayChart.width, h = dayChart.height;
  ctx.clearRect(0, 0, w, h);
  if (w === 0) return; // History block still collapsed
  const rows = aggregateByDay().slice().reverse(); // oldest first, left to right
  if (rows.length === 0) {
    ctx.fillStyle = '#aaa';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('No saved attempts yet', 8, h / 2);
    return;
  }
  const metric = chartMetric.value;
  const padL = 6, padR = 6, padT = 24, padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const bw = plotW / rows.length;
  ctx.strokeStyle = '#ddd';
  ctx.beginPath();
  ctx.moveTo(padL, padT + plotH + 0.5);
  ctx.lineTo(w - padR, padT + plotH + 0.5);
  ctx.stroke();
  ctx.font = '9px sans-serif';
  const labelStep = Math.max(1, Math.ceil(rows.length * 34 / plotW));
  ctx.textAlign = 'center';
  rows.forEach((r, i) => {
    if (i % labelStep === 0 || i === rows.length - 1) {
      ctx.fillStyle = '#999';
      ctx.fillText(r.label, padL + i * bw + bw / 2, h - 10);
    }
  });
  if (metric === 'hold') {
    // three lines in one graph: avg hold % within ±5 / ±12 / ±25¢
    const series = [
      [rows.map(r => r.avgHold5), '#2e9e44', '±5¢'],
      [rows.map(r => r.avgHold12), '#e8a13c', '±12¢'],
      [rows.map(r => r.avgHold25), '#4169e1', '±25¢'],
    ];
    for (const [vals, color, name] of series) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      vals.forEach((v, i) => {
        const x = padL + i * bw + bw / 2;
        const y = padT + plotH - (v / 100) * plotH;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.fillStyle = color;
      vals.forEach((v, i) => {
        const x = padL + i * bw + bw / 2;
        const y = padT + plotH - (v / 100) * plotH;
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
      });
      // endpoint value label on the newest day
      const lx = padL + (vals.length - 1) * bw + bw / 2;
      const ly = padT + plotH - (vals[vals.length - 1] / 100) * plotH;
      ctx.textAlign = 'left';
      ctx.fillText(vals[vals.length - 1] + '%', Math.min(lx + 4, w - padR - 22), Math.max(9, ly - 3));
      ctx.textAlign = 'center';
    }
    // legend above the plot
    ctx.textAlign = 'left';
    let lx = padL + 2;
    for (const [, color, name] of series) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(lx, 9);
      ctx.lineTo(lx + 12, 9);
      ctx.stroke();
      ctx.fillStyle = '#555';
      ctx.fillText(name, lx + 15, 12);
      lx += 15 + ctx.measureText(name).width + 12;
    }
    ctx.lineWidth = 1;
  } else {
    // attack bars: median |attackCents| per day, fixed 5/12¢ coloring
    const values = rows.map(r => r.medAbsAttack);
    const max = Math.max(25, ...values);
    // fixed reference lines at the just (5¢) and audible (12¢) thresholds
    ctx.setLineDash([3, 3]);
    for (const ref of [5, 12]) {
      const ry = padT + plotH - Math.round((ref / max) * plotH);
      ctx.strokeStyle = ref === 5 ? '#2e9e44' : '#e8a13a';
      ctx.beginPath();
      ctx.moveTo(padL, ry + 0.5);
      ctx.lineTo(w - padR, ry + 0.5);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    rows.forEach((r, i) => {
      const v = values[i];
      const bh = Math.max(1, Math.round((v / max) * plotH));
      const x = padL + i * bw + 1;
      const y = padT + plotH - bh;
      const drawW = Math.max(1, bw - 2);
      ctx.fillStyle = v <= 5 ? '#2e9e44' : v <= 12 ? '#e8a13a' : '#e8442e';
      ctx.fillRect(x, y, drawW, bh);
      ctx.fillStyle = '#555';
      ctx.fillText(v + '¢', x + drawW / 2, Math.max(9, y - 3));
    });
  }
  ctx.textAlign = 'left';
}

function renderHistoryViews() {
  renderSessionList();
  renderDayList();
  drawDayChart();
}

function setMode(mode) {
  train.mode = mode;
  train.phase = 'idle';
  train.attemptId++;
  modeMonitorBtn.classList.toggle('active', mode === 'monitor');
  modeTrainBtn.classList.toggle('active', mode === 'train');
  trainPanel.hidden = mode !== 'train';
  historyDetails.hidden = mode !== 'train';
  setTargetHighlight(-1);
  nextBtn.hidden = true;
  holdBar.hidden = true;
  setStatus('Pick a target key or press Random');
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
  modeMonitorBtn = document.getElementById('mode-monitor');
  modeTrainBtn = document.getElementById('mode-train');
  trainPanel = document.getElementById('train-panel');
  trainStatus = document.getElementById('train-status');
  randomBtn = document.getElementById('random-btn');
  nextBtn = document.getElementById('next-btn');
  trainResult = document.getElementById('train-result');
  trainStats = document.getElementById('train-stats');
  holdBar = document.getElementById('hold-bar');
  holdBarFill = document.getElementById('hold-bar-fill');
  rangeLowBtn = document.getElementById('range-low-btn');
  rangeHighBtn = document.getElementById('range-high-btn');
  setTolerance = document.getElementById('set-tolerance');
  setTonelen = document.getElementById('set-tonelen');
  setHoldlen = document.getElementById('set-holdlen');
  setToneon = document.getElementById('set-toneon');
  setRefsound = document.getElementById('set-refsound');
  setAutonext = document.getElementById('set-autonext');
  exportBtn = document.getElementById('export-btn');
  importBtn = document.getElementById('import-btn');
  clearHistoryBtn = document.getElementById('clear-history-btn');
  importFile = document.getElementById('import-file');
  historyDetails = document.getElementById('train-history-details');
  sessionList = document.getElementById('session-list');
  sessionHoldHead = document.getElementById('session-hold-head');
  dayList = document.getElementById('day-list');
  dayHoldHead = document.getElementById('day-hold-head');
  dayChart = document.getElementById('day-chart');
  chartCtx = dayChart.getContext('2d');
  chartMetric = document.getElementById('chart-metric');

  loadSettings();
  loadHistory();
  applySettingsToUI();
  renderHistoryViews();

  modeMonitorBtn.addEventListener('click', () => setMode('monitor'));
  modeTrainBtn.addEventListener('click', () => setMode('train'));
  randomBtn.addEventListener('click', () => startAttempt(randomTarget()));
  nextBtn.addEventListener('click', () => startAttempt(randomTarget()));
  rangeLowBtn.addEventListener('click', () => armRangePick('low'));
  rangeHighBtn.addEventListener('click', () => armRangePick('high'));
  setTolerance.addEventListener('change', () => { train.settings.toleranceCents = Number(setTolerance.value); saveSettings(); renderHistoryViews(); });
  setTonelen.addEventListener('change', () => { train.settings.toneLength = Number(setTonelen.value); saveSettings(); });
  setHoldlen.addEventListener('change', () => { train.settings.holdLength = Number(setHoldlen.value); saveSettings(); });
  setToneon.addEventListener('change', () => { train.settings.toneOn = setToneon.value === 'on'; saveSettings(); });
  setRefsound.addEventListener('change', () => { train.settings.refSound = setRefsound.value; saveSettings(); });
  setAutonext.addEventListener('change', () => { train.settings.autoNext = setAutonext.value === 'auto'; saveSettings(); });
  exportBtn.addEventListener('click', exportHistory);
  importBtn.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', () => {
    if (importFile.files && importFile.files[0]) importHistoryFile(importFile.files[0]);
    importFile.value = '';
  });
  clearHistoryBtn.addEventListener('click', clearHistory);
  historyDetails.addEventListener('toggle', () => { if (historyDetails.open) drawDayChart(); });
  chartMetric.addEventListener('change', drawDayChart);

  buildPiano();

  const resize = () => {
    trailCanvas.width = pianoEl.clientWidth;
    offscreen.width = trailCanvas.width;
    offscreen.height = trailCanvas.height;
    if (historyDetails.open) drawDayChart();
  };
  resize();
  window.addEventListener('resize', resize);

  initAudio();
  recordBtn.addEventListener('click', toggleRecording);
}

document.addEventListener('DOMContentLoaded', init);
