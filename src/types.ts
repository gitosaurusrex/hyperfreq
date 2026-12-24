export type StemId = 'drums' | 'bass' | 'synth' | 'lead' | 'arp' | 'vox';

export type Difficulty = 'chill' | 'flow' | 'hyper' | 'overdrive';

export type PowerUpType = 'autocatcher' | 'overdrive' | 'sedation' | 'resonance';

export type JudgmentType = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';

export type ControlScheme = 'classic' | 'spread' | 'arcade';

export type TouchControlsMode = 'auto' | 'always' | 'off';

export type GamePhase = 'title' | 'playing' | 'paused' | 'results';

export interface StemMeta {
  id: StemId;
  index: number;
  label: string;
  shortLabel: string;
  colorHex: string;
  colorInt: number;
  cbColorHex: string; // Colorblind-safe Okabe-Ito inspired palette
  cbColorInt: number;
  description: string;
}

export const STEMS: readonly StemMeta[] = [
  {
    id: 'drums',
    index: 0,
    label: 'Drums',
    shortLabel: 'DRM',
    colorHex: '#ffb020',
    colorInt: 0xffb020,
    cbColorHex: '#e69f00',
    cbColorInt: 0xe69f00,
    description: 'Kick, snare & percussion pulse',
  },
  {
    id: 'bass',
    index: 1,
    label: 'Bass',
    shortLabel: 'BAS',
    colorHex: '#ff3b6b',
    colorInt: 0xff3b6b,
    cbColorHex: '#d55e00',
    cbColorInt: 0xd55e00,
    description: 'Sub & acid bassline',
  },
  {
    id: 'synth',
    index: 2,
    label: 'Synth',
    shortLabel: 'SYN',
    colorHex: '#00e5ff',
    colorInt: 0x00e5ff,
    cbColorHex: '#56b4e9',
    cbColorInt: 0x56b4e9,
    description: 'Harmonic pads & chord stabs',
  },
  {
    id: 'lead',
    index: 3,
    label: 'Lead',
    shortLabel: 'LED',
    colorHex: '#b84dff',
    colorInt: 0xb84dff,
    cbColorHex: '#cc79a7',
    cbColorInt: 0xcc79a7,
    description: 'Melodic lead hook',
  },
  {
    id: 'arp',
    index: 4,
    label: 'Arp',
    shortLabel: 'ARP',
    colorHex: '#19f59d',
    colorInt: 0x19f59d,
    cbColorHex: '#009e73',
    cbColorInt: 0x009e73,
    description: 'Sequenced arpeggio & FX',
  },
  {
    id: 'vox',
    index: 5,
    label: 'Vox',
    shortLabel: 'VOX',
    colorHex: '#ff5ee0',
    colorInt: 0xff5ee0,
    cbColorHex: '#f0e442',
    cbColorInt: 0xf0e442,
    description: 'Formant vocal chops & choir',
  },
] as const;

export interface MusicalEvent {
  /** Time in 16th-note steps from song start (0-indexed) */
  step: number;
  /** Duration in 16th-note steps */
  durationSteps: number;
  /** MIDI note number(s) for pitched instruments, or drum code: 36=kick, 38=snare, 42=chh, 46=ohh, 39=clap */
  midi: number[];
  /** Velocity 0..1 */
  velocity: number;
  /** Which lane (0=left, 1=center, 2=right) this note maps to on the highway */
  lane: 0 | 1 | 2;
  /** Optional accent/synth timbre hint */
  timbre?: 'kick' | 'snare' | 'chh' | 'ohh' | 'clap' | 'acid' | 'sub' | 'stab' | 'pad' | 'lead' | 'arp' | 'vox';
}

export interface ChartNote {
  id: number;
  trackIndex: number; // 0..5
  lane: 0 | 1 | 2;
  phraseIndex: number; // 2-bar phrase index (0..N)
  beat: number; // In beats (quarter notes)
  timeSec: number; // Exact song time in seconds
  durationSec: number; // Sustain duration in seconds (0 for tap)
  isHold: boolean;
  isPowerUp: boolean;
  powerUpType?: PowerUpType;
  hit: boolean;
  missed: boolean;
  holdCompleted: boolean;
  judgment?: JudgmentType;
}

