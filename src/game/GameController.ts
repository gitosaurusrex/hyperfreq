import { SynthEngine } from '../audio/SynthEngine';
import { SceneRenderer } from '../engine/SceneRenderer';
import { buildSongChart, SONG_CATALOG } from '../songs/catalog';
import {
  ChartNote,
  CONTROL_PRESETS,
  DIFFICULTY_CONFIG,
  Difficulty,
  GamePhase,
  GameSettings,
  GameStats,
  JudgmentType,
  PhraseInfo,
  POWERUP_INFO,
  PowerUpType,
  SongChart,
  SongDefinition,
  STEMS,
  TrackRuntimeState,
} from '../types';
import { computeGrade, saveHighScore } from '../utils/storage';

export interface HudSnapshot {
  phase: GamePhase;
  song: SongDefinition;
  difficulty: Difficulty;
  songTimeSec: number;
  durationSec: number;
  sectionName: string;
  isFreestyle: boolean;
  activeTrack: number;
  trackStates: TrackRuntimeState[];
  upcomingPhrases: Array<{
    trackIndex: number;
    hasNotes: boolean;
    isPowerUp: boolean;
    powerUpType?: PowerUpType;
    noteCount: number;
    captured: boolean;
  }>;
  stats: GameStats;
  storedPowerUp: PowerUpType | null;
  overdriveRemSec: number;
  sedationRemSec: number;
  autocatcherTrack: number | null;
  fps: number;
  frameMs: number;
  drawCalls: number;
}

export interface GameplayCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onJudgment: (judgment: JudgmentType, deltaMs: number | null, label?: string) => void;
  onBanner: (title: string, subtitle: string, colorHex: string) => void;
  onSongComplete: (stats: GameStats, accuracy: number, grade: string, isNewRecord: boolean) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onAnnounce: (message: string) => void;
}

const BASE_SCROLL_UNITS_PER_SEC = 28;

export class GameController {
  private synth: SynthEngine;
  private renderer: SceneRenderer;
  private callbacks: GameplayCallbacks;
  private settings: GameSettings;

  private phase: GamePhase = 'title';
  private selectedSong: SongDefinition = SONG_CATALOG[0];
  private selectedDifficulty: Difficulty = 'flow';
  private chart: SongChart | null = null;

  private activeTrack = 0;
  private trackStates: TrackRuntimeState[] = [];
  private stats: GameStats = this.createEmptyStats();

  // Power-Up state
  private storedPowerUp: PowerUpType | null = null;
  private overdriveRemSec = 0;
  private sedationRemSec = 0;
  private autocatcherTrack: number | null = null;
  private autocatcherPhraseIndex = -1;

  // Input visuals & throttling
  private lanePressFlash: [number, number, number] = [0, 0, 0];
  private lastFreestyleHitSec = -999;
  private lastGamepadButtons = new Set<number>();
  private lastGamepadAxisX = 0;

  // Frame loop management (supports content-visibility & visibilitychange pausing)
  private rafId: number | null = null;
  private lastRafTime = 0;
  private isRenderPaused = false;
  private touchDeckVisible = false;
  private hudThrottleAccum = 0;
  private noteLookupById = new Map<number, ChartNote>();

  // Visible note query optimization cursor & reusable buffer (zero per-frame array alloc)
  private visibleStartIndex = 0;
  private visibleNotesBuffer: ChartNote[] = [];

  constructor(
    synth: SynthEngine,
    renderer: SceneRenderer,
    settings: GameSettings,
    callbacks: GameplayCallbacks
  ) {
    this.synth = synth;
    this.renderer = renderer;
    this.settings = settings;
    this.callbacks = callbacks;
    this.initTrackStates();
    this.bindInputs();
    this.startLoop();
  }

  private createEmptyStats(): GameStats {
    return {
      score: 0,
      multiplier: 1,
      streak: 0,
      maxStreak: 0,
      phraseChain: 0,
      maxPhraseChain: 0,
      phrasesCaptured: 0,
      totalPhrasesAttempted: 0,
      perfects: 0,
      greats: 0,
      goods: 0,
      misses: 0,
      earlyCount: 0,
      lateCount: 0,
      activeStemsCount: 0,
      peakActiveStems: 0,
      freestyleBonus: 0,
      energyHealth: 100,
    };
  }

  private initTrackStates(): void {
    this.trackStates = Array.from({ length: 6 }, (_, i) => ({
      trackIndex: i,
      capturedUntilSec: -10,
      captureDurationSec: 0,
      currentPhraseHits: 0,
      currentPhraseTotal: 0,
      currentPhraseBroken: false,
      lastCaptureFlash: 0,
      energy: 0,
    }));
  }

