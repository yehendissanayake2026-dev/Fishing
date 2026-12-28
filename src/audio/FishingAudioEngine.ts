import type { PhysicsEvent, PhysicsTelemetry } from '../simulation/FishingPhysicsEngine';

/**
 * Lightweight procedural Web Audio API synthesizer driven directly by physics telemetry.
 * - Reel clicker rate tied to crank RPM
 * - Drag clutch scream pitch-shifted by line payout speed
 * - Rod creak warning near breaking strain
 * - Filtered water splash envelopes scaled by lure impact velocity
 */
export class FishingAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dragOsc: OscillatorNode | null = null;
  private dragGain: GainNode | null = null;
  private surfGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;
  private lastClickerTime = 0;
  private lastCreakTime = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, this.ctx.currentTime, 0.04);
    }
  }

  public unlock(): void {
    if (this.unlocked) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.45;
      this.masterGain.connect(this.ctx.destination);

      // Gentle ocean surf bed
      const bufSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < bufSize; i++) {
        prev = (prev + 0.025 * (Math.random() * 2 - 1)) / 1.025;
        data[i] = prev * 2.2;
      }
      const surf = this.ctx.createBufferSource();
      surf.buffer = noiseBuf;
      surf.loop = true;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 320;
      this.surfGain = this.ctx.createGain();
      this.surfGain.gain.value = 0.05;
      surf.connect(lp);
      lp.connect(this.surfGain);
      this.surfGain.connect(this.masterGain);
      surf.start();

      // Continuous drag clutch scream oscillator modulated by dragSlipVelocityMs
      this.dragOsc = this.ctx.createOscillator();
      this.dragOsc.type = 'sawtooth';
      this.dragOsc.frequency.value = 480;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 2.8;
      this.dragGain = this.ctx.createGain();
      this.dragGain.gain.value = 0;
      this.dragOsc.connect(bp);
      bp.connect(this.dragGain);
      this.dragGain.connect(this.masterGain);
      this.dragOsc.start();

      this.unlocked = true;
    } catch {
      // Gracefully ignore restricted audio contexts
    }
  }

  public updateTelemetry(telemetry: PhysicsTelemetry, active: boolean): void {
    if (!this.ctx || !this.masterGain || !this.dragOsc || !this.dragGain || !this.surfGain) return;
    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.dragGain.gain.setTargetAtTime(0, now, 0.08);
      this.surfGain.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    this.surfGain.gain.setTargetAtTime(0.05, now, 0.15);

    // Drag clutch scream pitch-shifted by line payout velocity
    if (telemetry.dragSlipVelocityMs > 0.15) {
      const freq = 420 + telemetry.dragSlipVelocityMs * 165;
      this.dragOsc.frequency.setTargetAtTime(freq, now, 0.03);
      this.dragGain.gain.setTargetAtTime(Math.min(0.14, 0.03 + telemetry.dragSlipVelocityMs * 0.015), now, 0.04);
    } else {
      this.dragGain.gain.setTargetAtTime(0, now, 0.06);
    }

    // Reel clicker rate tied to crank RPM
    if (telemetry.crankRPM > 10) {
      const intervalS = Math.max(0.045, 60 / (telemetry.crankRPM * 6));
      if (now - this.lastClickerTime >= intervalS) {
        this.lastClickerTime = now;
        this.playClick(320 + telemetry.tensionRatio * 340);
      }
    }

    // Rod carbon creak near breaking strain (> 78%)
    if (telemetry.tensionRatio > 0.78 && now - this.lastCreakTime > 0.24) {
      this.lastCreakTime = now;
      this.playCreak();
    }
  }

  public handleEvent(ev: PhysicsEvent): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (ev.type === 'splash' || ev.type === 'jump' || ev.type === 'twitch') {
      this.playSplash(ev.intensity);
    } else if (ev.type === 'nibble') {
      this.playTone(340, 260, 0.09, 0.1, 'sine');
    } else if (ev.type === 'strike') {
      this.playTone(620, 920, 0.14, 0.24, 'triangle');
      this.playSplash(0.85);
    } else if (ev.type === 'hookset') {
      this.playTone(220, 580, 0.16, 0.22, 'triangle');
    } else if (ev.type === 'landed') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        this.playToneDelayed(freq, i * 0.08, 0.26, 0.18, 'triangle');
      });
    } else if (ev.type === 'snapped' || ev.type === 'hook_thrown') {
      this.playTone(380, 92, 0.24, 0.22, 'sawtooth');
    }
  }

  private playClick(freq: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.032, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  private playCreak(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.linearRampToValueAtTime(195, now + 0.09);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 620;
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  private playSplash(intensity: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * 0.28);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420 + intensity * 680, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.25);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24 * Math.min(1, intensity), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.27);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
  }

  private playTone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.02);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  private playToneDelayed(freq: number, delay: number, dur: number, vol: number, type: OscillatorType): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  public dispose(): void {
    try {
      this.dragOsc?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore already closed audio contexts
    }
    this.ctx = null;
  }
}