export interface PhraseInfo {
  trackIndex: number;
  phraseIndex: number;
  startBeat: number;
  endBeat: number;
  startSec: number;
  endSec: number;
  noteIds: number[];
  isPowerUp: boolean;
  powerUpType?: PowerUpType;
  isFreestyle: boolean;
  captured: boolean;
  failed: boolean;
}

export interface SongSection {
  name: string;
  startBar: number;
  bars: number;
  energy: number; // 0..1 visual intensity
  isFreestyle?: boolean;
}

export interface ImportedSongAudio {
  mode: 'stems' | 'single-split';
  /** Individual stem AudioBuffers when imported from Flow Music Stems ZIP or multi-file drop */
  buffers: Partial<Record<StemId, AudioBuffer>>;
  /** Single stereo master AudioBuffer when imported from a single MP3/WAV/M4A file */
  masterBuffer?: AudioBuffer;
  /** Original source filenames mapped to each stem */
  stemFileNames: Partial<Record<StemId, string>>;
  durationSec: number;
  downbeatOffsetSec: number;
}

export interface SongDefinition {
  id: string;
  title: string;
  artist: string;
  genre: string;
  bpm: number;
  keyName: string;
  rootMidi: number;
  scaleIntervals: number[];
  totalBars: number; // Multiple of 2 (each phrase = 2 bars)
  accentHex: string;
  secondaryHex: string;
  difficultyRating: number; // 1..5
  description: string;
  sections: SongSection[];
  stemEvents: Record<StemId, MusicalEvent[]>;
  freestyleBars: number[]; // Bar indices where Freestyle Synth Solo is active
  isImported?: boolean;
  importedAudio?: ImportedSongAudio;
}

export interface SongChart {
  song: SongDefinition;
  difficulty: Difficulty;
  notes: ChartNote[];
  phrases: PhraseInfo[][]; // [trackIndex][phraseIndex]
  totalPhrases: number;
  durationSec: number;
}

export interface TrackRuntimeState {
  trackIndex: number;
  /** Remaining seconds this track auto-plays in full mix after capture */
  capturedUntilSec: number;
  /** Duration of last capture (for progress bar) */
  captureDurationSec: number;
  /** Currently active phrase index being attempted on this track */
  currentPhraseHits: number;
  currentPhraseTotal: number;
  currentPhraseBroken: boolean;
  lastCaptureFlash: number;
  /** 0..1 smoothed energy level for visual meters */
  energy: number;
}

export interface GameSettings {
  controlScheme: ControlScheme;
  touchControls: TouchControlsMode;
  haptics: boolean;
  audioOffsetMs: number; // -150..150
  masterVolume: number; // 0..1
  sfxVolume: number; // 0..1
  bloomIntensity: number; // 0..1.5
  highwaySpeed: number; // 0.75..1.5
  colorblindMode: boolean;
  reducedMotion: boolean;
  highQuality: boolean;
  showTimingBar: boolean;
}

export interface GameStats {
  score: number;
  multiplier: number;
  streak: number; // consecutive hits
  maxStreak: number;
  phraseChain: number; // consecutive captured phrases
  maxPhraseChain: number;
  phrasesCaptured: number;
  totalPhrasesAttempted: number;
  perfects: number;
  greats: number;
  goods: number;
  misses: number;
  earlyCount: number;
  lateCount: number;
  activeStemsCount: number;
  peakActiveStems: number;
  freestyleBonus: number;
  energyHealth: number; // 0..100 (optional shield/flow integrity)
}

export interface HighScoreEntry {
  songId: string;
  difficulty: Difficulty;
  score: number;
  accuracy: number;
  grade: string;
  maxChain: number;
  dateIso: string;
}

export const DIFFICULTY_CONFIG: Record<
  Difficulty,
  {
    label: string;
    subtitle: string;
    perfectMs: number;
    greatMs: number;
    goodMs: number;
    scrollSpeedMult: number;
    captureBars: number; // How many bars a captured track stays active
    scoreMult: number;
  }
