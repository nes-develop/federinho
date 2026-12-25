/** Минимальные синтезированные звуки на WebAudio (без файлов). */
class SoundFx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private enabled = true;

  constructor() {
    try {
      this.enabled = localStorage.getItem('federinho.sound') !== '0';
    } catch {
      this.enabled = true;
    }
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    try {
      localStorage.setItem('federinho.sound', this.enabled ? '1' : '0');
    } catch {
      // localStorage может быть недоступен
    }
    if (this.enabled) this.ui();
    return this.enabled;
  }

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    try {
      if (!this.ctx) {
        const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
        const AC = window.AudioContext ?? w.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.32;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    vol = 0.25,
    slideTo?: number,
    delay = 0,
  ): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, freq), t);
    if (slideTo !== undefined) {
      o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private noise(dur: number, vol = 0.2, filterFreq = 1000, delay = 0): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t);
  }

  pass(): void {
    this.noise(0.06, 0.16, 900);
    this.tone(320, 0.07, 'triangle', 0.16, 180);
  }

  shot(power: number): void {
    const p = Math.max(0.3, Math.min(1, power));
    this.noise(0.08, 0.25 * p, 1500);
    this.tone(200 + 90 * p, 0.13, 'triangle', 0.3 * p, 85);
  }

  post(): void {
    this.tone(880, 0.35, 'sine', 0.26, 760);
    this.tone(1320, 0.25, 'sine', 0.14, 1180);
  }

  save(): void {
    this.noise(0.12, 0.22, 700);
  }

  tackle(): void {
    this.noise(0.14, 0.16, 500);
  }

  whistle(long = false): void {
    const d = long ? 0.42 : 0.2;
    this.tone(2150, d, 'square', 0.1, 2300);
    this.tone(2600, d, 'sine', 0.09, 2720);
    if (long) {
      this.tone(2150, d, 'square', 0.1, 2300, d + 0.14);
      this.tone(2600, d, 'sine', 0.09, 2720, d + 0.14);
    }
  }

  goal(): void {
    this.noise(1.1, 0.16, 900);
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.22, undefined, i * 0.11));
    this.tone(1318, 0.5, 'sine', 0.16, undefined, 0.44);
  }

  ui(): void {
    this.tone(520, 0.05, 'sine', 0.07);
  }
}

export const sound = new SoundFx();
