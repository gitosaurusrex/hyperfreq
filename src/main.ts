import './styles.css';
import { SynthEngine } from './audio/SynthEngine';
import { SceneRenderer } from './engine/SceneRenderer';
import { GameController, HudSnapshot } from './game/GameController';
import { addCustomSong, getAllSongs, removeCustomSong, SONG_CATALOG } from './songs/catalog';
import {
  CONTROL_PRESETS,
  ControlScheme,
  DIFFICULTY_CONFIG,
  Difficulty,
  GamePhase,
  GameSettings,
  GameStats,
  JudgmentType,
  POWERUP_INFO,
  STEMS,
  TouchControlsMode,
} from './types';
import { CalibrationController } from './ui/CalibrationController';
import { ImportController } from './ui/ImportController';
import {
  getDefaultSettings,
  getScoreKey,
  loadHighScores,
  loadSettings,
  saveSettings,
} from './utils/storage';
import {
  bindSmoothDialogCancel,
  closeDialogSmoothly,
  initModernWebPolyfills,
} from './utils/topLayer';

// Initialize feature-detected conditional polyfills (Modern Web Guidance)
initModernWebPolyfills();

const stageContainer = document.getElementById('stage-container')!;
const srAnnouncer = document.getElementById('sr-announcer')!;

const titleScreen = document.getElementById('title-screen')!;
const hudOverlay = document.getElementById('hud-overlay')!;

const songListEl = document.getElementById('song-list')!;
const selectedDetailEl = document.getElementById('selected-song-detail')!;
const diffSelectorEl = document.getElementById('difficulty-selector')!;
const activeControlsSummaryEl = document.getElementById('active-controls-summary')!;
const btnLaunch = document.getElementById('btn-launch') as HTMLButtonElement;

// HUD elements
const hudScoreEl = document.getElementById('hud-score')!;
const hudMultBadgeEl = document.getElementById('hud-mult-badge')!;
const hudMultEl = document.getElementById('hud-multiplier')!;
const hudChainEl = document.getElementById('hud-chain')!;
const hudStreakEl = document.getElementById('hud-streak')!;
const hudSongTitleEl = document.getElementById('hud-song-title')!;
const hudSectionBadgeEl = document.getElementById('hud-section-badge')!;
const hudDiffBadgeEl = document.getElementById('hud-diff-badge')!;
const hudProgressEl = document.getElementById('hud-song-progress') as HTMLProgressElement;
const hudTimeTextEl = document.getElementById('hud-time-text')!;
const hudResonancePips = Array.from(document.querySelectorAll('#hud-resonance-pips span')) as HTMLElement[];
const hudResonanceCountEl = document.getElementById('hud-resonance-count')!;
const hudPowerupBtn = document.getElementById('hud-powerup-btn') as HTMLButtonElement;
const hudPowerupNameEl = document.getElementById('hud-powerup-name')!;
const hudPowerupTimerEl = document.getElementById('hud-powerup-timer')!;
const hudFpsEl = document.getElementById('hud-fps')!;
const hudBannerEl = document.getElementById('hud-banner')!;
const hudBannerTitleEl = document.getElementById('hud-banner-title')!;
const hudBannerSubEl = document.getElementById('hud-banner-sub')!;
const hudJudgmentEl = document.getElementById('hud-judgment')!;
const hudTimingWrapEl = document.getElementById('hud-timing-wrap')!;
const hudTimingNeedleEl = document.getElementById('hud-timing-needle')!;
const stemRadarEl = document.getElementById('stem-radar')!;
const btnPause = document.getElementById('btn-pause') as HTMLButtonElement;
const btnTouchToggle = document.getElementById('btn-touch-toggle') as HTMLButtonElement;
const touchDeckEl = document.getElementById('touch-deck')!;
const touchPowerupBtn = document.getElementById('touch-powerup-btn') as HTMLButtonElement;
const touchBoostLabelEl = document.getElementById('touch-boost-label')!;

// Dialogs
const settingsDialog = document.getElementById('settings-dialog') as HTMLDialogElement;
const guideDialog = document.getElementById('guide-dialog') as HTMLDialogElement;
const calibrationDialog = document.getElementById('calibration-dialog') as HTMLDialogElement;
const pauseDialog = document.getElementById('pause-dialog') as HTMLDialogElement;
const resultsDialog = document.getElementById('results-dialog') as HTMLDialogElement;