> = {
  chill: {
    label: 'CHILL',
    subtitle: 'Relaxed grooves · Wide timing',
    perfectMs: 58,
    greatMs: 105,
    goodMs: 150,
    scrollSpeedMult: 0.85,
    captureBars: 8,
    scoreMult: 1.0,
  },
  flow: {
    label: 'FLOW',
    subtitle: 'Classic Amplitude pacing',
    perfectMs: 46,
    greatMs: 88,
    goodMs: 128,
    scrollSpeedMult: 1.0,
    captureBars: 6,
    scoreMult: 1.25,
  },
  hyper: {
    label: 'HYPER',
    subtitle: 'Dense syncopation · Tight windows',
    perfectMs: 38,
    greatMs: 72,
    goodMs: 108,
    scrollSpeedMult: 1.18,
    captureBars: 6,
    scoreMult: 1.6,
  },
  overdrive: {
    label: 'OVERDRIVE',
    subtitle: 'Full master stems · Razor precision',
    perfectMs: 32,
    greatMs: 60,
    goodMs: 92,
    scrollSpeedMult: 1.35,
    captureBars: 4,
    scoreMult: 2.0,
  },
};

export const POWERUP_INFO: Record<
  PowerUpType,
  { name: string; short: string; color: string; description: string }
> = {
  autocatcher: {
    name: 'AUTOCATCHER',
    short: 'AUTO',
    color: '#19f59d',
    description: 'Deploys a drone that instantly captures the current track phrase.',
  },
  overdrive: {
    name: 'FLOW OVERDRIVE',
    short: '2X FLOW',
    color: '#ff5ee0',
    description: 'Doubles your active multiplier (up to 16×) and widens hit windows for 10s.',
  },
  sedation: {
    name: 'SEDATION',
    short: 'SLO-MO',
    color: '#00e5ff',
    description: 'Slows highway scroll velocity to 65% for 8s to nail dense patterns.',
  },
  resonance: {
    name: 'RESONANCE BURST',
    short: 'SURGE',
    color: '#ffb020',
    description: 'Extends all captured stems by +4 bars and blasts a score shockwave.',
  },
};

export const CONTROL_PRESETS: Record<
  ControlScheme,
  {
    name: string;
    lanes: [string[], string[], string[]];
    laneLabels: [string, string, string];
    trackLeft: string[];
    trackRight: string[];
    powerUp: string[];
    summary: string;
  }
> = {
  classic: {
    name: 'Amplitude Classic',
    lanes: [
      ['KeyJ', 'KeyU'],
      ['KeyK', 'KeyI'],
      ['KeyL', 'KeyO'],
    ],
    laneLabels: ['J', 'K', 'L'],
    trackLeft: ['KeyA', 'ArrowLeft'],
    trackRight: ['KeyD', 'ArrowRight'],
    powerUp: ['Space', 'Enter'],
    summary: 'J / K / L notes · A / D or ← / → switch tracks · Space power-up',
  },
  spread: {
    name: 'Two-Hand Spread',
    lanes: [
      ['KeyS', 'KeyA'],
      ['KeyD', 'KeyW'],
      ['KeyF', 'KeyE'],
    ],
    laneLabels: ['S', 'D', 'F'],
    trackLeft: ['ArrowLeft', 'KeyJ'],
    trackRight: ['ArrowRight', 'KeyL'],
    powerUp: ['Space', 'ShiftRight'],
    summary: 'S / D / F notes · ← / → switch tracks · Space power-up',
  },
  arcade: {
    name: 'Arcade Compact',
    lanes: [
      ['KeyZ', 'Digit1'],
      ['KeyX', 'Digit2'],
      ['KeyC', 'Digit3'],
    ],
    laneLabels: ['Z', 'X', 'C'],
    trackLeft: ['ArrowLeft', 'KeyQ'],
    trackRight: ['ArrowRight', 'KeyE'],
    powerUp: ['Space', 'ShiftLeft'],
    summary: 'Z / X / C notes · ← / → or Q / E switch tracks · Space power-up',
  },
};
