import { MusicalEvent, SongDefinition, STEMS, StemId } from '../types';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface StemBus {
  id: StemId;
  gain: GainNode;
  filter: BiquadFilterNode;
  targetActive: boolean;
  lastEnergy: number;
}

export interface AudioBands {
  bass: number;
  mid: number;
  high: number;
  overall: number;
}

export class SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private stemBuses: StemBus[] = [];
  private fftData = new Uint8Array(128);

  private currentSong: SongDefinition | null = null;
  private scheduledCursors: number[] = [0, 0, 0, 0, 0, 0];
  private isPlaying = false;
  private isPaused = false;
  private songClockSec = 0;
  private lastAudioCtxTime = 0;
  private speedFactor = 1.0;

  private masterVolume = 0.8;
  private sfxVolume = 0.75;
  private schedulerTimer: number | null = null;
  private activeBufferSources: AudioBufferSourceNode[] = [];
  private activeExtraNodes: AudioNode[] = [];

  public async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 14;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.78;
      this.fftData = new Uint8Array(this.analyser.frequencyBinCount);

      // Stereo-ish tempo delay send for synths, leads, arps, vox
      this.delayNode = this.ctx.createDelay(1.0);
      this.delayNode.delayTime.value = 0.36;
      this.delayFeedback = this.ctx.createGain();
      this.delayFeedback.gain.value = 0.28;
      this.delayWet = this.ctx.createGain();
      this.delayWet.gain.value = 0.22;

      this.delayNode.connect(this.delayFeedback);
      this.delayFeedback.connect(this.delayNode);
      this.delayNode.connect(this.delayWet);
      this.delayWet.connect(this.compressor);

      this.compressor.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      // Build 6 independent stem channels
      this.stemBuses = STEMS.map((s) => {
        const filter = this.ctx!.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 18000;
        filter.Q.value = 0.8;

        const gain = this.ctx!.createGain();
        gain.gain.value = 0.3;

        filter.connect(gain);
        gain.connect(this.compressor!);

        // Send melodic stems to subtle delay bus
        if (s.id === 'lead' || s.id === 'arp' || s.id === 'vox') {
          gain.connect(this.delayNode!);
        }

        return {
          id: s.id,
          gain,
          filter,
          targetActive: false,
          lastEnergy: 0,
        };
      });

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public setVolumes(master: number, sfx: number): void {
    this.masterVolume = master;
    this.sfxVolume = sfx;
    if (this.ctx && this.masterGain && this.sfxGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(master, now, 0.02);
      this.sfxGain.gain.setTargetAtTime(sfx, now, 0.02);
    }
  }

  public setSpeedFactor(factor: number): void {
    this.advanceSongClock();
    this.speedFactor = Math.max(0.5, Math.min(1.5, factor));
    if (this.ctx && this.activeBufferSources.length > 0) {
      const now = this.ctx.currentTime;
      for (const src of this.activeBufferSources) {
        src.playbackRate.setTargetAtTime(this.speedFactor, now, 0.04);
      }
    }
  }

  private stopImportedSources(): void {
    for (const src of this.activeBufferSources) {
      try {
        src.stop();
      } catch {
        // Ignore already-stopped nodes
      }
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeBufferSources = [];
    for (const node of this.activeExtraNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeExtraNodes = [];
  }

  private spawnImportedSources(song: SongDefinition, fromSongClockSec: number): void {
    if (!this.ctx || !song.importedAudio || !this.compressor) return;
    this.stopImportedSources();

    const ctx = this.ctx;
    const imported = song.importedAudio;
    const now = ctx.currentTime;
    const startWhen = fromSongClockSec < 0 ? now + Math.abs(fromSongClockSec) / this.speedFactor : now + 0.01;
    const offsetSec = fromSongClockSec < 0 ? 0 : fromSongClockSec;

    if (imported.mode === 'stems') {
      for (let t = 0; t < STEMS.length; t++) {
        const stemId = STEMS[t].id;
        const buf = imported.buffers[stemId];
        if (!buf || offsetSec >= buf.duration) continue;

        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.setValueAtTime(this.speedFactor, now);
        src.connect(this.stemBuses[t].filter);
        src.start(startWhen, offsetSec);
        this.activeBufferSources.push(src);
      }
    } else if (imported.masterBuffer && offsetSec < imported.masterBuffer.duration) {
      // Single-stereo split: subtle foundation bed + 6 frequency-band stem buses
      const bedSrc = ctx.createBufferSource();
      bedSrc.buffer = imported.masterBuffer;
      bedSrc.playbackRate.setValueAtTime(this.speedFactor, now);
      const bedGain = ctx.createGain();
      bedGain.gain.value = 0.28;
      bedSrc.connect(bedGain);
      bedGain.connect(this.compressor);
      bedSrc.start(startWhen, offsetSec);
      this.activeBufferSources.push(bedSrc);
      this.activeExtraNodes.push(bedGain);

      const bandConfigs: Array<{ type: BiquadFilterType; freq: number; q: number; gainBoost: number }> = [
        { type: 'lowpass', freq: 210, q: 0.9, gainBoost: 0.95 }, // drums/sub
        { type: 'bandpass', freq: 220, q: 1.2, gainBoost: 1.1 }, // bass
        { type: 'bandpass', freq: 640, q: 1.0, gainBoost: 1.05 }, // synth
        { type: 'bandpass', freq: 1800, q: 1.2, gainBoost: 1.1 }, // lead
        { type: 'highpass', freq: 3400, q: 0.8, gainBoost: 0.95 }, // arp/air
        { type: 'bandpass', freq: 1250, q: 1.4, gainBoost: 1.1 }, // vox
      ];

      for (let t = 0; t < 6; t++) {
        const cfg = bandConfigs[t];
        const src = ctx.createBufferSource();
        src.buffer = imported.masterBuffer;
        src.playbackRate.setValueAtTime(this.speedFactor, now);

        const eq = ctx.createBiquadFilter();
        eq.type = cfg.type;
        eq.frequency.value = cfg.freq;
        eq.Q.value = cfg.q;

        const boost = ctx.createGain();
        boost.gain.value = cfg.gainBoost;

        src.connect(eq);
        eq.connect(boost);
        boost.connect(this.stemBuses[t].filter);
        src.start(startWhen, offsetSec);

        this.activeBufferSources.push(src);
        this.activeExtraNodes.push(eq, boost);
      }
    }
  }

  public async startSong(song: SongDefinition, leadInSec = 1.6): Promise<void> {
    const ctx = await this.ensureContext();
    this.stop();

    this.currentSong = song;
    this.scheduledCursors = [0, 0, 0, 0, 0, 0];
    this.speedFactor = 1.0;
    this.songClockSec = -leadInSec;
    this.lastAudioCtxTime = ctx.currentTime;
    this.isPlaying = true;
    this.isPaused = false;

    // Sync delay time to dotted 8th note of song BPM
    if (this.delayNode) {
      const dottedEighth = (60 / song.bpm) * 0.75;
      this.delayNode.delayTime.setValueAtTime(Math.min(0.85, dottedEighth), ctx.currentTime);
    }

    // Initialize stems: track 0 active-ish, others ghosted
    for (let i = 0; i < 6; i++) {
      this.setStemState(i, i === 0, true);
    }

    if (song.importedAudio) {
      this.spawnImportedSources(song, this.songClockSec);
    } else {
      this.scheduleAhead();
      this.schedulerTimer = window.setInterval(() => this.scheduleAhead(), 25);
    }
  }

  public pause(): void {
    if (!this.isPlaying || this.isPaused) return;
    this.advanceSongClock();
    this.isPaused = true;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.stopImportedSources();
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.02);
    }
  }

  public async resume(): Promise<void> {
    if (!this.isPlaying || !this.isPaused) return;
    const ctx = await this.ensureContext();
    this.lastAudioCtxTime = ctx.currentTime;
    this.isPaused = false;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, ctx.currentTime, 0.03);
    }
    if (this.currentSong?.importedAudio) {
      this.spawnImportedSources(this.currentSong, this.songClockSec);
    } else {
      this.scheduleAhead();
      this.schedulerTimer = window.setInterval(() => this.scheduleAhead(), 25);
    }
  }

  public stop(): void {
    this.isPlaying = false;
    this.isPaused = false;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.stopImportedSources();
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  private advanceSongClock(): void {
    if (!this.ctx || !this.isPlaying || this.isPaused) return;
    const now = this.ctx.currentTime;
    const dt = Math.max(0, now - this.lastAudioCtxTime);
    this.songClockSec += dt * this.speedFactor;
    this.lastAudioCtxTime = now;
  }

  /**
   * Returns current song playback position in seconds, adjusted by user calibration offset.
   */
  public getSongTimeSec(): number {
    this.advanceSongClock();
    return this.songClockSec;
  }

  /**
   * Controls whether a stem plays at full studio volume & open filter (captured or actively targeted)
   * or drops to the classic Amplitude ghosted background mix.
   */
  public setStemState(trackIndex: number, isFullMix: boolean, immediate = false): void {
    const bus = this.stemBuses[trackIndex];
    if (!bus || !this.ctx) return;
    if (!immediate && bus.targetActive === isFullMix) return;
    bus.targetActive = isFullMix;

    const now = this.ctx.currentTime;
    const targetGain = isFullMix ? 0.92 : 0.2;
    const targetFreq = isFullMix ? 18000 : 620;
    const tau = immediate ? 0.005 : 0.075;

    bus.gain.gain.setTargetAtTime(targetGain, now, tau);
    bus.filter.frequency.setTargetAtTime(targetFreq, now, tau);
  }

  public getStemEnergy(trackIndex: number): number {
    const bus = this.stemBuses[trackIndex];
    if (!bus) return 0;
    bus.lastEnergy *= 0.88;
    return bus.lastEnergy;
  }

  public getAudioBands(): AudioBands {
    if (!this.analyser || !this.isPlaying || this.isPaused) {
      return { bass: 0, mid: 0, high: 0, overall: 0 };
    }
    this.analyser.getByteFrequencyData(this.fftData);
    let bass = 0;
    let mid = 0;
    let high = 0;
    const len = this.fftData.length;
    for (let i = 0; i < len; i++) {
      const v = this.fftData[i] / 255;
      if (i < 10) bass += v;
      else if (i < 44) mid += v;
      else high += v;
    }
    bass /= 10;
    mid /= 34;
    high /= Math.max(1, len - 44);
    return {
      bass,
      mid,
      high,
      overall: bass * 0.45 + mid * 0.35 + high * 0.2,
    };
  }

  private scheduleAhead(): void {
    if (!this.ctx || !this.currentSong || !this.isPlaying || this.isPaused) return;
    this.advanceSongClock();

    const lookaheadSongSec = 0.14 * this.speedFactor;
    const horizonSongSec = this.songClockSec + lookaheadSongSec;
    const secPerStep = 60 / this.currentSong.bpm / 4;
    const nowCtx = this.ctx.currentTime;

    for (let t = 0; t < STEMS.length; t++) {
      const stemId = STEMS[t].id;
      const events = this.currentSong.stemEvents[stemId];
      let cursor = this.scheduledCursors[t];

      while (cursor < events.length) {
        const ev = events[cursor];
        const evSongSec = ev.step * secPerStep;
        if (evSongSec > horizonSongSec) break;

        if (evSongSec >= this.songClockSec - 0.05) {
          const deltaSong = evSongSec - this.songClockSec;
          const scheduleTime = Math.max(nowCtx + 0.005, nowCtx + deltaSong / this.speedFactor);
          const durSec = Math.max(0.06, (ev.durationSteps * secPerStep) / this.speedFactor);
          this.triggerStemEvent(t, ev, scheduleTime, durSec);
          this.stemBuses[t].lastEnergy = Math.min(1, this.stemBuses[t].lastEnergy + ev.velocity * 0.7);
        }
        cursor++;
      }
      this.scheduledCursors[t] = cursor;
    }
  }

  private triggerStemEvent(trackIndex: number, ev: MusicalEvent, time: number, dur: number): void {
    if (!this.ctx) return;
    const bus = this.stemBuses[trackIndex];
    if (!bus) return;

    switch (bus.id) {
      case 'drums':
        this.synthDrum(ev, time, bus.filter);
        break;
      case 'bass':
        this.synthBass(ev, time, dur, bus.filter);
        break;
      case 'synth':
        this.synthChord(ev, time, dur, bus.filter);
        break;
      case 'lead':
        this.synthLead(ev, time, dur, bus.filter);
        break;
      case 'arp':
        this.synthArp(ev, time, dur, bus.filter);
        break;
      case 'vox':
        this.synthVox(ev, time, dur, bus.filter);
        break;
    }
  }

  private synthDrum(ev: MusicalEvent, time: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const vel = ev.velocity;
    const timbre = ev.timbre;

    if (timbre === 'kick' || ev.midi[0] === 36) {
      // Punchy 909/808 Kick
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(148, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.065);
      osc.frequency.exponentialRampToValueAtTime(30, time + 0.22);

      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(vel * 0.95, time + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.25);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(time);
      osc.stop(time + 0.27);
    } else if (timbre === 'snare' || timbre === 'clap' || ev.midi[0] === 38 || ev.midi[0] === 39) {
      // Layered snare / clap: noise burst + pitched body
      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = timbre === 'clap' ? 1450 : 2100;
        bp.Q.value = timbre === 'clap' ? 1.8 : 0.9;

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(vel * 0.58, time);
        nGain.gain.exponentialRampToValueAtTime(0.001, time + (timbre === 'clap' ? 0.16 : 0.19));

        noise.connect(bp);
        bp.connect(nGain);
        nGain.connect(dest);
        noise.start(time);
        noise.stop(time + 0.21);
      }
      if (timbre !== 'clap') {
        const body = ctx.createOscillator();
        const bGain = ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(210, time);
        body.frequency.exponentialRampToValueAtTime(115, time + 0.08);
        bGain.gain.setValueAtTime(vel * 0.45, time);
        bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
        body.connect(bGain);
        bGain.connect(dest);
        body.start(time);
        body.stop(time + 0.13);
      }
    } else if (this.noiseBuffer) {
      // Closed / Open Hi-Hat
      const isOpen = timbre === 'ohh' || ev.midi[0] === 46;
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 7200;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vel * 0.34, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + (isOpen ? 0.16 : 0.05));

      noise.connect(hp);
      hp.connect(gain);
      gain.connect(dest);
      noise.start(time);
      noise.stop(time + (isOpen ? 0.18 : 0.065));
    }
  }

  private synthBass(ev: MusicalEvent, time: number, dur: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const freq = midiToFreq(ev.midi[0]);
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq * 0.5, time);

    filter.type = 'lowpass';
    filter.Q.value = ev.timbre === 'acid' ? 5.2 : 1.5;
    filter.frequency.setValueAtTime(ev.timbre === 'acid' ? 2100 : 750, time);
    filter.frequency.exponentialRampToValueAtTime(220, time + Math.min(dur, 0.22));

    const amp = ev.velocity * 0.44;
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(amp, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur + 0.04);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(time);
    sub.start(time);
    osc.stop(time + dur + 0.06);
    sub.stop(time + dur + 0.06);
  }

  private synthChord(ev: MusicalEvent, time: number, dur: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const isPad = ev.timbre === 'pad';

    filter.type = 'lowpass';
    filter.Q.value = isPad ? 1.0 : 2.6;
    filter.frequency.setValueAtTime(isPad ? 1400 : 3400, time);
    filter.frequency.exponentialRampToValueAtTime(isPad ? 2200 : 880, time + dur);

    const perVoiceAmp = (ev.velocity * 0.28) / Math.max(1, ev.midi.length);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(perVoiceAmp * ev.midi.length, time + (isPad ? 0.08 : 0.012));
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur + (isPad ? 0.16 : 0.05));

    filter.connect(gain);
    gain.connect(dest);

    for (const midi of ev.midi) {
      const f = midiToFreq(midi);
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'triangle';
      oscA.frequency.setValueAtTime(f * 0.996, time);
      oscB.frequency.setValueAtTime(f * 1.004, time);
      oscA.connect(filter);
      oscB.connect(filter);
      oscA.start(time);
      oscB.start(time);
      oscA.stop(time + dur + 0.2);
      oscB.stop(time + dur + 0.2);
    }
  }

  private synthLead(ev: MusicalEvent, time: number, dur: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const freq = midiToFreq(ev.midi[0]);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'square';
    osc2.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.005, time);

    filter.type = 'lowpass';
    filter.Q.value = 2.8;
    filter.frequency.setValueAtTime(4200, time);
    filter.frequency.exponentialRampToValueAtTime(1600, time + dur);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(ev.velocity * 0.24, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur + 0.07);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.09);
    osc2.stop(time + dur + 0.09);
  }

  private synthArp(ev: MusicalEvent, time: number, dur: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    const freq = midiToFreq(ev.midi[0]);
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    overtone.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    overtone.frequency.setValueAtTime(freq * 2, time);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(ev.velocity * 0.22, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, time + Math.max(0.11, dur));

    osc.connect(gain);
    overtone.connect(gain);
    gain.connect(dest);

    osc.start(time);
    overtone.start(time);
    osc.stop(time + Math.max(0.13, dur + 0.03));
    overtone.stop(time + Math.max(0.13, dur + 0.03));
  }

  private synthVox(ev: MusicalEvent, time: number, dur: number, dest: AudioNode): void {
    const ctx = this.ctx!;
    // Dual-formant vowel filter for lush cyber-choir synth chops
    const formant1 = ctx.createBiquadFilter();
    const formant2 = ctx.createBiquadFilter();
    formant1.type = 'bandpass';
    formant2.type = 'bandpass';
    formant1.frequency.setValueAtTime(750, time);
    formant1.Q.value = 3.5;
    formant2.frequency.setValueAtTime(1950, time);
    formant2.Q.value = 4.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(ev.velocity * 0.34, time + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur + 0.14);

    formant1.connect(gain);
    formant2.connect(gain);
    gain.connect(dest);

    for (const midi of ev.midi) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToFreq(midi), time);
      osc.connect(formant1);
      osc.connect(formant2);
      osc.start(time);
      osc.stop(time + dur + 0.16);
    }
  }

  // ==================== TACTILE GAMEPLAY SFX & FREESTYLE ====================

  public playHitSfx(lane: number, quality: 'PERFECT' | 'GREAT' | 'GOOD'): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const base = this.currentSong ? this.currentSong.rootMidi + 24 : 84;
    const offsets = [0, 7, 12];
    const freq = midiToFreq(base + offsets[lane % 3]);

    osc.type = quality === 'PERFECT' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + 0.04);

    const amp = quality === 'PERFECT' ? 0.18 : 0.12;
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playMissSfx(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.12);

    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playTrackSwitchSfx(direction: -1 | 1): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const startF = direction > 0 ? 340 : 480;
    const endF = direction > 0 ? 540 : 280;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(endF, now + 0.055);

    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playPhraseCaptureSfx(chainCount: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const root = (this.currentSong?.rootMidi ?? 60) + 12 + Math.min(chainCount, 6);
    const notes = [root, root + 4, root + 7, root + 12];
    notes.forEach((m, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.035;
      osc.frequency.setValueAtTime(midiToFreq(m), t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  public playPowerUpSfx(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.28);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, now);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  /**
   * Plays an expressive in-key harmonic synth riff when the player jams during Freestyle Solo zones!
   */
  public playFreestyleNote(trackIndex: number, lane: number): void {
    if (!this.ctx || !this.sfxGain || !this.currentSong) return;
    const now = this.ctx.currentTime;
    const scale = this.currentSong.scaleIntervals;
    const degree = (trackIndex + lane * 2) % scale.length;
    const octaveBoost = lane === 2 ? 24 : 12;
    const midi = this.currentSong.rootMidi + scale[degree] + octaveBoost;

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(midiToFreq(midi), now);

    filter.type = 'lowpass';
    filter.Q.value = 4.0;
    filter.frequency.setValueAtTime(4800, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + 0.25);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    if (this.delayNode) gain.connect(this.delayNode);

    osc.start(now);
    osc.stop(now + 0.3);
  }

  public async playCalibrationClick(isAccent: boolean): Promise<void> {
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isAccent ? 1200 : 840, now);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.07);
  }
}
