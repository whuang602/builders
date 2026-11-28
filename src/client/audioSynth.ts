class AudioSynth {
  private ctx: AudioContext | null = null;
  private muted = false;

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.ctx = new Ctor();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  playTone(
    freq: number,
    duration = 0.08,
    type: OscillatorType = 'triangle',
    gainPeak = 0.06,
    slideTo?: number
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playPlaceGhost(): void {
    this.playTone(520, 0.055, 'sine', 0.045, 680);
  }

  playWeldComplete(): void {
    this.playTone(340, 0.09, 'triangle', 0.05, 510);
  }

  playDemolish(): void {
    this.playTone(260, 0.08, 'sawtooth', 0.04, 150);
  }

  playZipline(): void {
    this.playTone(420, 0.18, 'sine', 0.06, 940);
  }

  playJump(): void {
    this.playTone(230, 0.11, 'triangle', 0.055, 480);
  }

  playLaser(): void {
    this.playTone(760, 0.07, 'sawtooth', 0.035, 310);
  }

  playMilestone(): void {
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((n, idx) => {
      setTimeout(() => this.playTone(n, 0.22, 'triangle', 0.07), idx * 75);
    });
  }

  playWaveAlert(): void {
    this.playTone(220, 0.28, 'sawtooth', 0.07, 290);
    setTimeout(() => this.playTone(220, 0.28, 'sawtooth', 0.07, 290), 320);
  }
}

export const sfx = new AudioSynth();
