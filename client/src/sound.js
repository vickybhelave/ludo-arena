// Lightweight Web Audio sound effects (original synthesized tones, no external assets).
let ctx = null;
let muted = localStorage.getItem('ludo_muted') === '1';

function audio() {
  if (muted) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}

function tone({ type = 'sine', f1 = 440, f2 = f1, dur = 0.12, gain = 0.06, delay = 0 }) {
  const c = audio();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.connect(g);
  g.connect(c.destination);
  const t = c.currentTime + delay;
  o.type = type;
  o.frequency.setValueAtTime(f1, t);
  if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.start(t);
  o.stop(t + dur + 0.01);
}

export function playSound(kind) {
  switch (kind) {
    case 'dice':
      tone({ type: 'square', f1: 260, f2: 90, dur: 0.13, gain: 0.05 });
      tone({ type: 'square', f1: 200, f2: 70, dur: 0.1, gain: 0.04, delay: 0.14 });
      break;
    case 'move':
      tone({ type: 'sine', f1: 520, f2: 320, dur: 0.09, gain: 0.06 });
      break;
    case 'capture':
      tone({ type: 'sawtooth', f1: 240, f2: 65, dur: 0.25, gain: 0.07 });
      tone({ type: 'triangle', f1: 600, f2: 900, dur: 0.12, gain: 0.04, delay: 0.1 });
      break;
    case 'home':
      tone({ type: 'triangle', f1: 440, f2: 660, dur: 0.14, gain: 0.06 });
      tone({ type: 'triangle', f1: 660, f2: 880, dur: 0.18, gain: 0.06, delay: 0.12 });
      break;
    case 'win':
      [440, 554, 659, 880].forEach((f, i) => tone({ type: 'triangle', f1: f, dur: 0.22, gain: 0.06, delay: i * 0.12 }));
      break;
    default:
      tone({ type: 'sine', f1: 620, dur: 0.05, gain: 0.035 });
  }
}

export function isMuted() { return muted; }
export function setMuted(v) {
  muted = !!v;
  localStorage.setItem('ludo_muted', muted ? '1' : '0');
  return muted;
}
