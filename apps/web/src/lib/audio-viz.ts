import { AudioLevels, BANDS } from '@/game/fx';

/** Fontes de nível de som: "sim" (ritmo simulado, não lê a música), "mic" (microfone) ou "file" (som do vídeo enviado). */
export type VizMode = 'off' | 'sim' | 'mic' | 'file';

export class AudioViz {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private data: Uint8Array<ArrayBuffer> | null = null;
  readonly levels = new AudioLevels();
  private t = 0;

  constructor(public mode: VizMode) {}

  private ensureCtx(): AudioContext | null {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    return this.ctx;
  }

  private makeAnalyser(): AnalyserNode | null {
    const ctx = this.ensureCtx();
    if (!ctx) return null;
    const an = ctx.createAnalyser();
    an.fftSize = 128;
    an.smoothingTimeConstant = 0.6;
    this.analyser = an;
    this.data = new Uint8Array(new ArrayBuffer(an.frequencyBinCount));
    return an;
  }

  resume(): void {
    this.ctx?.resume().catch(() => undefined);
  }

  async startMic(): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const an = this.makeAnalyser();
      if (!an) return false;
      this.ctx!.createMediaStreamSource(stream).connect(an);
      this.resume();
      return true;
    } catch {
      return false;
    }
  }

  /** Liga o analisador ao som de um <video> (o som continua saindo normalmente). */
  attachElement(el: HTMLMediaElement, force = false): void {
    if (force && this.mode !== 'off' && this.mode !== 'mic') this.mode = 'file';
    if (this.mode !== 'file') return;
    try {
      const an = this.makeAnalyser();
      if (!an) return;
      const src = this.ctx!.createMediaElementSource(el);
      src.connect(an);
      an.connect(this.ctx!.destination);
      this.resume();
    } catch {
      /* já ligado */
    }
  }

  /** Atualiza os níveis; chame uma vez por quadro. */
  update(dtMs: number): AudioLevels {
    const L = this.levels;
    this.t += dtMs / 1000;
    const target = new Float32Array(BANDS);
    if (this.mode === 'sim') {
      // ritmo simulado de ~118 bpm: pancada de grave a cada tempo + ondulação nos agudos
      const beat = (this.t * 118) / 60;
      const kick = Math.pow(1 - (beat % 1), 3);
      const bar = Math.pow(1 - ((beat / 2) % 1), 2) * 0.25;
      for (let i = 0; i < BANDS; i++) {
        const low = i < 6 ? kick * (1 - i / 8) : 0;
        const wob = 0.28 + 0.22 * Math.sin(this.t * (1.7 + i * 0.37) + i) + 0.12 * Math.sin(this.t * 6.1 + i * 1.9);
        target[i] = Math.min(1, low * 0.95 + Math.max(0, wob) * (0.35 + bar) * (1 - i / 60));
      }
    } else if ((this.mode === 'mic' || this.mode === 'file') && this.analyser && this.data) {
      this.analyser.getByteFrequencyData(this.data);
      const n = this.data.length;
      for (let i = 0; i < BANDS; i++) {
        const lo = 1 + Math.floor((i / BANDS) ** 1.5 * (n - 2));
        const hi = Math.max(lo + 1, 1 + Math.floor(((i + 1) / BANDS) ** 1.5 * (n - 2)));
        let sum = 0;
        for (let k = lo; k < hi; k++) sum += this.data[k]!;
        target[i] = Math.min(1, Math.pow(sum / (hi - lo) / 255, 1.1) * 1.35);
      }
    }
    // sobe rápido, desce devagar
    let sum = 0;
    for (let i = 0; i < BANDS; i++) {
      const v = target[i]!;
      L.bands[i] = v > L.bands[i]! ? L.bands[i]! + (v - L.bands[i]!) * 0.6 : L.bands[i]! * 0.9;
      sum += L.bands[i]!;
    }
    L.level = sum / BANDS;
    let b = 0;
    for (let i = 0; i < 4; i++) b += L.bands[i]!;
    L.bass = Math.min(1, b / 4);
    return L;
  }
}
