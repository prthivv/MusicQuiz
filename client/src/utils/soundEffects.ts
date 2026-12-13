// Lightweight Web Audio API arcade sound effects (zero external audio files)

const SFX_STORAGE_KEY = 'musicQuizSfxMuted';

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSfxMuted(): boolean {
  try {
    return localStorage.getItem(SFX_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setSfxMuted(muted: boolean): void {
  try {
    localStorage.setItem(SFX_STORAGE_KEY, String(muted));
  } catch {
    // ignore
  }
}

function playTone(
  freq: number,
  duration: number,
  type: OscillatorType = 'triangle',
  delay = 0,
  gainValue = 0.14
) {
  if (isSfxMuted()) return;
  const ctx = getCtx();
  if (!ctx) return;

  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playCorrectSfx(): void {
  playTone(523.25, 0.12, 'triangle', 0, 0.16);   // C5
  playTone(659.25, 0.12, 'triangle', 0.08, 0.16); // E5
  playTone(783.99, 0.22, 'triangle', 0.16, 0.18); // G5
}

export function playWrongSfx(): void {
  playTone(220, 0.16, 'sawtooth', 0, 0.11);
  playTone(165, 0.24, 'sawtooth', 0.12, 0.11);
}

export function playCountdownTickSfx(): void {
  playTone(440, 0.08, 'sine', 0, 0.1);
}

export function playCountdownGoSfx(): void {
  playTone(587.33, 0.1, 'triangle', 0, 0.14);
  playTone(880, 0.2, 'triangle', 0.08, 0.16);
}

export function playFanfareSfx(): void {
  playTone(523.25, 0.12, 'triangle', 0, 0.15);
  playTone(659.25, 0.12, 'triangle', 0.1, 0.15);
  playTone(783.99, 0.12, 'triangle', 0.2, 0.15);
  playTone(1046.5, 0.35, 'triangle', 0.3, 0.18);
}