// Settings form elements
const controlSchemeRadiosEl = document.getElementById('control-scheme-radios')!;
const optOffset = document.getElementById('opt-offset') as HTMLInputElement;
const valOffset = document.getElementById('val-offset')!;
const optMasterVol = document.getElementById('opt-master-vol') as HTMLInputElement;
const valMasterVol = document.getElementById('val-master-vol')!;
const optSfxVol = document.getElementById('opt-sfx-vol') as HTMLInputElement;
const valSfxVol = document.getElementById('val-sfx-vol')!;
const optSpeed = document.getElementById('opt-speed') as HTMLInputElement;
const valSpeed = document.getElementById('val-speed')!;
const optBloom = document.getElementById('opt-bloom') as HTMLInputElement;
const valBloom = document.getElementById('val-bloom')!;
const optTouchMode = document.getElementById('opt-touch-mode') as HTMLSelectElement;
const optHaptics = document.getElementById('opt-haptics') as HTMLInputElement;
const optColorblind = document.getElementById('opt-colorblind') as HTMLInputElement;
const optReducedMotion = document.getElementById('opt-reduced-motion') as HTMLInputElement;
const optHighQuality = document.getElementById('opt-high-quality') as HTMLInputElement;
const optTimingBar = document.getElementById('opt-timing-bar') as HTMLInputElement;

// Results elements
const resultsRecordBadge = document.getElementById('results-record-badge')!;
const resultsSongSub = document.getElementById('results-song-sub')!;
const resultsGradeEl = document.getElementById('results-grade')!;
const resScoreEl = document.getElementById('res-score')!;
const resAccuracyEl = document.getElementById('res-accuracy')!;
const resPhrasesEl = document.getElementById('res-phrases')!;
const resChainEl = document.getElementById('res-chain')!;
const resultsTableBody = document.getElementById('results-table-body')!;

let detectedTouchPointer = false;

let settings: GameSettings = loadSettings();
const synth = new SynthEngine();
const renderer = new SceneRenderer(stageContainer);

let judgmentTimer: number | null = null;
let bannerTimer: number | null = null;

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

function announce(msg: string): void {
  srAnnouncer.textContent = '';
  window.setTimeout(() => {
    srAnnouncer.textContent = msg;
  }, 30);
}

const game = new GameController(synth, renderer, settings, {
  onHudUpdate: (snap) => renderHud(snap),
  onJudgment: (grade, deltaMs, customLabel) => showJudgment(grade, deltaMs, customLabel),
  onBanner: (title, sub, color) => showBanner(title, sub, color),
  onSongComplete: (stats, accuracy, grade, isNewRecord) =>
    showResults(stats, accuracy, grade, isNewRecord),
  onPhaseChange: (phase) => handlePhaseChange(phase),
  onAnnounce: (msg) => announce(msg),
});

const calibration = new CalibrationController(synth, (offsetMs) => {
  settings = { ...settings, audioOffsetMs: offsetMs };
  saveSettings(settings);
  game.updateSettings(settings);
  syncSettingsUi();
  announce(`Audio calibration offset set to ${offsetMs} milliseconds.`);
});

const importer = new ImportController(synth, {
  onSongImported: (song, autoLaunch) => {
    addCustomSong(song);
    game.selectSong(song.id);
    renderSongSelector();
    renderSelectedDetail();
    if (autoLaunch) {
      void game.startGame(song.id);
    }
  },
  onAnnounce: (msg) => announce(msg),
});

const trackCountBadgeEl = document.getElementById('track-count-badge');

// Direct drag-and-drop onto Title Screen opens the Flow Music Importer immediately
titleScreen.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
    titleScreen.dataset.dragover = 'true';
  }
});
titleScreen.addEventListener('dragleave', (e) => {
  if (!titleScreen.contains(e.relatedTarget as Node | null)) {
    titleScreen.dataset.dragover = 'false';
  }
});
titleScreen.addEventListener('drop', (e) => {
  titleScreen.dataset.dragover = 'false';
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length > 0) {
    e.preventDefault();
    importer.openWithFiles(files);
  }
});

// ==================== BUILD STATIC / REACTIVE UI ====================

const radarCells: Array<{
  btn: HTMLButtonElement;
  statusEl: HTMLElement;
  barEl: HTMLElement;
  subEl: HTMLElement;
}> = [];

