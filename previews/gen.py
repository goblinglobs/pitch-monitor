import wave, struct, math, os

SR = 44100
DUR = 1.5
F0 = 440.0

def write_wav(path, samples):
    with wave.open(path, 'w') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b''.join(struct.pack('<h', max(-32767, min(32767, int(s * 32767)))) for s in samples))

def envelope(n):
    # 20 ms attack, 80 ms release
    a = int(0.02 * SR); r = int(0.08 * SR)
    env = []
    for i in range(n):
        if i < a: env.append(i / a)
        elif i > n - r: env.append(max(0.0, (n - i) / r))
        else: env.append(1.0)
    return env

def saw_voice():
    n = int(DUR * SR)
    # vibrato: ~5.5 Hz, +/-0.4% (~+/-7 cents)
    phase = 0.0
    raw = []
    for i in range(n):
        t = i / SR
        f = F0 * (1 + 0.004 * math.sin(2 * math.pi * 5.5 * t))
        phase += f / SR
        raw.append(2.0 * (phase % 1.0) - 1.0)
    # formant bandpass filters (RBJ BPF, constant skirt gain) for "ah": 730/1090/2440 Hz
    formants = [(730.0, 80.0, 1.0), (1090.0, 90.0, 0.5), (2440.0, 120.0, 0.25)]
    out = [0.0] * n
    for f0, bw, g in formants:
        Q = f0 / bw
        w0 = 2 * math.pi * f0 / SR
        alpha = math.sin(w0) / (2 * Q)
        b0 = alpha; b1 = 0.0; b2 = -alpha
        a0 = 1 + alpha; a1 = -2 * math.cos(w0); a2 = 1 - alpha
        b0/=a0; b1/=a0; b2/=a0; a1/=a0; a2/=a0
        x1=x2=y1=y2=0.0
        for i in range(n):
            x = raw[i]
            y = b0*x + b1*x1 + b2*x2 - a1*y1 - a2*y2
            out[i] += g * y
            x2=x1; x1=x; y2=y1; y1=y
    env = envelope(n)
    peak = max(abs(s) for s in out) or 1.0
    return [s / peak * 0.8 * e for s, e in zip(out, env)]

def piano():
    n = int(DUR * SR)
    t = [i / SR for i in range(n)]
    harm = [(1, 1.0), (2, 0.5), (3, 0.3), (4, 0.18), (5, 0.1), (6, 0.06)]
    out = [0.0] * n
    for k, amp in harm:
        tau = 0.9 / (k ** 0.5)  # fundamental rings ~1s, higher harmonics decay faster
        for i in range(n):
            out[i] += amp * math.sin(2 * math.pi * F0 * k * t[i]) * math.exp(-t[i] / tau)
    env = envelope(n)
    # shorten effective decay feel with a faster overall envelope
    peak = max(abs(s) for s in out) or 1.0
    return [s / peak * 0.8 * e for s, e in zip(out, env)]

write_wav('voice-ah-A4.wav', saw_voice())
write_wav('piano-A4.wav', piano())
write_wav('sine-A4.wav', [0.8 * e * math.sin(2*math.pi*F0*i/SR) for i, e in enumerate(envelope(int(DUR*SR)))])
print('done')
