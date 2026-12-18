// Synthesized zero-dependency Web Audio SFX & Ambient Engine for educational games

let audioCtx: AudioContext | null = null;
let masterVolume = 0.85;
let sfxVolume = 0.85;
let musicVolume = 0.35;
let ambientTimer: ReturnType<typeof setInterval> | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  freqStart: number,
  freqEnd: number,
  duration: number,
  type: OscillatorType = 'sine',
  volume = 0.18,
  delay = 0,
  channel: 'sfx' | 'music' = 'sfx'
) {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    const chVol = channel === 'music' ? musicVolume : sfxVolume;
    const scaled = Math.max(0.0005, volume * masterVolume * chVol);
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0005, now);
    gain.gain.linearRampToValueAtTime(scaled, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  } catch {
    // Ignore blocked audio contexts cleanly
  }
}

export const gameAudio = {
  setVolumes(opts: { master?: number; sfx?: number; music?: number }) {
    if (typeof opts.master === 'number') masterVolume = Math.max(0, Math.min(1, opts.master));
    if (typeof opts.sfx === 'number') sfxVolume = Math.max(0, Math.min(1, opts.sfx));
    if (typeof opts.music === 'number') musicVolume = Math.max(0, Math.min(1, opts.music));
  },
  getVolumes() {
    return { master: masterVolume, sfx: sfxVolume, music: musicVolume };
  },
  startAmbient(enabled: boolean) {
    this.stopAmbient();
    if (!enabled) return;
    const chordSets = [
      [130.81, 196.0, 261.63],
      [146.83, 220.0, 293.66],
      [110.0, 164.81, 220.0],
      [164.81, 246.94, 329.63],
    ];
    let step = 0;
    const playPad = () => {
      if (!audioCtx || audioCtx.state !== 'running') return;
      const chord = chordSets[step % chordSets.length];
      chord.forEach((f, idx) => playTone(f, f * 1.004, 2.3, 'sine', 0.075, idx * 0.06, 'music'));
      step += 1;
    };
    playPad();
    ambientTimer = setInterval(playPad, 2400);
  },
  stopAmbient() {
    if (ambientTimer) {
      clearInterval(ambientTimer);
      ambientTimer = null;
    }
  },
  gameStart(enabled: boolean) {
    if (!enabled) return;
    playTone(392, 523.25, 0.14, 'triangle', 0.15, 0);
    playTone(523.25, 659.25, 0.2, 'triangle', 0.17, 0.1);
  },
  cameraTransition(enabled: boolean) {
    if (!enabled) return;
    playTone(220, 440, 0.28, 'sine', 0.11, 0);
  },
  sliceWhoosh(enabled: boolean) {
    if (!enabled) return;
    playTone(540, 140, 0.14, 'triangle', 0.16);
  },
  decoyPop(enabled: boolean) {
    if (!enabled) return;
    playTone(340, 210, 0.09, 'sine', 0.085);
  },
  correctChime(enabled: boolean, combo = 1) {
    if (!enabled) return;
    const boost = Math.min(combo - 1, 5) * 40;
    playTone(523 + boost, 659 + boost, 0.14, 'sine', 0.18, 0);
    playTone(659 + boost, 880 + boost, 0.22, 'triangle', 0.18, 0.09);
  },
  correctCelebration(enabled: boolean, combo = 1) {
    if (!enabled) return;
    const boost = Math.min(combo - 1, 4) * 30;
    playTone(523.25 + boost, 523.25 + boost, 0.12, 'triangle', 0.16, 0);
    playTone(659.25 + boost, 659.25 + boost, 0.12, 'triangle', 0.17, 0.07);
    playTone(783.99 + boost, 783.99 + boost, 0.14, 'triangle', 0.18, 0.14);
    playTone(1046.5 + boost, 1046.5 + boost, 0.34, 'sine', 0.2, 0.22);
  },
  wrongBuzz(enabled: boolean) {
    if (!enabled) return;
    playTone(210, 130, 0.28, 'sawtooth', 0.11, 0);
  },
  scopeToggle(enabled: boolean, active: boolean) {
    if (!enabled) return;
    if (active) {
      playTone(420, 760, 0.12, 'sine', 0.12, 0);
    } else {
      playTone(680, 360, 0.12, 'sine', 0.1, 0);
    }
  },
  fireShot(enabled: boolean) {
    if (!enabled) return;
    playTone(280, 70, 0.15, 'triangle', 0.2, 0);
    playTone(900, 180, 0.09, 'square', 0.07, 0);
  },
  targetHit(enabled: boolean, bullseye = false) {
    if (!enabled) return;
    playTone(bullseye ? 980 : 720, bullseye ? 1320 : 880, 0.18, 'sine', 0.2, 0.04);
  },
  targetMiss(enabled: boolean) {
    if (!enabled) return;
    playTone(160, 95, 0.12, 'sine', 0.08, 0.03);
  },
  levelComplete(enabled: boolean, passed: boolean) {
    if (!enabled) return;
    if (passed) {
      playTone(523, 523, 0.14, 'triangle', 0.16, 0);
      playTone(659, 659, 0.14, 'triangle', 0.16, 0.12);
      playTone(784, 1046, 0.35, 'triangle', 0.2, 0.24);
    } else {
      playTone(330, 260, 0.22, 'sine', 0.14, 0);
      playTone(260, 196, 0.3, 'sine', 0.14, 0.18);
    }
  },
};
