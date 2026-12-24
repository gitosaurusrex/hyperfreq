import { Difficulty, GameSettings, HighScoreEntry } from '../types';

const SETTINGS_KEY = 'hyperfreq.settings.v1';
const SCORES_KEY = 'hyperfreq.scores.v1';

export function getDefaultSettings(): GameSettings {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  return {
    controlScheme: 'classic',
    touchControls: 'auto',
    haptics: true,
    audioOffsetMs: 0,
    masterVolume: 0.82,
    sfxVolume: 0.72,
    bloomIntensity: 1.0,
    highwaySpeed: 1.0,
    colorblindMode: false,
    reducedMotion: Boolean(prefersReduced),
    highQuality: true,
    showTimingBar: true,
  };
}

export function loadSettings(): GameSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadHighScores(): Record<string, HighScoreEntry> {
  try {
    const raw = localStorage.getItem(SCORES_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, HighScoreEntry>;
  } catch {
    return {};
  }
}

export function getScoreKey(songId: string, difficulty: Difficulty): string {
  return `${songId}::${difficulty}`;
}

export function saveHighScore(entry: HighScoreEntry): boolean {
  const all = loadHighScores();
  const key = getScoreKey(entry.songId, entry.difficulty);
  const existing = all[key];
  const isNewRecord = !existing || entry.score > existing.score;
  if (isNewRecord) {
    all[key] = entry;
    try {
      localStorage.setItem(SCORES_KEY, JSON.stringify(all));
    } catch {
      // Ignore
    }
  }
  return isNewRecord;
}

export function computeGrade(accuracyPct: number, phrasesCaptured: number): string {
  if (accuracyPct >= 97 && phrasesCaptured >= 10) return 'S+';
  if (accuracyPct >= 93) return 'S';
  if (accuracyPct >= 85) return 'A';
  if (accuracyPct >= 75) return 'B';
  if (accuracyPct >= 62) return 'C';
  return 'D';
}
