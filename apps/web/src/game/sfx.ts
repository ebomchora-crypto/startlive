export type SfxName = 'eat' | 'golden' | 'gameover' | 'gift' | 'bigGift' | 'follow' | 'protected' | 'restart';

type Note = { f: number; t: number; d: number; type?: OscillatorType; v?: number };

const SOUNDS: Record<SfxName, Note[]> = {
  eat: [{ f: 520, t: 0, d: 0.07 }, { f: 780, t: 0.06, d: 0.09 }],
  golden: [{ f: 660, t: 0, d: 0.09 }, { f: 880, t: 0.08, d: 0.09 }, { f: 1320, t: 0.16, d: 0.18 }],
  gameover: [
    { f: 330, t: 0, d: 0.2, type: 'sawtooth', v: 0.12 },
    { f: 262, t: 0.18, d: 0.2, type: 'sawtooth', v: 0.12 },
    { f: 196, t: 0.36, d: 0.45, type: 'sawtooth', v: 0.12 },
  ],
  gift: [{ f: 784, t: 0, d: 0.1 }, { f: 988, t: 0.09, d: 0.1 }, { f: 1175, t: 0.18, d: 0.2 }],
  bigGift: [
    { f: 523, t: 0, d: 0.12 },
    { f: 659, t: 0.1, d: 0.12 },
    { f: 784, t: 0.2, d: 0.12 },
    { f: 1047, t: 0.3, d: 0.35 },
  ],
  follow: [{ f: 600, t: 0, d: 0.1, type: 'triangle' }, { f: 900, t: 0.1, d: 0.18, type: 'triangle' }],
  protected: [{ f: 220, t: 0, d: 0.12, type: 'square', v: 0.07 }, { f: 440, t: 0.08, d: 0.2, type: 'triangle' }],
  restart: [{ f: 440, t: 0, d: 0.1 }, { f: 660, t: 0.1, d: 0.14 }],
};

/** Sons sintetizados com WebAudio (sem arquivos de áudio, custo zero). */
export class Sfx {
  private ctx: AudioContext | null = null;
  enabled = true;

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Navegadores comuns exigem um gesto do usuário; o OBS não. Chame num clique para liberar. */
  unlock(): void {
    this.ensure()?.resume().catch(() => undefined);
  }

  private ensure(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    return this.ctx;
  }

  play(name: SfxName): void {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx || ctx.state !== 'running') {
      ctx?.resume().catch(() => undefined);
      if (!ctx || ctx.state !== 'running') return;
    }
    const base = ctx.currentTime;
    for (const n of SOUNDS[name]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type ?? 'sine';
      osc.frequency.value = n.f;
      const start = base + n.t;
      const vol = n.v ?? 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(vol, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + n.d);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + n.d + 0.03);
    }
  }
}