function buildStemRadar(): void {
  stemRadarEl.innerHTML = '';
  radarCells.length = 0;
  STEMS.forEach((stem, idx) => {
    const color = settings.colorblindMode ? stem.cbColorHex : stem.colorHex;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'radar-cell';
    btn.style.setProperty('--stem-color', color);
    btn.setAttribute('aria-label', `Jump to track ${idx + 1}: ${stem.label}`);
    btn.innerHTML = `
      <div class="radar-top">
        <span>${idx + 1} ${stem.shortLabel}</span>
        <span class="radar-status-icon" aria-hidden="true">○</span>
      </div>
      <div class="radar-bar-track"><div class="radar-bar-fill"></div></div>
      <span class="radar-sub">STANDBY</span>
    `;
    btn.addEventListener('click', () => game.jumpToTrack(idx));
    stemRadarEl.appendChild(btn);

    radarCells.push({
      btn,
      statusEl: btn.querySelector('.radar-status-icon')!,
      barEl: btn.querySelector('.radar-bar-fill')!,
      subEl: btn.querySelector('.radar-sub')!,
    });
  });
}

function renderSongSelector(): void {
  const scores = loadHighScores();
  const allSongs = getAllSongs();
  const activeSong = game.getSelectedSong();
  const activeDiff = game.getSelectedDifficulty();
  const customCount = allSongs.length - SONG_CATALOG.length;

  if (trackCountBadgeEl) {
    trackCountBadgeEl.textContent =
      customCount > 0
        ? `${SONG_CATALOG.length} Original + ${customCount} Flow Import${customCount > 1 ? 's' : ''}`
        : `${SONG_CATALOG.length} Original + Flow Imports`;
  }

  songListEl.innerHTML = '';
  for (const song of allSongs) {
    const li = document.createElement('li');
    li.className = 'song-card-wrap';
    const best = scores[getScoreKey(song.id, activeDiff)];
    const stars = '★'.repeat(song.difficultyRating) + '☆'.repeat(5 - song.difficultyRating);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'song-card-btn';
    btn.style.setProperty('--song-accent', song.accentHex);
    btn.setAttribute('aria-pressed', String(song.id === activeSong.id));
    btn.innerHTML = `
      <span class="song-accent-bar" aria-hidden="true"></span>
      <div>
        <div class="song-card-title">${song.title}${
          song.isImported ? '<span class="flow-tag">FLOW IMPORT</span>' : ''
        }</div>
        <div class="song-card-meta">
          <span>${song.artist}</span>
          <span>${song.genre}</span>
          <span>${song.bpm} BPM</span>
          <span>${song.keyName}</span>
        </div>
      </div>
      <div class="song-card-right">
        <div class="song-stars" aria-label="Difficulty ${song.difficultyRating} out of 5">${stars}</div>
        <div class="song-best">${best ? `${best.grade} · ${best.score.toLocaleString()}` : 'UNPLAYED'}</div>
      </div>
    `;
    btn.addEventListener('click', () => {
      game.selectSong(song.id);
      renderSongSelector();
      renderSelectedDetail();
    });
    li.appendChild(btn);

    if (song.isImported) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-danger btn-remove-import';
      removeBtn.setAttribute('aria-label', `Remove imported track ${song.title}`);
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', () => {
        removeCustomSong(song.id);
        if (game.getSelectedSong().id === song.id) {
          game.selectSong(SONG_CATALOG[0].id);
        }
        renderSongSelector();
        renderSelectedDetail();
        announce(`Removed ${song.title}.`);
      });
      li.appendChild(removeBtn);
    }

    songListEl.appendChild(li);
  }
}

function renderSelectedDetail(): void {
  const song = game.getSelectedSong();
  const durSec = song.importedAudio
    ? Math.round(song.importedAudio.durationSec)
    : Math.round((song.totalBars * 4 * 60) / song.bpm);
  const stemChips = STEMS.map((s) => {
    const c = settings.colorblindMode ? s.cbColorHex : s.colorHex;
    const mappedName = song.importedAudio?.stemFileNames[s.id];
    const label = mappedName ? `${s.shortLabel} ●` : s.shortLabel;
    return `<span class="stem-chip" style="--chip-color:${c}">${label}</span>`;
  }).join('');

  selectedDetailEl.style.setProperty('--detail-accent', song.accentHex);
  selectedDetailEl.innerHTML = `
    <h3>${song.title}</h3>
    <p class="detail-sub">${song.artist} · ${song.bpm} BPM · ${song.keyName} · ${formatClock(durSec)}</p>
    <p class="detail-desc">${song.description}</p>
    <div class="stem-legend-row" aria-label="Six playable stems">${stemChips}</div>
  `;
}

function renderDifficultySelector(): void {
  const activeDiff = game.getSelectedDifficulty();
  diffSelectorEl.innerHTML = '';

  (['chill', 'flow', 'hyper', 'overdrive'] as Difficulty[]).forEach((diff) => {
    const cfg = DIFFICULTY_CONFIG[diff];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-btn';
    btn.setAttribute('aria-pressed', String(diff === activeDiff));
    btn.innerHTML = `
      <strong>${cfg.label}</strong>
      <span>${cfg.subtitle}</span>
    `;
    btn.addEventListener('click', () => {
      game.selectDifficulty(diff);
      renderDifficultySelector();
      renderSongSelector();
    });
    diffSelectorEl.appendChild(btn);
  });
}

