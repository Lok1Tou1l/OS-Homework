import { SimulationEventType } from '../../shared/ir.ts';

class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private ensureCtx(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, durationMs: number, type: OscillatorType = 'square', gainVal = 0.035, delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.02);
  }

  public playForEvent(eventType: SimulationEventType) {
    if (!this.enabled) return;
    switch (eventType) {
      case 'WAIT_ACQUIRED':
      case 'LOCK_ACQUIRED':
        this.tone(520, 45, 'triangle', 0.035);
        break;
      case 'WAIT_BLOCKED':
      case 'LOCK_BLOCKED':
        this.tone(240, 75, 'square', 0.022);
        break;
      case 'SIGNAL_WOKE':
      case 'SIGNAL_INCREMENT':
      case 'UNLOCK_RELEASED':
        this.tone(660, 50, 'triangle', 0.03);
        break;
      case 'EAT_START':
      case 'READ_START':
      case 'WRITE_START':
        this.tone(587, 60, 'triangle', 0.035);
        this.tone(880, 90, 'triangle', 0.03, 0.055);
        break;
      case 'DEADLOCK':
      case 'VIOLATION':
        this.tone(185, 180, 'sawtooth', 0.04);
        this.tone(130, 260, 'sawtooth', 0.035, 0.14);
        break;
      case 'COMPLETE':
        this.tone(523, 90, 'triangle', 0.035);
        this.tone(659, 90, 'triangle', 0.035, 0.08);
        this.tone(784, 150, 'triangle', 0.04, 0.16);
        break;
      default:
        break;
    }
  }
}

export const soundEngine = new SoundEngine();
