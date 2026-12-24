import { SynthEngine } from '../audio/SynthEngine';

export class CalibrationController {
  private synth: SynthEngine;
  private dialog: HTMLDialogElement;
  private ringEl: HTMLElement;
  private tapBtn: HTMLButtonElement;
  private toggleBtn: HTMLButtonElement;
  private applyBtn: HTMLButtonElement;
  private countEl: HTMLElement;
  private measuredEl: HTMLElement;
  private currentEl: HTMLElement;
  private onApplyOffset: (offsetMs: number) => void;

  private running = false;
  private intervalId: number | null = null;
  private lastBeatPerfMs = 0;
  private beatCount = 0;
  private samples: number[] = [];
  private measuredOffset = 0;

  private readonly beatPeriodMs = 500; // 120 BPM

  constructor(synth: SynthEngine, onApplyOffset: (offsetMs: number) => void) {
    this.synth = synth;
    this.onApplyOffset = onApplyOffset;

    this.dialog = document.getElementById('calibration-dialog') as HTMLDialogElement;
    this.ringEl = document.getElementById('calib-ring')!;
    this.tapBtn = document.getElementById('btn-calib-tap') as HTMLButtonElement;
    this.toggleBtn = document.getElementById('btn-calib-toggle') as HTMLButtonElement;
    this.applyBtn = document.getElementById('btn-calib-apply') as HTMLButtonElement;
    this.countEl = document.getElementById('calib-count')!;
    this.measuredEl = document.getElementById('calib-measured')!;
    this.currentEl = document.getElementById('calib-current')!;

    this.bindEvents();
  }

  public setCurrentOffset(offsetMs: number): void {
    this.currentEl.textContent = `${offsetMs > 0 ? '+' : ''}${offsetMs} ms`;
  }

  private bindEvents(): void {
    this.toggleBtn.addEventListener('click', () => {
      if (this.running) this.stop();
      else void this.start();
    });

    this.tapBtn.addEventListener('click', () => this.recordTap());

    window.addEventListener('keydown', (e) => {
      if (!this.dialog.open || !this.running) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.recordTap();
      }
    });

    this.applyBtn.addEventListener('click', () => {
      this.onApplyOffset(this.measuredOffset);
      this.stop();
      this.dialog.close('applied');
    });

    this.dialog.addEventListener('close', () => {
      this.stop();
    });
  }

  private async start(): Promise<void> {
    await this.synth.ensureContext();
    this.samples = [];
    this.beatCount = 0;
    this.measuredOffset = 0;
    this.running = true;
    this.applyBtn.disabled = true;
    this.toggleBtn.textContent = 'Stop Metronome';
    this.updateReadout();

    const pulseBeat = () => {
      if (!this.running) return;
      this.lastBeatPerfMs = performance.now();
      const isAccent = this.beatCount % 4 === 0;
      this.beatCount++;
      void this.synth.playCalibrationClick(isAccent);

      this.ringEl.classList.add('pulse');
      window.setTimeout(() => this.ringEl.classList.remove('pulse'), 130);
    };

    pulseBeat();
    this.intervalId = window.setInterval(pulseBeat, this.beatPeriodMs);
  }

  public stop(): void {
    this.running = false;
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.toggleBtn.textContent = 'Start Metronome';
    this.ringEl.classList.remove('pulse');
  }

  private recordTap(): void {
    if (!this.running || this.lastBeatPerfMs === 0) return;
    const now = performance.now();
    let delta = now - this.lastBeatPerfMs;
    // Wrap into [-250, +250] ms around nearest beat
    if (delta > this.beatPeriodMs / 2) {
      delta -= this.beatPeriodMs;
    }
    // Clamp realistic calibration range
    delta = Math.max(-150, Math.min(150, delta));

    this.samples.push(delta);
    if (this.samples.length > 8) {
      this.samples.shift();
    }

    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    // Round to nearest 5ms
    this.measuredOffset = Math.round(avg / 5) * 5;
    this.applyBtn.disabled = this.samples.length < 4;
    this.updateReadout();
  }

  private updateReadout(): void {
    this.countEl.textContent = `${this.samples.length} / 8`;
    this.measuredEl.textContent = `${this.measuredOffset > 0 ? '+' : ''}${this.measuredOffset} ms`;
  }
}