function renderControlSchemes(): void {
  controlSchemeRadiosEl.innerHTML = '';
  (['classic', 'spread', 'arcade'] as ControlScheme[]).forEach((scheme) => {
    const preset = CONTROL_PRESETS[scheme];
    const id = `scheme-${scheme}`;
    const label = document.createElement('label');
    label.className = 'radio-option';
    label.setAttribute('for', id);
    label.innerHTML = `
      <input id="${id}" type="radio" name="control-scheme" value="${scheme}" ${
        settings.controlScheme === scheme ? 'checked' : ''
      } />
      <div>
        <strong>${preset.name}</strong>
        <small>${preset.summary}</small>
      </div>
    `;
    const input = label.querySelector('input')!;
    input.addEventListener('change', () => {
      settings = { ...settings, controlScheme: scheme };
      applySettingsChange();
    });
    controlSchemeRadiosEl.appendChild(label);
  });
}

function computeTouchDeckVisible(): boolean {
  if (settings.touchControls === 'always') return true;
  if (settings.touchControls === 'off') return false;
  return (
    detectedTouchPointer ||
    window.matchMedia('(pointer: coarse)').matches ||
    window.innerWidth <= 860
  );
}

function updateTouchDeckVisibility(): void {
  const visible = computeTouchDeckVisible();
  touchDeckEl.dataset.visible = String(visible);
  btnTouchToggle.setAttribute('aria-pressed', String(visible));
  game.setTouchDeckVisible(visible);
}

function syncSettingsUi(): void {
  optOffset.value = String(settings.audioOffsetMs);
  valOffset.textContent = `${settings.audioOffsetMs > 0 ? '+' : ''}${settings.audioOffsetMs} ms`;
  optMasterVol.value = String(Math.round(settings.masterVolume * 100));
  valMasterVol.textContent = `${Math.round(settings.masterVolume * 100)}%`;
  optSfxVol.value = String(Math.round(settings.sfxVolume * 100));
  valSfxVol.textContent = `${Math.round(settings.sfxVolume * 100)}%`;
  optSpeed.value = String(Math.round(settings.highwaySpeed * 100));
  valSpeed.textContent = `${settings.highwaySpeed.toFixed(2)}×`;
  optBloom.value = String(Math.round(settings.bloomIntensity * 100));
  valBloom.textContent = `${Math.round(settings.bloomIntensity * 100)}%`;

  optTouchMode.value = settings.touchControls;
  optHaptics.checked = settings.haptics;
  optColorblind.checked = settings.colorblindMode;
  optReducedMotion.checked = settings.reducedMotion;
  optHighQuality.checked = settings.highQuality;
  optTimingBar.checked = settings.showTimingBar;

  hudTimingWrapEl.hidden = !settings.showTimingBar;
  calibration.setCurrentOffset(settings.audioOffsetMs);
  updateTouchDeckVisibility();

  const preset = CONTROL_PRESETS[settings.controlScheme];
  activeControlsSummaryEl.textContent = preset.summary;
  document.querySelectorAll<HTMLElement>('[data-lane-key]').forEach((el) => {
    const lane = Number(el.dataset.laneKey);
    el.textContent = preset.laneLabels[lane] ?? '';
  });

  // Update fallback range progress CSS variable for older WebKit browsers without accent-color
  if (!CSS.supports('accent-color', 'auto')) {
    [optOffset, optMasterVol, optSfxVol, optSpeed, optBloom].forEach((input) => {
      const min = Number(input.min);
      const max = Number(input.max);
      const pct = ((Number(input.value) - min) / (max - min)) * 100;
      input.style.setProperty('--progress', `${pct}%`);
    });
  }
}

function applySettingsChange(): void {
  saveSettings(settings);
  game.updateSettings(settings);
  syncSettingsUi();
  buildStemRadar();
  renderSelectedDetail();
}

// ==================== HUD & FEEDBACK UPDATES ====================