  public getPhase(): GamePhase {
    return this.phase;
  }

  public getSelectedSong(): SongDefinition {
    return this.selectedSong;
  }

  public getSelectedDifficulty(): Difficulty {
    return this.selectedDifficulty;
  }

  public selectSong(songId: string): void {
    const found = SONG_CATALOG.find((s) => s.id === songId);
    if (found) this.selectedSong = found;
  }

  public selectDifficulty(diff: Difficulty): void {
    this.selectedDifficulty = diff;
  }

  public updateSettings(next: GameSettings): void {
    const paletteChanged = next.colorblindMode !== this.settings.colorblindMode;
    this.settings = next;
    this.synth.setVolumes(next.masterVolume, next.sfxVolume);
    if (paletteChanged) {
      this.renderer.applyPalette(next.colorblindMode);
      if (this.chart) {
        this.renderer.loadChart(this.chart, next.colorblindMode);
      }
    }
  }

  public setTouchDeckVisible(visible: boolean): void {
    this.touchDeckVisible = visible;
  }

  private triggerHaptic(pattern: number | number[]): void {
    if (!this.settings.haptics || !this.touchDeckVisible) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore blocked vibrate calls
      }
    }
  }

  public setRenderPaused(paused: boolean): void {
    this.isRenderPaused = paused;
    if (paused && this.phase === 'playing') {
      this.pauseGame();
    }
  }

  public async startGame(songId?: string, difficulty?: Difficulty): Promise<void> {
    if (songId) this.selectSong(songId);
    if (difficulty) this.selectDifficulty(difficulty);

    this.chart = buildSongChart(this.selectedSong, this.selectedDifficulty);
    this.noteLookupById.clear();
    for (const n of this.chart.notes) {
      this.noteLookupById.set(n.id, n);
    }

    this.visibleStartIndex = 0;
    this.activeTrack = 0;
    this.stats = this.createEmptyStats();
    this.initTrackStates();
    this.storedPowerUp = null;
    this.overdriveRemSec = 0;
    this.sedationRemSec = 0;
    this.autocatcherTrack = null;
    this.autocatcherPhraseIndex = -1;
    this.lastFreestyleHitSec = -999;

    this.renderer.applyPalette(this.settings.colorblindMode);
    this.renderer.loadChart(this.chart, this.settings.colorblindMode);

    this.synth.setVolumes(this.settings.masterVolume, this.settings.sfxVolume);
    await this.synth.startSong(this.selectedSong, 1.8);

    this.setPhase('playing');
    this.callbacks.onBanner(
      this.selectedSong.title,
      `${DIFFICULTY_CONFIG[this.selectedDifficulty].label} · ${this.selectedSong.bpm} BPM`,
      this.selectedSong.accentHex
    );
    this.callbacks.onAnnounce(
      `Started ${this.selectedSong.title} on ${DIFFICULTY_CONFIG[this.selectedDifficulty].label} difficulty.`
    );
  }

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.synth.pause();
    this.setPhase('paused');
    this.callbacks.onAnnounce('Game paused.');
  }

  public async resumeGame(): Promise<void> {
    if (this.phase !== 'paused') return;
    await this.synth.resume();
    this.setPhase('playing');
    this.callbacks.onAnnounce('Game resumed.');
  }

  public returnToTitle(): void {
    this.synth.stop();
    this.chart = null;
    this.renderer.clearDynamicVisuals();
    this.setPhase('title');
  }

  private setPhase(phase: GamePhase): void {
    this.phase = phase;
    this.callbacks.onPhaseChange(phase);
  }

  // ==================== INPUT HANDLING ====================

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;

      // Ignore keystrokes when typing or inside an open modal dialog
      if (document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if (this.phase === 'playing') {
        if (e.code === 'Escape' || e.code === 'KeyP') {
          e.preventDefault();
          this.pauseGame();
          return;
        }

        const preset = CONTROL_PRESETS[this.settings.controlScheme];

        // Lane hits
        for (let lane = 0; lane < 3; lane++) {
          if (preset.lanes[lane].includes(e.code)) {
            e.preventDefault();
            this.handleLaneInput(lane as 0 | 1 | 2);
            return;
          }
        }

        // Track switches
        if (preset.trackLeft.includes(e.code)) {
          e.preventDefault();
          this.switchTrack(-1);
          return;
        }
        if (preset.trackRight.includes(e.code)) {
          e.preventDefault();
          this.switchTrack(1);
          return;
        }

        // Direct track jumps 1..6 (when not used as lane keys)
        if (this.settings.controlScheme !== 'arcade') {
          const digitMatch = /^Digit([1-6])$/.exec(e.code);
          if (digitMatch) {
            e.preventDefault();
            const targetIdx = Number(digitMatch[1]) - 1;
            this.jumpToTrack(targetIdx);
            return;
          }
        }

        // Power-up activation
        if (preset.powerUp.includes(e.code)) {
          e.preventDefault();
          this.activatePowerUp();
          return;
        }
      }
    });
  }

  public switchTrack(delta: -1 | 1): void {
    if (this.phase !== 'playing') return;
    const next = (this.activeTrack + delta + 6) % 6;
    this.activeTrack = next;
    this.synth.playTrackSwitchSfx(delta);
    this.updateStemMixLevels(this.getAdjustedSongTime());
  }

  public jumpToTrack(trackIndex: number): void {
    if (this.phase !== 'playing') return;
    if (trackIndex < 0 || trackIndex > 5 || trackIndex === this.activeTrack) return;
    const dir: -1 | 1 = trackIndex > this.activeTrack ? 1 : -1;
    this.activeTrack = trackIndex;
    this.synth.playTrackSwitchSfx(dir);
    this.updateStemMixLevels(this.getAdjustedSongTime());
  }

  public handleLaneInput(lane: 0 | 1 | 2): void {
    if (this.phase !== 'playing' || !this.chart) return;
    this.lanePressFlash[lane] = 1.0;

    const songTime = this.getAdjustedSongTime();
    const secPerBeat = 60 / this.chart.song.bpm;
    const currentBar = Math.floor(songTime / (secPerBeat * 4));
    const isFreestyle = this.chart.song.freestyleBars.includes(currentBar);

    const stemColor = this.settings.colorblindMode
      ? STEMS[this.activeTrack].cbColorInt
      : STEMS[this.activeTrack].colorInt;

    // Freestyle Synth Solo Zone!
    if (isFreestyle) {
      this.synth.playFreestyleNote(this.activeTrack, lane);
      this.renderer.triggerHitEffect(this.activeTrack, lane, stemColor, true, this.settings.reducedMotion);
      if (songTime - this.lastFreestyleHitSec >= 0.14) {
        this.lastFreestyleHitSec = songTime;
        const pts = Math.round(150 * this.getEffectiveMultiplier());
        this.stats.score += pts;
        this.stats.freestyleBonus += pts;
        this.callbacks.onJudgment('PERFECT', null, `FREESTYLE +${pts}`);
      }
      return;
    }

    const diffCfg = DIFFICULTY_CONFIG[this.selectedDifficulty];
    const windowBoost = this.overdriveRemSec > 0 ? 1.25 : 1.0;
    const perfectWin = (diffCfg.perfectMs * windowBoost) / 1000;
    const greatWin = (diffCfg.greatMs * windowBoost) / 1000;
    const goodWin = (diffCfg.goodMs * windowBoost) / 1000;

    // Find closest unhit note on activeTrack & lane within goodWin
    let bestNote: ChartNote | null = null;
    let bestAbsDiff = Infinity;
    let bestSignedDiff = 0;

    for (let i = this.visibleStartIndex; i < this.chart.notes.length; i++) {
      const n = this.chart.notes[i];
      if (n.timeSec > songTime + goodWin + 0.08) break;
      if (n.hit || n.missed) continue;
      if (n.trackIndex !== this.activeTrack || n.lane !== lane) continue;

      const signed = songTime - n.timeSec;
      const abs = Math.abs(signed);
      if (abs <= goodWin && abs < bestAbsDiff) {
        bestAbsDiff = abs;
        bestSignedDiff = signed;
        bestNote = n;
      }
    }

    if (bestNote) {
      this.registerNoteHit(bestNote, bestAbsDiff, bestSignedDiff, perfectWin, greatWin);
    } else {
      // Stray tap on an uncaptured active track
      const ts = this.trackStates[this.activeTrack];
      const isCaptured = ts.capturedUntilSec > songTime;
      if (!isCaptured) {
        this.synth.playMissSfx();
        // On Hyper/Overdrive, stray taps break the current phrase; on Chill/Flow give softer feedback
        if (this.selectedDifficulty === 'hyper' || this.selectedDifficulty === 'overdrive') {
          this.breakCurrentPhrase(this.activeTrack, songTime);
        }
        this.callbacks.onJudgment('MISS', null, 'EARLY / OFF');
      }
    }
  }

  private registerNoteHit(
    note: ChartNote,
    absDiffSec: number,
    signedDiffSec: number,
    perfectWin: number,
    greatWin: number
  ): void {
    note.hit = true;
    note.holdCompleted = true;

    let judgment: JudgmentType;
    let basePts: number;
    if (absDiffSec <= perfectWin) {
      judgment = 'PERFECT';
      basePts = 300;
      this.stats.perfects++;
    } else if (absDiffSec <= greatWin) {
      judgment = 'GREAT';
      basePts = 200;
      this.stats.greats++;
    } else {
      judgment = 'GOOD';
      basePts = 100;
      this.stats.goods++;
    }
    note.judgment = judgment;

    const deltaMs = Math.round(signedDiffSec * 1000);
    if (deltaMs < -12) this.stats.earlyCount++;
    else if (deltaMs > 12) this.stats.lateCount++;

    this.stats.streak++;
    if (this.stats.streak > this.stats.maxStreak) {
      this.stats.maxStreak = this.stats.streak;
    }
    this.stats.energyHealth = Math.min(100, this.stats.energyHealth + 1.2);

    const diffMult = DIFFICULTY_CONFIG[this.selectedDifficulty].scoreMult;
    const pts = Math.round(basePts * this.getEffectiveMultiplier() * diffMult);
    this.stats.score += pts;

    const stemColor = this.settings.colorblindMode
      ? STEMS[note.trackIndex].cbColorInt
      : STEMS[note.trackIndex].colorInt;

    this.synth.playHitSfx(note.lane, judgment);
    this.triggerHaptic(judgment === 'PERFECT' ? 12 : 8);
    this.renderer.triggerHitEffect(
      note.trackIndex,
      note.lane,
      stemColor,
      judgment === 'PERFECT',
      this.settings.reducedMotion
    );
    this.callbacks.onJudgment(judgment, deltaMs);

    // Check phrase completion!
    this.evaluatePhraseCapture(note.trackIndex, note.phraseIndex, this.getAdjustedSongTime());
  }

  private evaluatePhraseCapture(trackIndex: number, phraseIndex: number, songTime: number): void {
    if (!this.chart) return;
    const phrase = this.chart.phrases[trackIndex]?.[phraseIndex];
    if (!phrase || phrase.captured || phrase.failed || phrase.noteIds.length === 0) return;

    const allHit = phrase.noteIds.every((id) => this.noteLookupById.get(id)?.hit);
    if (allHit) {
      this.completePhraseCapture(phrase, songTime);
    }
  }

  private completePhraseCapture(phrase: PhraseInfo, songTime: number): void {
    if (!this.chart || phrase.captured) return;
    phrase.captured = true;

    const diffCfg = DIFFICULTY_CONFIG[this.selectedDifficulty];
    const secPerBar = (60 / this.chart.song.bpm) * 4;
    const captureDur = diffCfg.captureBars * secPerBar;

    const ts = this.trackStates[phrase.trackIndex];
    const baseUntil = Math.max(songTime, phrase.endSec);
    ts.capturedUntilSec = Math.max(ts.capturedUntilSec, baseUntil) + captureDur;
    ts.captureDurationSec = captureDur;
    ts.lastCaptureFlash = 1.0;

    this.stats.phrasesCaptured++;
    this.stats.totalPhrasesAttempted++;
    this.stats.phraseChain++;
    if (this.stats.phraseChain > this.stats.maxPhraseChain) {
      this.stats.maxPhraseChain = this.stats.phraseChain;
    }

    // Classic Amplitude multiplier ladder: 1x -> 2x -> 4x -> 6x -> 8x
    const ladder = [1, 2, 4, 6, 8];
    this.stats.multiplier = ladder[Math.min(this.stats.phraseChain, ladder.length - 1)];

    const bonus = Math.round(1200 * this.getEffectiveMultiplier() * diffCfg.scoreMult);
    this.stats.score += bonus;
    this.stats.energyHealth = Math.min(100, this.stats.energyHealth + 8);

    // Grant Power-Up if this was an Energy Phrase!
    let subtitle = `CHAIN ${this.stats.phraseChain} · +${bonus.toLocaleString()}`;
    if (phrase.isPowerUp && phrase.powerUpType) {
      this.storedPowerUp = phrase.powerUpType;
      subtitle = `POWER-UP READY: ${POWERUP_INFO[phrase.powerUpType].name}!`;
    }

    const stem = STEMS[phrase.trackIndex];
    const colorInt = this.settings.colorblindMode ? stem.cbColorInt : stem.colorInt;
    const colorHex = this.settings.colorblindMode ? stem.cbColorHex : stem.colorHex;

    this.synth.playPhraseCaptureSfx(this.stats.phraseChain);
    this.triggerHaptic([16, 24, 32]);
    this.renderer.triggerCaptureWave(phrase.trackIndex, colorInt, this.settings.reducedMotion);
    this.updateStemMixLevels(songTime);

    this.callbacks.onBanner(`${stem.label.toUpperCase()} CAPTURED!`, subtitle, colorHex);
    this.callbacks.onAnnounce(`${stem.label} track captured. Multiplier ${this.getEffectiveMultiplier()}x.`);
  }

  private breakCurrentPhrase(trackIndex: number, songTime: number): void {
    if (!this.chart) return;
    const secPerPhrase = (60 / this.chart.song.bpm) * 8;
    const pIdx = Math.floor(Math.max(0, songTime) / secPerPhrase);
    const phrase = this.chart.phrases[trackIndex]?.[pIdx];
    if (phrase && !phrase.captured && !phrase.failed && phrase.noteIds.length > 0) {
      phrase.failed = true;
      this.stats.totalPhrasesAttempted++;
    }
    this.stats.streak = 0;
    if (this.overdriveRemSec <= 0) {
      this.stats.phraseChain = 0;
      this.stats.multiplier = 1;
    }
    this.stats.energyHealth = Math.max(0, this.stats.energyHealth - 6);
  }

  public activatePowerUp(): void {
    if (this.phase !== 'playing' || !this.storedPowerUp || !this.chart) return;
    const pType = this.storedPowerUp;
    this.storedPowerUp = null;
    this.synth.playPowerUpSfx();
    this.triggerHaptic([22, 18, 42]);

    const songTime = this.getAdjustedSongTime();
    const info = POWERUP_INFO[pType];

    if (pType === 'autocatcher') {
      const secPerPhrase = (60 / this.chart.song.bpm) * 8;
      // Pick current phrase or next phrase on active track
      const curIdx = Math.max(0, Math.floor(songTime / secPerPhrase));
      let targetIdx = curIdx;
      const curPhrase = this.chart.phrases[this.activeTrack]?.[curIdx];
      if (!curPhrase || curPhrase.captured || curPhrase.noteIds.length === 0) {
        targetIdx = Math.min(this.chart.totalPhrases - 1, curIdx + 1);
      }
      this.autocatcherTrack = this.activeTrack;
      this.autocatcherPhraseIndex = targetIdx;
      this.callbacks.onBanner('AUTOCATCHER DEPLOYED', `Auto-capturing ${STEMS[this.activeTrack].label} — jump tracks!`, info.color);
    } else if (pType === 'overdrive') {
      this.overdriveRemSec = 10.0;
      this.callbacks.onBanner('FLOW OVERDRIVE!', `2× Multiplier Boost (${this.getEffectiveMultiplier()}×) · Wide Timing`, info.color);
    } else if (pType === 'sedation') {
      this.sedationRemSec = 8.0;
      this.synth.setSpeedFactor(0.65);
      this.callbacks.onBanner('SEDATION ENGAGED', '65% Time Dilation · Precision Mode', info.color);
    } else if (pType === 'resonance') {
      const secPerBar = (60 / this.chart.song.bpm) * 4;
      let extended = 0;
      for (const ts of this.trackStates) {
        if (ts.capturedUntilSec > songTime) {
          ts.capturedUntilSec += 4 * secPerBar;
          ts.lastCaptureFlash = 1.0;
          extended++;
          this.renderer.triggerCaptureWave(
            ts.trackIndex,
            this.settings.colorblindMode ? STEMS[ts.trackIndex].cbColorInt : STEMS[ts.trackIndex].colorInt,
            this.settings.reducedMotion
          );
        }
      }
      const surgeBonus = Math.max(1, extended) * 1000 * this.getEffectiveMultiplier();
      this.stats.score += surgeBonus;
      this.stats.energyHealth = Math.min(100, this.stats.energyHealth + 25);
      this.callbacks.onBanner('RESONANCE BURST!', `Extended ${extended} stems +4 bars · +${surgeBonus.toLocaleString()}`, info.color);
    }

    this.callbacks.onAnnounce(`Activated ${info.name}.`);
  }

  public getEffectiveMultiplier(): number {
    return this.stats.multiplier * (this.overdriveRemSec > 0 ? 2 : 1);
  }

  private getAdjustedSongTime(): number {
    return this.synth.getSongTimeSec() - this.settings.audioOffsetMs / 1000;
  }

  private updateStemMixLevels(songTime: number): void {
    let activeCount = 0;
    for (let t = 0; t < 6; t++) {
      const isCaptured = this.trackStates[t].capturedUntilSec > songTime;
      if (isCaptured) activeCount++;
      const isFullMix = isCaptured || t === this.activeTrack || t === this.autocatcherTrack;
      this.synth.setStemState(t, isFullMix);
    }
    this.stats.activeStemsCount = activeCount;
    if (activeCount > this.stats.peakActiveStems) {
      this.stats.peakActiveStems = activeCount;
    }
  }

  private pollGamepad(): void {
    if (this.phase !== 'playing' || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    const pad = pads.find((p) => p && p.connected);
    if (!pad) return;

    const pressedNow = new Set<number>();
    pad.buttons.forEach((b, idx) => {
      if (b.pressed) pressedNow.add(idx);
    });

    const justPressed = (idx: number) => pressedNow.has(idx) && !this.lastGamepadButtons.has(idx);

    // Lanes: Left = L1(4)/X(2), Center = R1(5)/A(0), Right = R2(7)/B(1)
    if (justPressed(4) || justPressed(2)) this.handleLaneInput(0);
    if (justPressed(5) || justPressed(0)) this.handleLaneInput(1);
    if (justPressed(7) || justPressed(1)) this.handleLaneInput(2);

    // Track switch: D-Pad Left(14) / Right(15) or Left Stick X flick
    if (justPressed(14)) this.switchTrack(-1);
    if (justPressed(15)) this.switchTrack(1);
    const axisX = pad.axes[0] ?? 0;
    if (axisX < -0.65 && this.lastGamepadAxisX >= -0.65) this.switchTrack(-1);
    if (axisX > 0.65 && this.lastGamepadAxisX <= 0.65) this.switchTrack(1);
    this.lastGamepadAxisX = axisX;

    // Power-up: Y(3) or L2(6)
    if (justPressed(3) || justPressed(6)) this.activatePowerUp();

    // Pause: Start(9)
    if (justPressed(9)) this.pauseGame();

    this.lastGamepadButtons = pressedNow;
  }

  // ==================== MAIN ANIMATION LOOP ====================

  private startLoop(): void {
    this.lastRafTime = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.isRenderPaused) {
        this.lastRafTime = now;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastRafTime) / 1000));
      this.lastRafTime = now;

      this.update(dt);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private update(dt: number): void {
    // Decay visual flashes
    for (let i = 0; i < 3; i++) {
      this.lanePressFlash[i] = Math.max(0, this.lanePressFlash[i] - dt * 6.5);
    }
    for (const ts of this.trackStates) {
      ts.lastCaptureFlash = Math.max(0, ts.lastCaptureFlash - dt * 2.2);
      ts.energy = this.synth.getStemEnergy(ts.trackIndex);
    }

    const audioBands = this.synth.getAudioBands();

    if (this.phase === 'title' || !this.chart) {
      // Live animated 3D attract backdrop behind the title screen
      this.renderer.render(dt, {
        songTimeSec: 0,
        scrollUnitsPerSec: BASE_SCROLL_UNITS_PER_SEC,
        activeTrack: Math.floor((performance.now() / 3200) % 6),
        trackStates: this.trackStates,
        chart: null,
        visibleNotes: [],
        activePhrases: [],
        audioBands: { bass: 0.25, mid: 0.22, high: 0.18, overall: 0.22 },
        beatPhase: (performance.now() / 500) % 1,
        multiplier: 1,
        overdriveActive: false,
        sedationActive: false,
        autocatcherTrack: null,
        isFreestyle: false,
        lanePressFlash: [0, 0, 0],
        settings: this.settings,
      });
      return;
    }

    if (this.phase === 'paused' || this.phase === 'results') {
      // Keep rendering static/gentle backdrop while paused
      this.renderer.render(dt * 0.15, {
        songTimeSec: this.getAdjustedSongTime(),
        scrollUnitsPerSec: this.getCurrentScrollSpeed(),
        activeTrack: this.activeTrack,
        trackStates: this.trackStates,
        chart: this.chart,
        visibleNotes: this.collectVisibleNotes(this.getAdjustedSongTime()),
        activePhrases: [],
        audioBands: { bass: 0, mid: 0, high: 0, overall: 0 },
        beatPhase: 0,
        multiplier: this.getEffectiveMultiplier(),
        overdriveActive: this.overdriveRemSec > 0,
        sedationActive: this.sedationRemSec > 0,
        autocatcherTrack: this.autocatcherTrack,
        isFreestyle: false,
        lanePressFlash: this.lanePressFlash,
        settings: this.settings,
      });
      return;
    }

    // Active Gameplay Update
    this.pollGamepad();

    // Update power-up timers
    if (this.overdriveRemSec > 0) {
      this.overdriveRemSec = Math.max(0, this.overdriveRemSec - dt);
    }
    if (this.sedationRemSec > 0) {
      this.sedationRemSec = Math.max(0, this.sedationRemSec - dt);
      if (this.sedationRemSec <= 0) {
        this.synth.setSpeedFactor(1.0);
      }
    }

    const songTime = this.getAdjustedSongTime();
    const diffCfg = DIFFICULTY_CONFIG[this.selectedDifficulty];
    const missHorizon = diffCfg.goodMs / 1000;

    // Advance visible cursor & process missed notes / Autocatcher hits
    while (
      this.visibleStartIndex < this.chart.notes.length &&
      this.chart.notes[this.visibleStartIndex].timeSec < songTime - 0.5
    ) {
      this.visibleStartIndex++;
    }

    for (let i = this.visibleStartIndex; i < this.chart.notes.length; i++) {
      const n = this.chart.notes[i];
      if (n.timeSec > songTime + 0.15) break;
      if (n.hit || n.missed) continue;

      // Autocatcher auto-hits notes on its assigned track & phrase!
      if (
        this.autocatcherTrack !== null &&
        n.trackIndex === this.autocatcherTrack &&
        n.phraseIndex === this.autocatcherPhraseIndex &&
        songTime >= n.timeSec - 0.015
      ) {
        this.registerNoteHit(n, 0, 0, 0.05, 0.1);
        const phrase = this.chart.phrases[this.autocatcherTrack]?.[this.autocatcherPhraseIndex];
        if (phrase?.captured) {
          this.autocatcherTrack = null;
          this.autocatcherPhraseIndex = -1;
        }
        continue;
      }

      // Check for misses past strike window
      if (songTime - n.timeSec > missHorizon) {
        const ts = this.trackStates[n.trackIndex];
        const isTrackCaptured = ts.capturedUntilSec > songTime;
        n.missed = true;

        // Only penalize misses on the player's currently targeted, uncaptured track
        if (n.trackIndex === this.activeTrack && !isTrackCaptured) {
          this.stats.misses++;
          this.synth.playMissSfx();
          this.breakCurrentPhrase(n.trackIndex, songTime);
          this.callbacks.onJudgment('MISS', null);
        }
      }
    }

    // Clear autocatcher if its phrase already passed
    if (this.autocatcherTrack !== null) {
      const phrase = this.chart.phrases[this.autocatcherTrack]?.[this.autocatcherPhraseIndex];
      if (!phrase || phrase.captured || songTime > phrase.endSec + 0.25) {
        this.autocatcherTrack = null;
        this.autocatcherPhraseIndex = -1;
      }
    }

    this.updateStemMixLevels(songTime);

    const visibleNotes = this.collectVisibleNotes(songTime);
    const secPerBeat = 60 / this.chart.song.bpm;
    const beatFloat = Math.max(0, songTime) / secPerBeat;
    const beatPhase = beatFloat % 1;
    const currentBar = Math.floor(beatFloat / 4);
    const isFreestyle = this.chart.song.freestyleBars.includes(currentBar);

    const lookAheadPhrases = this.getUpcomingPhrases(songTime);

    this.renderer.render(dt, {
      songTimeSec: songTime,
      scrollUnitsPerSec: this.getCurrentScrollSpeed(),
      activeTrack: this.activeTrack,
      trackStates: this.trackStates,
      chart: this.chart,
      visibleNotes,
      activePhrases: lookAheadPhrases.rawPhrases,
      audioBands,
      beatPhase,
      multiplier: this.getEffectiveMultiplier(),
      overdriveActive: this.overdriveRemSec > 0,
      sedationActive: this.sedationRemSec > 0,
      autocatcherTrack: this.autocatcherTrack,
      isFreestyle,
      lanePressFlash: this.lanePressFlash,
      touchDeckVisible: this.touchDeckVisible,
      settings: this.settings,
    });

    // Throttled HUD update (~30Hz keeps DOM overhead tiny and INP snappy)
    this.hudThrottleAccum += dt;
    if (this.hudThrottleAccum >= 0.033) {
      this.hudThrottleAccum = 0;
      const section =
        this.chart.song.sections.find(
          (s) => currentBar >= s.startBar && currentBar < s.startBar + s.bars
        )?.name ?? 'SIGNAL';

      this.callbacks.onHudUpdate({
        phase: this.phase,
        song: this.chart.song,
        difficulty: this.selectedDifficulty,
        songTimeSec: Math.max(0, songTime),
        durationSec: this.chart.durationSec,
        sectionName: section,
        isFreestyle,
        activeTrack: this.activeTrack,
        trackStates: this.trackStates,
        upcomingPhrases: lookAheadPhrases.summary,
        stats: { ...this.stats, multiplier: this.getEffectiveMultiplier() },
        storedPowerUp: this.storedPowerUp,
        overdriveRemSec: this.overdriveRemSec,
        sedationRemSec: this.sedationRemSec,
        autocatcherTrack: this.autocatcherTrack,
        fps: this.renderer.currentFps,
        frameMs: this.renderer.lastFrameMs,
        drawCalls: this.renderer.lastDrawCalls,
      });
    }

    // Check song completion
    if (songTime >= this.chart.durationSec + 1.4) {
      this.finishSong();
    }
  }

  private getCurrentScrollSpeed(): number {
    const diffMult = DIFFICULTY_CONFIG[this.selectedDifficulty].scrollSpeedMult;
    const sedationMult = this.sedationRemSec > 0 ? 0.65 : 1.0;
    return BASE_SCROLL_UNITS_PER_SEC * diffMult * this.settings.highwaySpeed * sedationMult;
  }

  private collectVisibleNotes(songTime: number): ChartNote[] {
    const out = this.visibleNotesBuffer;
    out.length = 0;
    if (!this.chart) return out;
    const scrollSpd = this.getCurrentScrollSpeed();
    const lookAheadSec = 114 / Math.max(10, scrollSpd);
    for (let i = this.visibleStartIndex; i < this.chart.notes.length; i++) {
      const n = this.chart.notes[i];
      if (n.timeSec > songTime + lookAheadSec) break;
      if (n.timeSec + n.durationSec < songTime - 0.35) continue;
      out.push(n);
    }
    return out;
  }

  private getUpcomingPhrases(songTime: number): {
    rawPhrases: PhraseInfo[];
    summary: HudSnapshot['upcomingPhrases'];
  } {
    if (!this.chart) return { rawPhrases: [], summary: [] };
    const secPerPhrase = (60 / this.chart.song.bpm) * 8;
    const curP = Math.max(0, Math.floor((songTime + 0.5) / secPerPhrase));
    const nextP = Math.min(this.chart.totalPhrases - 1, curP + 1);

    const rawPhrases: PhraseInfo[] = [];
    const summary: HudSnapshot['upcomingPhrases'] = [];

    for (let t = 0; t < 6; t++) {
      const pCur = this.chart.phrases[t]?.[curP];
      const pNext = this.chart.phrases[t]?.[nextP];
      const chosen = pCur && pCur.noteIds.length > 0 && !pCur.captured ? pCur : pNext;
      if (chosen) rawPhrases.push(chosen);
      const isCaptured = this.trackStates[t].capturedUntilSec > songTime;
      summary.push({
        trackIndex: t,
        hasNotes: Boolean(chosen && chosen.noteIds.length > 0),
        isPowerUp: Boolean(chosen?.isPowerUp),
        powerUpType: chosen?.powerUpType,
        noteCount: chosen?.noteIds.length ?? 0,
        captured: isCaptured,
      });
    }
    return { rawPhrases, summary };
  }

  private finishSong(): void {
    this.synth.stop();
    this.setPhase('results');

    const totalJudged =
      this.stats.perfects + this.stats.greats + this.stats.goods + this.stats.misses;
    const weighted =
      this.stats.perfects * 1.0 + this.stats.greats * 0.78 + this.stats.goods * 0.45;
    const accuracy = totalJudged > 0 ? Math.round((weighted / totalJudged) * 1000) / 10 : 100;
    const grade = computeGrade(accuracy, this.stats.phrasesCaptured);

    const isNewRecord = saveHighScore({
      songId: this.selectedSong.id,
      difficulty: this.selectedDifficulty,
      score: this.stats.score,
      accuracy,
      grade,
      maxChain: this.stats.maxPhraseChain,
      dateIso: new Date().toISOString(),
    });

    this.callbacks.onSongComplete(this.stats, accuracy, grade, isNewRecord);
    this.callbacks.onAnnounce(
      `Track complete. Final score ${this.stats.score.toLocaleString()}, grade ${grade}, accuracy ${accuracy} percent.`
    );
  }

  public dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.synth.stop();
  }
}