function renderHud(snap: HudSnapshot): void {
  hudScoreEl.textContent = snap.stats.score.toLocaleString();
  hudMultEl.textContent = `${snap.stats.multiplier}×`;
  hudMultBadgeEl.dataset.overdrive = String(snap.overdriveRemSec > 0);
  hudChainEl.textContent = `CHAIN ${snap.stats.phraseChain}`;
  hudStreakEl.textContent = String(snap.stats.streak);

  hudSongTitleEl.textContent = snap.song.title;
  hudSectionBadgeEl.textContent = snap.isFreestyle ? '★ FREESTYLE SOLO ★' : snap.sectionName;
  hudSectionBadgeEl.dataset.freestyle = String(snap.isFreestyle);
  hudDiffBadgeEl.textContent = DIFFICULTY_CONFIG[snap.difficulty].label;

  const pct = snap.durationSec > 0 ? Math.min(100, (snap.songTimeSec / snap.durationSec) * 100) : 0;
  hudProgressEl.value = pct;
  hudTimeTextEl.textContent = `${formatClock(snap.songTimeSec)} / ${formatClock(snap.durationSec)}`;

  // Resonance pips (how many stems are simultaneously captured)
  hudResonanceCountEl.textContent = `${snap.stats.activeStemsCount}/6 STEMS`;
  hudResonancePips.forEach((pip, idx) => {
    const ts = snap.trackStates[idx];
    const isLit = ts.capturedUntilSec > snap.songTimeSec;
    pip.classList.toggle('lit', isLit);
    const stem = STEMS[idx];
    pip.style.setProperty('--pip-color', settings.colorblindMode ? stem.cbColorHex : stem.colorHex);
  });

  // Power-Up bay + Touch BOOST button
  if (snap.storedPowerUp) {
    const info = POWERUP_INFO[snap.storedPowerUp];
    hudPowerupBtn.dataset.ready = 'true';
    hudPowerupBtn.style.setProperty('--powerup-color', info.color);
    hudPowerupNameEl.textContent = info.name;
    hudPowerupTimerEl.textContent = 'PRESS SPACE';

    touchPowerupBtn.dataset.ready = 'true';
    touchPowerupBtn.style.setProperty('--powerup-color', info.color);
    touchBoostLabelEl.textContent = info.short;
  } else if (snap.overdriveRemSec > 0) {
    hudPowerupBtn.dataset.ready = 'true';
    hudPowerupBtn.style.setProperty('--powerup-color', POWERUP_INFO.overdrive.color);
    hudPowerupNameEl.textContent = 'FLOW OVERDRIVE';
    hudPowerupTimerEl.textContent = `${snap.overdriveRemSec.toFixed(1)}s ACTIVE`;

    touchPowerupBtn.dataset.ready = 'true';
    touchPowerupBtn.style.setProperty('--powerup-color', POWERUP_INFO.overdrive.color);
    touchBoostLabelEl.textContent = `${snap.overdriveRemSec.toFixed(0)}s`;
  } else if (snap.sedationRemSec > 0) {
    hudPowerupBtn.dataset.ready = 'true';
    hudPowerupBtn.style.setProperty('--powerup-color', POWERUP_INFO.sedation.color);
    hudPowerupNameEl.textContent = 'SEDATION';
    hudPowerupTimerEl.textContent = `${snap.sedationRemSec.toFixed(1)}s ACTIVE`;

    touchPowerupBtn.dataset.ready = 'true';
    touchPowerupBtn.style.setProperty('--powerup-color', POWERUP_INFO.sedation.color);
    touchBoostLabelEl.textContent = `${snap.sedationRemSec.toFixed(0)}s`;
  } else if (snap.autocatcherTrack !== null) {
    hudPowerupBtn.dataset.ready = 'true';
    hudPowerupBtn.style.setProperty('--powerup-color', POWERUP_INFO.autocatcher.color);
    hudPowerupNameEl.textContent = 'AUTOCATCHER';
    hudPowerupTimerEl.textContent = `LOCKED ON ${STEMS[snap.autocatcherTrack].shortLabel}`;

    touchPowerupBtn.dataset.ready = 'true';
    touchPowerupBtn.style.setProperty('--powerup-color', POWERUP_INFO.autocatcher.color);
    touchBoostLabelEl.textContent = 'AUTO';
  } else {
    hudPowerupBtn.dataset.ready = 'false';
    hudPowerupBtn.style.removeProperty('--powerup-color');
    hudPowerupNameEl.textContent = 'EMPTY';
    hudPowerupTimerEl.textContent = 'Hit Energy Phrases';

    touchPowerupBtn.dataset.ready = 'false';
    touchPowerupBtn.style.removeProperty('--powerup-color');
    touchBoostLabelEl.textContent = 'BOOST';
  }

  // Tint touch deck lanes to active stem color
  const activeStem = STEMS[snap.activeTrack];
  if (activeStem) {
    const stemHex = settings.colorblindMode ? activeStem.cbColorHex : activeStem.colorHex;
    touchDeckEl.style.setProperty('--active-stem-color', stemHex);
  }

  // FPS & draw-call telemetry
  hudFpsEl.textContent = `${snap.fps} FPS · ${snap.frameMs.toFixed(1)}ms · ${snap.drawCalls} DC`;

  // 6-Track Live Stem Radar
  for (let t = 0; t < 6; t++) {
    const cell = radarCells[t];
    if (!cell) continue;
    const ts = snap.trackStates[t];
    const up = snap.upcomingPhrases[t];
    const isCaptured = ts.capturedUntilSec > snap.songTimeSec;
    const isActive = t === snap.activeTrack;

    cell.btn.dataset.active = String(isActive);
    cell.btn.dataset.captured = String(isCaptured);

    if (isCaptured) {
      const remRatio =
        ts.captureDurationSec > 0
          ? Math.max(0, Math.min(1, (ts.capturedUntilSec - snap.songTimeSec) / ts.captureDurationSec))
          : 0;
      cell.barEl.style.width = `${Math.round(remRatio * 100)}%`;
      cell.statusEl.textContent = '●';
      cell.subEl.textContent = `LIVE ${Math.ceil(ts.capturedUntilSec - snap.songTimeSec)}s`;
    } else if (up?.isPowerUp) {
      cell.barEl.style.width = '100%';
      cell.statusEl.textContent = '⚡';
      cell.subEl.textContent = POWERUP_INFO[up.powerUpType!].short;
    } else if (up?.hasNotes) {
      cell.barEl.style.width = `${Math.min(100, up.noteCount * 10)}%`;
      cell.statusEl.textContent = '◈';
      cell.subEl.textContent = `${up.noteCount} NOTES`;
    } else {
      cell.barEl.style.width = '0%';
      cell.statusEl.textContent = '○';
      cell.subEl.textContent = snap.isFreestyle ? 'FREESTYLE' : 'REST';
    }
  }
}

function showJudgment(grade: JudgmentType, deltaMs: number | null, customLabel?: string): void {
  hudJudgmentEl.textContent = customLabel ?? grade;
  hudJudgmentEl.dataset.grade = grade;
  hudJudgmentEl.dataset.visible = 'true';

  if (deltaMs !== null && settings.showTimingBar) {
    // Map -120..+120ms to 5%..95%
    const clamped = Math.max(-120, Math.min(120, deltaMs));
    const pct = 50 + (clamped / 120) * 45;
    hudTimingNeedleEl.style.left = `${pct}%`;
    hudTimingNeedleEl.style.backgroundColor =
      Math.abs(deltaMs) <= 42
        ? 'var(--brand-cyan)'
        : deltaMs < 0
        ? 'var(--brand-amber)'
        : 'var(--brand-magenta)';
  }

  if (judgmentTimer !== null) clearTimeout(judgmentTimer);
  judgmentTimer = window.setTimeout(() => {
    hudJudgmentEl.dataset.visible = 'false';
  }, 520);
}

function showBanner(title: string, sub: string, colorHex: string): void {
  hudBannerEl.style.setProperty('--banner-color', colorHex);
  hudBannerTitleEl.textContent = title;
  hudBannerSubEl.textContent = sub;
  hudBannerEl.dataset.visible = 'true';

  if (bannerTimer !== null) clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => {
    hudBannerEl.dataset.visible = 'false';
  }, 2100);
}

function handlePhaseChange(phase: GamePhase): void {
  stageContainer.dataset.playing = String(phase === 'playing');
  if (phase === 'title') {
    document.title = 'HYPERFREQ | Multi-Track 3D Rhythm Highway';
    titleScreen.hidden = false;
    hudOverlay.hidden = true;
    void closeDialogSmoothly(pauseDialog);
    void closeDialogSmoothly(resultsDialog);
    renderSongSelector();
  } else if (phase === 'playing') {
    document.title = `${game.getSelectedSong().title} | HYPERFREQ`;
    titleScreen.hidden = true;
    hudOverlay.hidden = false;
    updateTouchDeckVisibility();
    void closeDialogSmoothly(pauseDialog);
    void closeDialogSmoothly(resultsDialog);
  } else if (phase === 'paused') {
    if (!pauseDialog.open) pauseDialog.showModal();
  }
}

function showResults(
  stats: GameStats,
  accuracy: number,
  grade: string,
  isNewRecord: boolean
): void {
  const song = game.getSelectedSong();
  const diff = DIFFICULTY_CONFIG[game.getSelectedDifficulty()].label;

  resultsRecordBadge.hidden = !isNewRecord;
  resultsSongSub.textContent = `${song.title} · ${diff} · ${song.bpm} BPM`;
  resultsGradeEl.textContent = grade;
  resScoreEl.textContent = stats.score.toLocaleString();
  resAccuracyEl.textContent = `${accuracy.toFixed(1)}%`;
  resPhrasesEl.textContent = String(stats.phrasesCaptured);
  resChainEl.textContent = `${stats.maxPhraseChain}×`;

  const rows: Array<[string, string]> = [
    ['Perfect Hits', String(stats.perfects)],
    ['Great Hits', String(stats.greats)],
    ['Good Hits', String(stats.goods)],
    ['Misses', String(stats.misses)],
    ['Max Note Streak', String(stats.maxStreak)],
    ['Peak Simultaneous Stems', `${stats.peakActiveStems} / 6`],
    ['Freestyle Solo Bonus', `+${stats.freestyleBonus.toLocaleString()}`],
    ['Timing Tendency', `${stats.earlyCount} Early / ${stats.lateCount} Late`],
  ];

  resultsTableBody.innerHTML = rows
    .map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`)
    .join('');

  if (!resultsDialog.open) resultsDialog.showModal();
}

// ==================== WIRE EVENTS & LIFECYCLE ====================

btnLaunch.addEventListener('click', () => {
  void game.startGame();
});

btnPause.addEventListener('click', () => game.pauseGame());
hudPowerupBtn.addEventListener('click', () => game.activatePowerUp());

btnTouchToggle.addEventListener('click', () => {
  const currentlyVisible = computeTouchDeckVisible();
  settings = {
    ...settings,
    touchControls: currentlyVisible ? 'off' : 'always',
  };
  applySettingsChange();
  announce(currentlyVisible ? 'On-screen touch controls hidden.' : 'On-screen touch controls enabled.');
});

// Auto-reveal touch controls on first touch tap when in 'auto' mode (supports hybrid laptops & tablets)
window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.pointerType === 'touch' && !detectedTouchPointer) {
      detectedTouchPointer = true;
      updateTouchDeckVisibility();
    }
  },
  { passive: true }
);

document.getElementById('btn-resume')!.addEventListener('click', () => {
  void game.resumeGame();
});
document.getElementById('btn-restart')!.addEventListener('click', () => {
  void closeDialogSmoothly(pauseDialog);
  void game.startGame();
});
document.getElementById('btn-exit-title')!.addEventListener('click', () => {
  void closeDialogSmoothly(pauseDialog);
  game.returnToTitle();
});

document.getElementById('btn-results-replay')!.addEventListener('click', () => {
  void closeDialogSmoothly(resultsDialog);
  void game.startGame();
});
document.getElementById('btn-results-menu')!.addEventListener('click', () => {
  void closeDialogSmoothly(resultsDialog);
  game.returnToTitle();
});

// Multi-touch pointer binding helper with pressed-state tracking + keyboard click support
function bindMultiTouchButton(btn: HTMLButtonElement, onTrigger: () => void): void {
  const activePointers = new Set<number>();
  let lastPointerTriggerMs = 0;

  const releasePointer = (pointerId: number) => {
    activePointers.delete(pointerId);
    if (activePointers.size === 0) {
      btn.dataset.pressed = 'false';
    }
  };

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    activePointers.add(e.pointerId);
    btn.dataset.pressed = 'true';
    lastPointerTriggerMs = performance.now();
    onTrigger();
  });

  btn.addEventListener('pointerup', (e) => releasePointer(e.pointerId));
  btn.addEventListener('pointercancel', (e) => releasePointer(e.pointerId));
  btn.addEventListener('pointerleave', (e) => releasePointer(e.pointerId));

  // Allow keyboard Enter/Space activation without double-firing on pointer taps
  btn.addEventListener('click', () => {
    if (performance.now() - lastPointerTriggerMs < 350) return;
    onTrigger();
  });
}

document.querySelectorAll<HTMLButtonElement>('.touch-lane').forEach((btn) => {
  const lane = Number(btn.dataset.lane) as 0 | 1 | 2;
  bindMultiTouchButton(btn, () => game.handleLaneInput(lane));
});

document.querySelectorAll<HTMLButtonElement>('.touch-shift').forEach((btn) => {
  const dir: -1 | 1 = btn.dataset.action === 'track-left' ? -1 : 1;
  bindMultiTouchButton(btn, () => game.switchTrack(dir));
});

bindMultiTouchButton(touchPowerupBtn, () => game.activatePowerUp());

// Direct 3D highway swipe gestures: horizontal swipe switches tracks, upward swipe activates Power-Up
const activeSwipes = new Map<number, { startX: number; startY: number; lastShiftX: number; boostFired: boolean }>();

stageContainer.addEventListener('pointerdown', (e) => {
  if (game.getPhase() !== 'playing') return;
  if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
  activeSwipes.set(e.pointerId, {
    startX: e.clientX,
    startY: e.clientY,
    lastShiftX: e.clientX,
    boostFired: false,
  });
});

stageContainer.addEventListener('pointermove', (e) => {
  const swipe = activeSwipes.get(e.pointerId);
  if (!swipe || game.getPhase() !== 'playing') return;

  const dx = e.clientX - swipe.lastShiftX;
  const dy = e.clientY - swipe.startY;

  if (Math.abs(dx) >= 36) {
    game.switchTrack(dx > 0 ? 1 : -1);
    swipe.lastShiftX = e.clientX;
    swipe.startY = e.clientY;
  } else if (!swipe.boostFired && dy <= -54 && Math.abs(dy) > Math.abs(e.clientX - swipe.startX) * 1.4) {
    swipe.boostFired = true;
    game.activatePowerUp();
  }
});

const clearSwipe = (e: PointerEvent) => activeSwipes.delete(e.pointerId);
stageContainer.addEventListener('pointerup', clearSwipe);
stageContainer.addEventListener('pointercancel', clearSwipe);

// Settings inputs
optOffset.addEventListener('input', () => {
  settings = { ...settings, audioOffsetMs: Number(optOffset.value) };
  applySettingsChange();
});
optMasterVol.addEventListener('input', () => {
  settings = { ...settings, masterVolume: Number(optMasterVol.value) / 100 };
  applySettingsChange();
});
optSfxVol.addEventListener('input', () => {
  settings = { ...settings, sfxVolume: Number(optSfxVol.value) / 100 };
  applySettingsChange();
});
optSpeed.addEventListener('input', () => {
  settings = { ...settings, highwaySpeed: Number(optSpeed.value) / 100 };
  applySettingsChange();
});
optBloom.addEventListener('input', () => {
  settings = { ...settings, bloomIntensity: Number(optBloom.value) / 100 };
  applySettingsChange();
});
optTouchMode.addEventListener('change', () => {
  settings = { ...settings, touchControls: optTouchMode.value as TouchControlsMode };
  applySettingsChange();
});
optHaptics.addEventListener('change', () => {
  settings = { ...settings, haptics: optHaptics.checked };
  applySettingsChange();
});
optColorblind.addEventListener('change', () => {
  settings = { ...settings, colorblindMode: optColorblind.checked };
  applySettingsChange();
});
optReducedMotion.addEventListener('change', () => {
  settings = { ...settings, reducedMotion: optReducedMotion.checked };
  applySettingsChange();
});
optHighQuality.addEventListener('change', () => {
  settings = { ...settings, highQuality: optHighQuality.checked };
  applySettingsChange();
});
optTimingBar.addEventListener('change', () => {
  settings = { ...settings, showTimingBar: optTimingBar.checked };
  applySettingsChange();
});
document.getElementById('btn-reset-settings')!.addEventListener('click', () => {
  settings = getDefaultSettings();
  renderControlSchemes();
  applySettingsChange();
  announce('Settings restored to defaults.');
});

// Smooth cross-browser top-layer dialog cancel fallback (Modern Web Guidance)
[settingsDialog, guideDialog, calibrationDialog, importer.getDialog()].forEach((d) =>
  bindSmoothDialogCancel(d)
);
bindSmoothDialogCancel(pauseDialog, () => {
  void game.resumeGame();
});

// Resize handling
window.addEventListener('resize', () => {
  renderer.handleResize();
  updateTouchDeckVisibility();
});

// Efficient background processing (Modern Web Guidance):
// Pause WebGL render loop when off-screen via contentvisibilityautostatechange + visibilitychange
stageContainer.addEventListener('contentvisibilityautostatechange', (event) => {
  const skipped = (event as Event & { skipped?: boolean }).skipped;
  if (typeof skipped === 'boolean') {
    game.setRenderPaused(skipped);
  }
});

if (!('contentVisibility' in document.documentElement.style)) {
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      game.setRenderPaused(!entry.isIntersecting);
    }
  });
  io.observe(stageContainer);
}

document.addEventListener('visibilitychange', () => {
  game.setRenderPaused(document.hidden);
});

// Initial UI hydration
buildStemRadar();
renderSongSelector();
renderSelectedDetail();
renderDifficultySelector();
renderControlSchemes();
syncSettingsUi();
