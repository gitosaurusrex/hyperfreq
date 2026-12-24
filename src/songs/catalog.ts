import {
  ChartNote,
  Difficulty,
  MusicalEvent,
  PhraseInfo,
  PowerUpType,
  SongChart,
  SongDefinition,
  SongSection,
  STEMS,
  StemId,
} from '../types';

const POWERUP_ROTATION: PowerUpType[] = ['autocatcher', 'overdrive', 'sedation', 'resonance'];

function makeEvent(
  step: number,
  durationSteps: number,
  midi: number[],
  velocity: number,
  lane: 0 | 1 | 2,
  timbre?: MusicalEvent['timbre']
): MusicalEvent {
  return { step, durationSteps, midi, velocity, lane, timbre };
}

/**
 * Song 1: NEON SYNAPSE — 124 BPM · Electro-Synthwave · C Minor
 * Lush analog synthwave groove with driving four-on-the-floor kick, pulsing octave bass,
 * shimmering arps, wide supersaw chords, soaring lead hook, and airy formant vocal chops.
 */
function buildNeonSynapse(): SongDefinition {
  const bpm = 124;
  const totalBars = 64; // 32 two-bar phrases (~2:04)
  const sections: SongSection[] = [
    { name: 'SIGNAL INIT', startBar: 0, bars: 8, energy: 0.4 },
    { name: 'PULSE DRIVE', startBar: 8, bars: 12, energy: 0.68 },
    { name: 'SYNAPSE DROP', startBar: 20, bars: 12, energy: 0.92 },
    { name: 'FREESTYLE BREAK', startBar: 32, bars: 8, energy: 0.55, isFreestyle: true },
    { name: 'HYPER RESONANCE', startBar: 40, bars: 16, energy: 1.0 },
    { name: 'SIGNAL FADE', startBar: 56, bars: 8, energy: 0.45 },
  ];
  const freestyleBars = [32, 33, 34, 35, 36, 37, 38, 39];

  // C minor progression: Cm (C3) -> Ab (Ab2) -> Eb (Eb3) -> Bb (Bb2) (4 bars per cycle)
  const bassRoots = [36, 32, 39, 34]; // C2, Ab1, Eb2, Bb1
  const chords = [
    [60, 63, 67], // Cm
    [56, 60, 63], // Ab
    [63, 67, 70], // Eb
    [58, 62, 65], // Bb
  ];
  const arpPatterns = [
    [72, 75, 79, 84, 79, 75, 72, 75],
    [68, 72, 75, 80, 75, 72, 68, 72],
    [75, 79, 82, 87, 82, 79, 75, 79],
    [70, 74, 77, 82, 77, 74, 70, 74],
  ];
  const leadRiffA: Array<[number, number, number, 0 | 1 | 2]> = [
    [0, 3, 79, 1],
    [3, 3, 75, 0],
    [6, 2, 72, 0],
    [8, 4, 74, 1],
    [12, 2, 75, 2],
    [14, 2, 79, 2],
  ];
  const leadRiffB: Array<[number, number, number, 0 | 1 | 2]> = [
    [0, 3, 84, 2],
    [3, 3, 82, 1],
    [6, 2, 79, 1],
    [8, 2, 75, 0],
    [10, 2, 79, 1],
    [12, 4, 82, 2],
  ];

  const stemEvents: Record<StemId, MusicalEvent[]> = {
    drums: [],
    bass: [],
    synth: [],
    lead: [],
    arp: [],
    vox: [],
  };

  for (let bar = 0; bar < totalBars; bar++) {
    const baseStep = bar * 16;
    const progIdx = Math.floor(bar / 2) % 4;
    const root = bassRoots[progIdx];
    const chord = chords[progIdx];
    const arpSeq = arpPatterns[progIdx];
    const isIntro = bar < 8;
    const isBreak = bar >= 32 && bar < 40;
    const isOutro = bar >= 56;
    const isDrop = (bar >= 20 && bar < 32) || (bar >= 40 && bar < 56);

    // DRUMS
    if (!isBreak) {
      for (const s of [0, 4, 8, 12]) {
        stemEvents.drums.push(makeEvent(baseStep + s, 2, [36], 0.95, 0, 'kick'));
      }
      if (!isIntro || bar >= 4) {
        stemEvents.drums.push(makeEvent(baseStep + 4, 2, [38], 0.85, 1, 'snare'));
        stemEvents.drums.push(makeEvent(baseStep + 12, 2, [38], 0.9, 1, 'snare'));
      }
      if (isDrop || (!isIntro && !isOutro)) {
        for (const s of [2, 6, 10, 14]) {
          stemEvents.drums.push(makeEvent(baseStep + s, 1, [46], 0.52, 2, 'ohh'));
        }
        if (isDrop) {
          stemEvents.drums.push(makeEvent(baseStep + 14, 1, [39], 0.65, 2, 'clap'));
        }
      }
    } else {
      // Soft half-time pulse in breakdown
      stemEvents.drums.push(makeEvent(baseStep + 0, 2, [36], 0.6, 0, 'kick'));
      stemEvents.drums.push(makeEvent(baseStep + 8, 2, [39], 0.55, 2, 'clap'));
    }

    // BASS (octave synthwave pump)
    if (bar >= 4 && !isBreak) {
      const bassSteps = isDrop ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 4, 6, 8, 12, 14];
      for (let i = 0; i < bassSteps.length; i++) {
        const s = bassSteps[i];
        const oct = s % 4 === 2 ? 12 : 0;
        const lane: 0 | 1 | 2 = oct > 0 ? 2 : s % 8 === 0 ? 0 : 1;
        stemEvents.bass.push(makeEvent(baseStep + s, 2, [root + oct], 0.85, lane, 'acid'));
      }
    }

    // SYNTH (chords & stabs)
    if (bar >= 8 || bar < 4) {
      if (isDrop) {
        stemEvents.synth.push(makeEvent(baseStep + 0, 3, chord, 0.78, 0, 'stab'));
        stemEvents.synth.push(makeEvent(baseStep + 6, 2, chord, 0.72, 1, 'stab'));
        stemEvents.synth.push(makeEvent(baseStep + 10, 2, chord.map((n) => n + 12), 0.75, 2, 'stab'));
        stemEvents.synth.push(makeEvent(baseStep + 14, 2, chord, 0.7, 1, 'stab'));
      } else {
        stemEvents.synth.push(makeEvent(baseStep + 0, 6, chord, 0.72, 0, 'pad'));
        stemEvents.synth.push(makeEvent(baseStep + 8, 6, chord, 0.68, 2, 'pad'));
      }
    }

    // LEAD
    if ((bar >= 12 && bar < 32) || (bar >= 40 && bar < 58)) {
      const riff = bar % 2 === 0 ? leadRiffA : leadRiffB;
      const shift = progIdx === 1 ? -4 : progIdx === 2 ? 3 : progIdx === 3 ? -2 : 0;
      for (const [s, dur, note, lane] of riff) {
        stemEvents.lead.push(makeEvent(baseStep + s, dur, [note + shift], 0.82, lane, 'lead'));
      }
    }

    // ARP
    if (bar >= 8 && !isOutro) {
      const stepStride = isDrop ? 2 : 4;
      for (let s = 0; s < 16; s += stepStride) {
        const idx = Math.floor(s / 2) % arpSeq.length;
        const lane = (idx % 3) as 0 | 1 | 2;
        stemEvents.arp.push(makeEvent(baseStep + s, 2, [arpSeq[idx]], 0.64, lane, 'arp'));
      }
    }

    // VOX (formant chops)
    if ((bar >= 16 && bar < 32) || (bar >= 40 && bar < 56)) {
      const voxNotes = [chord[2] + 12, chord[1] + 12, chord[0] + 12];
      stemEvents.vox.push(makeEvent(baseStep + 0, 4, [voxNotes[0]], 0.75, 2, 'vox'));
      stemEvents.vox.push(makeEvent(baseStep + 6, 4, [voxNotes[1]], 0.7, 1, 'vox'));
      if (bar % 2 === 1) {
        stemEvents.vox.push(makeEvent(baseStep + 12, 4, [voxNotes[2]], 0.78, 0, 'vox'));
      }
    }
  }

  return {
    id: 'neon-synapse',
    title: 'NEON SYNAPSE',
    artist: 'HYPERFREQ LABS',
    genre: 'Electro-Synthwave',
    bpm,
    keyName: 'C Minor',
    rootMidi: 60,
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    totalBars,
    accentHex: '#00e5ff',
    secondaryHex: '#ff5ee0',
    difficultyRating: 2,
    description:
      'Classic Amplitude highway groove. Pulsing octave basslines, gleaming synthwave arps, and wide vocal chops.',
    sections,
    stemEvents,
    freestyleBars,
  };
}

/**
 * Song 2: ZERO-G VELOCITY — 136 BPM · Liquid Breakbeat / Future D&B · F Minor
 * Syncopated breakbeat drums, rolling reese bass, crisp electric piano chords, soaring lead, hyper arps.
 */
function buildZeroGVelocity(): SongDefinition {
  const bpm = 136;
  const totalBars = 68;
  const sections: SongSection[] = [
    { name: 'ORBITAL LIFT', startBar: 0, bars: 8, energy: 0.45 },
    { name: 'BREAKBEAT LOCK', startBar: 8, bars: 16, energy: 0.75 },
    { name: 'VELOCITY SURGE', startBar: 24, bars: 12, energy: 0.95 },
    { name: 'ZERO-G FREESTYLE', startBar: 36, bars: 8, energy: 0.55, isFreestyle: true },
    { name: 'TERMINAL MACH', startBar: 44, bars: 16, energy: 1.0 },
    { name: 'DESCENT', startBar: 60, bars: 8, energy: 0.42 },
  ];
  const freestyleBars = [36, 37, 38, 39, 40, 41, 42, 43];

  // Fm -> Db -> Eb -> Cm
  const bassRoots = [41, 37, 39, 36];
  const chords = [
    [65, 68, 72], // Fm
    [61, 65, 68], // Db
    [63, 67, 70], // Eb
    [60, 63, 67], // Cm
  ];

  const stemEvents: Record<StemId, MusicalEvent[]> = {
    drums: [],
    bass: [],
    synth: [],
    lead: [],
    arp: [],
    vox: [],
  };

  for (let bar = 0; bar < totalBars; bar++) {
    const baseStep = bar * 16;
    const progIdx = Math.floor(bar / 2) % 4;
    const root = bassRoots[progIdx];
    const chord = chords[progIdx];
    const isBreak = bar >= 36 && bar < 44;
    const isDrop = (bar >= 24 && bar < 36) || (bar >= 44 && bar < 60);

    // DRUMS (syncopated breakbeat: Kick on 0, 10; Snare on 4, 12; ghost hats)
    if (!isBreak) {
      stemEvents.drums.push(makeEvent(baseStep + 0, 2, [36], 0.98, 0, 'kick'));
      stemEvents.drums.push(makeEvent(baseStep + 4, 2, [38], 0.92, 1, 'snare'));
      stemEvents.drums.push(makeEvent(baseStep + 10, 2, [36], 0.9, 0, 'kick'));
      stemEvents.drums.push(makeEvent(baseStep + 12, 2, [38], 0.92, 1, 'snare'));
      if (bar >= 4) {
        for (const s of [2, 6, 8, 14]) {
          stemEvents.drums.push(makeEvent(baseStep + s, 1, [42], 0.56, 2, 'chh'));
        }
        if (isDrop && bar % 2 === 1) {
          stemEvents.drums.push(makeEvent(baseStep + 15, 1, [38], 0.72, 1, 'snare'));
        }
      }
    } else {
      stemEvents.drums.push(makeEvent(baseStep + 0, 2, [36], 0.55, 0, 'kick'));
      stemEvents.drums.push(makeEvent(baseStep + 12, 2, [39], 0.5, 2, 'clap'));
    }

    // BASS (rolling syncopated sub + reese)
    if (bar >= 4 && !isBreak) {
      stemEvents.bass.push(makeEvent(baseStep + 0, 4, [root], 0.92, 0, 'sub'));
      stemEvents.bass.push(makeEvent(baseStep + 6, 2, [root + 7], 0.78, 1, 'acid'));
      stemEvents.bass.push(makeEvent(baseStep + 10, 3, [root + 12], 0.85, 2, 'acid'));
      if (isDrop) {
        stemEvents.bass.push(makeEvent(baseStep + 14, 2, [root + 5], 0.8, 1, 'acid'));
      }
    }

    // SYNTH (syncopated liquid stabs)
    if (bar >= 8 || bar < 4) {
      stemEvents.synth.push(makeEvent(baseStep + 0, 4, chord, 0.74, 0, 'stab'));
      stemEvents.synth.push(makeEvent(baseStep + 6, 3, chord, 0.68, 1, 'stab'));
      stemEvents.synth.push(makeEvent(baseStep + 12, 3, chord.map((n) => n + 12), 0.72, 2, 'stab'));
    }

    // LEAD (kinetic melodic call & response)
    if ((bar >= 12 && bar < 36) || (bar >= 44 && bar < 62)) {
      const motif: Array<[number, number, number, 0 | 1 | 2]> =
        bar % 2 === 0
          ? [
              [0, 2, chord[2] + 12, 2],
              [3, 2, chord[1] + 12, 1],
              [6, 2, chord[0] + 12, 0],
              [10, 2, chord[1] + 12, 1],
              [12, 3, chord[2] + 12, 2],
            ]
          : [
              [0, 3, chord[2] + 14, 2],
              [4, 2, chord[2] + 12, 1],
              [8, 2, chord[1] + 12, 1],
              [11, 2, chord[0] + 12, 0],
              [14, 2, chord[1] + 12, 1],
            ];
      for (const [s, dur, note, lane] of motif) {
        stemEvents.lead.push(makeEvent(baseStep + s, dur, [note], 0.8, lane, 'lead'));
      }
    }

    // ARP (liquid 16th/8th cascade)
    if (bar >= 8 && bar < 60) {
      const seq = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24];
      const stride = isDrop ? 2 : 4;
      for (let s = 0; s < 16; s += stride) {
        const idx = (s / stride) % seq.length;
        stemEvents.arp.push(makeEvent(baseStep + s, 2, [seq[idx]], 0.62, (idx % 3) as 0 | 1 | 2, 'arp'));
      }
    }

    // VOX
    if ((bar >= 16 && bar < 36) || (bar >= 44 && bar < 60)) {
      stemEvents.vox.push(makeEvent(baseStep + 2, 4, [chord[2] + 12], 0.72, 2, 'vox'));
      stemEvents.vox.push(makeEvent(baseStep + 8, 4, [chord[0] + 12], 0.72, 0, 'vox'));
      if (isDrop) {
        stemEvents.vox.push(makeEvent(baseStep + 14, 2, [chord[1] + 12], 0.68, 1, 'vox'));
      }
    }
  }

  return {
    id: 'zero-g-velocity',
    title: 'ZERO-G VELOCITY',
    artist: 'KINETIX // 09',
    genre: 'Liquid Breakbeat',
    bpm,
    keyName: 'F Minor',
    rootMidi: 65,
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    totalBars,
    accentHex: '#19f59d',
    secondaryHex: '#00e5ff',
    difficultyRating: 3,
    description:
      'High-speed liquid breakbeats and rolling sub-bass. Demands brisk track jumps to keep all six stems airborne.',
    sections,
    stemEvents,
    freestyleBars,
  };
}

/**
 * Song 3: CHROME CATHEDRAL — 128 BPM · French Electro / Cyberpunk House · A Minor
 * Heavy electro-house funk, gritty slap-acid bass, orchestral synth stabs, catchy vocoder hooks.
 */
function buildChromeCathedral(): SongDefinition {
  const bpm = 128;
  const totalBars = 64;
  const sections: SongSection[] = [
    { name: 'NAVE ECHO', startBar: 0, bars: 8, energy: 0.42 },
    { name: 'CHROME GROOVE', startBar: 8, bars: 12, energy: 0.74 },
    { name: 'SPIRE CLIMAX', startBar: 20, bars: 12, energy: 0.94 },
    { name: 'SANCTUARY SOLO', startBar: 32, bars: 8, energy: 0.56, isFreestyle: true },
    { name: 'CATHEDRAL RAVE', startBar: 40, bars: 16, energy: 1.0 },
    { name: 'AFTERGLOW', startBar: 56, bars: 8, energy: 0.4 },
  ];
  const freestyleBars = [32, 33, 34, 35, 36, 37, 38, 39];

  // Am -> F -> G -> Em
  const bassRoots = [33, 29, 31, 28];
  const chords = [
    [57, 60, 64], // Am
    [53, 57, 60], // F
    [55, 59, 62], // G
    [52, 55, 59], // Em
  ];

  const stemEvents: Record<StemId, MusicalEvent[]> = {
    drums: [],
    bass: [],
    synth: [],
    lead: [],
    arp: [],
    vox: [],
  };

  for (let bar = 0; bar < totalBars; bar++) {
    const baseStep = bar * 16;
    const progIdx = Math.floor(bar / 2) % 4;
    const root = bassRoots[progIdx];
    const chord = chords[progIdx];
    const isBreak = bar >= 32 && bar < 40;
    const isDrop = (bar >= 20 && bar < 32) || (bar >= 40 && bar < 56);

    // DRUMS (French electro punch)
    if (!isBreak) {
      for (const s of [0, 4, 8, 12]) {
        stemEvents.drums.push(makeEvent(baseStep + s, 2, [36], 0.98, 0, 'kick'));
      }
      stemEvents.drums.push(makeEvent(baseStep + 4, 2, [39], 0.88, 1, 'clap'));
      stemEvents.drums.push(makeEvent(baseStep + 12, 2, [39], 0.92, 1, 'clap'));
      if (bar >= 6) {
        for (const s of [2, 6, 10, 14]) {
          stemEvents.drums.push(makeEvent(baseStep + s, 1, [46], 0.58, 2, 'ohh'));
        }
        if (isDrop) {
          stemEvents.drums.push(makeEvent(baseStep + 7, 1, [38], 0.72, 1, 'snare'));
          stemEvents.drums.push(makeEvent(baseStep + 15, 1, [42], 0.65, 2, 'chh'));
        }
      }
    } else {
      stemEvents.drums.push(makeEvent(baseStep + 0, 2, [36], 0.55, 0, 'kick'));
      stemEvents.drums.push(makeEvent(baseStep + 8, 2, [39], 0.55, 1, 'clap'));
    }

    // BASS (funky slap-electro syncopation)
    if (bar >= 4 && !isBreak) {
      const pattern: Array<[number, number, 0 | 1 | 2]> = [
        [0, 0, 0],
        [3, 12, 2],
        [6, 0, 0],
        [8, 7, 1],
        [11, 12, 2],
        [14, 10, 1],
      ];
      for (const [s, offset, lane] of pattern) {
        stemEvents.bass.push(makeEvent(baseStep + s, 2, [root + offset + 12], 0.88, lane, 'acid'));
      }
    }

    // SYNTH (disco-cyber stabs)
    if (bar >= 8 || bar < 4) {
      const stabSteps = isDrop ? [0, 3, 6, 10, 12, 14] : [0, 6, 12];
      stabSteps.forEach((s, i) => {
        stemEvents.synth.push(
          makeEvent(baseStep + s, 2, chord.map((n) => n + (i % 2 === 1 ? 12 : 0)), 0.78, (i % 3) as 0 | 1 | 2, 'stab')
        );
      });
    }

    // LEAD (angular Justice-style synth riff)
    if ((bar >= 12 && bar < 32) || (bar >= 40 && bar < 58)) {
      const riff: Array<[number, number, number, 0 | 1 | 2]> = [
        [0, 2, chord[0] + 24, 0],
        [2, 2, chord[1] + 24, 1],
        [4, 2, chord[2] + 24, 2],
        [7, 2, chord[1] + 24, 1],
        [10, 2, chord[2] + 24, 2],
        [12, 3, chord[0] + 24, 0],
      ];
      for (const [s, dur, note, lane] of riff) {
        stemEvents.lead.push(makeEvent(baseStep + s, dur, [note], 0.84, lane, 'lead'));
      }
    }

    // ARP
    if (bar >= 8 && bar < 56) {
      const seq = [chord[2] + 12, chord[1] + 12, chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24];
      for (let s = 0; s < 16; s += isDrop ? 2 : 4) {
        const idx = (s / 2) % seq.length;
        stemEvents.arp.push(makeEvent(baseStep + s, 2, [seq[idx]], 0.62, (idx % 3) as 0 | 1 | 2, 'arp'));
      }
    }

    // VOX (vocoder choir hits)
    if ((bar >= 16 && bar < 32) || (bar >= 40 && bar < 56)) {
      stemEvents.vox.push(makeEvent(baseStep + 0, 3, [chord[0] + 12, chord[2] + 12], 0.76, 0, 'vox'));
      stemEvents.vox.push(makeEvent(baseStep + 4, 3, [chord[1] + 12, chord[0] + 24], 0.74, 1, 'vox'));
      stemEvents.vox.push(makeEvent(baseStep + 10, 4, [chord[2] + 12, chord[1] + 24], 0.78, 2, 'vox'));
    }
  }

  return {
    id: 'chrome-cathedral',
    title: 'CHROME CATHEDRAL',
    artist: 'SAINT VOLT',
    genre: 'Cyberpunk Electro',
    bpm,
    keyName: 'A Minor',
    rootMidi: 57,
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    totalBars,
    accentHex: '#b84dff',
    secondaryHex: '#ffb020',
    difficultyRating: 4,
    description:
      'Razor-sharp French electro funk with slap-acid bass riffs, cathedral choir stabs, and interlocking syncopation.',
    sections,
    stemEvents,
    freestyleBars,
  };
}

/**
 * Song 4: HYPERNOVA OVERDRIVE — 148 BPM · Psy-Trance / Neuro Boss Track · D Minor
 * Relentless galloping 16th psy-bass, blinding laser arps, dramatic climax drops. The ultimate Amplitude test.
 */
function buildHypernovaOverdrive(): SongDefinition {
  const bpm = 148;
  const totalBars = 72;
  const sections: SongSection[] = [
    { name: 'IGNITION', startBar: 0, bars: 8, energy: 0.55 },
    { name: 'WARP CORRIDOR', startBar: 8, bars: 16, energy: 0.82 },
    { name: 'SUPERNOVA I', startBar: 24, bars: 12, energy: 0.98 },
    { name: 'EVENT HORIZON SOLO', startBar: 36, bars: 8, energy: 0.6, isFreestyle: true },
    { name: 'OVERDRIVE FINALE', startBar: 44, bars: 20, energy: 1.0 },
    { name: 'SINGULARITY', startBar: 64, bars: 8, energy: 0.48 },
  ];
  const freestyleBars = [36, 37, 38, 39, 40, 41, 42, 43];

  // Dm -> Bb -> C -> A (harmonic minor tension!)
  const bassRoots = [38, 34, 36, 33];
  const chords = [
    [62, 65, 69], // Dm
    [58, 62, 65], // Bb
    [60, 64, 67], // C
    [57, 61, 64], // A major (V harmonic minor!)
  ];

  const stemEvents: Record<StemId, MusicalEvent[]> = {
    drums: [],
    bass: [],
    synth: [],
    lead: [],
    arp: [],
    vox: [],
  };

  for (let bar = 0; bar < totalBars; bar++) {
    const baseStep = bar * 16;
    const progIdx = Math.floor(bar / 2) % 4;
    const root = bassRoots[progIdx];
    const chord = chords[progIdx];
    const isBreak = bar >= 36 && bar < 44;
    const isDrop = (bar >= 24 && bar < 36) || (bar >= 44 && bar < 64);

    // DRUMS (relentless 148 BPM four-on-the-floor + snare rolls)
    if (!isBreak) {
      for (const s of [0, 4, 8, 12]) {
        stemEvents.drums.push(makeEvent(baseStep + s, 2, [36], 1.0, 0, 'kick'));
      }
      for (const s of [2, 6, 10, 14]) {
        stemEvents.drums.push(makeEvent(baseStep + s, 1, [46], 0.62, 2, 'ohh'));
      }
      if (bar >= 4) {
        stemEvents.drums.push(makeEvent(baseStep + 4, 2, [38], 0.9, 1, 'snare'));
        stemEvents.drums.push(makeEvent(baseStep + 12, 2, [38], 0.94, 1, 'snare'));
      }
      if (isDrop && bar % 4 === 3) {
        for (const s of [12, 13, 14, 15]) {
          stemEvents.drums.push(makeEvent(baseStep + s, 1, [38], 0.85, (s % 3) as 0 | 1 | 2, 'snare'));
        }
      }
    } else {
      stemEvents.drums.push(makeEvent(baseStep + 0, 2, [36], 0.6, 0, 'kick'));
      stemEvents.drums.push(makeEvent(baseStep + 8, 2, [39], 0.6, 2, 'clap'));
    }

    // BASS (galloping psy-trance triplets/16ths)
    if (bar >= 4 && !isBreak) {
      const gallop = isDrop ? [1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15] : [2, 3, 6, 7, 10, 11, 14, 15];
      gallop.forEach((s, idx) => {
        const oct = s % 4 === 3 ? 12 : 0;
        const lane = (idx % 3) as 0 | 1 | 2;
        stemEvents.bass.push(makeEvent(baseStep + s, 1, [root + oct], 0.88, lane, 'acid'));
      });
    }

    // SYNTH (anthem supersaw gated chords)
    if (bar >= 8 || bar < 4) {
      const gateSteps = isDrop ? [0, 3, 6, 8, 11, 14] : [0, 4, 8, 12];
      gateSteps.forEach((s, i) => {
        stemEvents.synth.push(makeEvent(baseStep + s, 2, chord, 0.8, (i % 3) as 0 | 1 | 2, 'stab'));
      });
    }

    // LEAD (soaring boss-battle melody)
    if ((bar >= 12 && bar < 36) || (bar >= 44 && bar < 66)) {
      const notes = [chord[2] + 12, chord[1] + 12, chord[0] + 24, chord[2] + 12, chord[1] + 12, chord[0] + 12];
      const steps = [0, 2, 4, 8, 10, 12];
      steps.forEach((s, i) => {
        stemEvents.lead.push(makeEvent(baseStep + s, 2, [notes[i]], 0.86, (i % 3) as 0 | 1 | 2, 'lead'));
      });
    }

    // ARP (blinding psy-laser arpeggios)
    if (bar >= 8 && bar < 64) {
      const seq = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[0] + 24, chord[2] + 12, chord[1] + 12];
      for (let s = 0; s < 16; s += isDrop ? 2 : 4) {
        const idx = (s / 2) % seq.length;
        stemEvents.arp.push(makeEvent(baseStep + s, 1, [seq[idx]], 0.66, (idx % 3) as 0 | 1 | 2, 'arp'));
      }
    }

    // VOX (dramatic operatic synth choir)
    if ((bar >= 16 && bar < 36) || (bar >= 44 && bar < 64)) {
      stemEvents.vox.push(makeEvent(baseStep + 0, 4, [chord[0] + 12, chord[2] + 12], 0.8, 0, 'vox'));
      stemEvents.vox.push(makeEvent(baseStep + 6, 4, [chord[1] + 12, chord[0] + 24], 0.78, 2, 'vox'));
      stemEvents.vox.push(makeEvent(baseStep + 12, 4, [chord[2] + 12], 0.82, 1, 'vox'));
    }
  }

  return {
    id: 'hypernova-overdrive',
    title: 'HYPERNOVA OVERDRIVE',
    artist: 'ASTRAL NEURO',
    genre: 'Psy-Trance / Boss',
    bpm,
    keyName: 'D Harmonic Minor',
    rootMidi: 62,
    scaleIntervals: [0, 2, 3, 5, 7, 8, 11],
    totalBars,
    accentHex: '#ff3b6b',
    secondaryHex: '#ffb020',
    difficultyRating: 5,
    description:
      '148 BPM harmonic-minor assault. Galloping psy-bass, gated supersaws, and blazing laser arps for rhythm masters.',
    sections,
    stemEvents,
    freestyleBars,
  };
}

export const SONG_CATALOG: readonly SongDefinition[] = [
  buildNeonSynapse(),
  buildZeroGVelocity(),
  buildChromeCathedral(),
  buildHypernovaOverdrive(),
];

const customSongs: SongDefinition[] = [];

export function getAllSongs(): SongDefinition[] {
  return [...customSongs, ...SONG_CATALOG];
}

export function addCustomSong(song: SongDefinition): void {
  const existingIdx = customSongs.findIndex((s) => s.id === song.id);
  if (existingIdx >= 0) {
    customSongs[existingIdx] = song;
  } else {
    customSongs.unshift(song);
  }
}

export function removeCustomSong(songId: string): boolean {
  const idx = customSongs.findIndex((s) => s.id === songId);
  if (idx >= 0) {
    customSongs.splice(idx, 1);
    return true;
  }
  return false;
}

export function findSongById(songId: string): SongDefinition | undefined {
  return customSongs.find((s) => s.id === songId) ?? SONG_CATALOG.find((s) => s.id === songId);
}

/**
 * Generates a playable Amplitude-style SongChart from a SongDefinition and Difficulty.
 * Groups notes into 2-bar (8-beat) capturable phrases per track, with deterministic
 * thinning per difficulty and strategic Power-Up phrases.
 */
export function buildSongChart(song: SongDefinition, difficulty: Difficulty): SongChart {
  const secPerBeat = 60 / song.bpm;
  const secPerStep = secPerBeat / 4; // 16th note
  const totalPhrases = Math.floor(song.totalBars / 2);
  const offsetSec = song.importedAudio?.downbeatOffsetSec ?? 0;
  const durationSec = song.importedAudio
    ? Math.max(song.importedAudio.durationSec, song.totalBars * 4 * secPerBeat + offsetSec)
    : song.totalBars * 4 * secPerBeat;

  const notes: ChartNote[] = [];
  const phrases: PhraseInfo[][] = Array.from({ length: 6 }, () => []);
  let nextNoteId = 1;

  // Min step spacing between playable chart notes per difficulty
  const minStepGap: Record<Difficulty, number> = {
    chill: 4, // quarter notes max
    flow: 2, // eighth notes
    hyper: 2, // dense eighths + syncopation
    overdrive: 1, // full 16ths
  };
  const maxNotesPerPhrase: Record<Difficulty, number> = {
    chill: 6,
    flow: 10,
    hyper: 14,
    overdrive: 24,
  };

  const freestyleSet = new Set(song.freestyleBars);

  // Initialize phrase buckets for every track
  for (let t = 0; t < 6; t++) {
    for (let p = 0; p < totalPhrases; p++) {
      const startBar = p * 2;
      const startBeat = startBar * 4;
      const endBeat = startBeat + 8;
      const isFreestyle = freestyleSet.has(startBar);
      // Place power-up phrases roughly every 4 phrases on rotating tracks (outside freestyle & bar 0)
      const isPowerUp = !isFreestyle && p >= 2 && p < totalPhrases - 1 && (p + t) % 5 === 0 && t === (p % 6);
      const powerUpType = isPowerUp ? POWERUP_ROTATION[(p + t) % POWERUP_ROTATION.length] : undefined;

      phrases[t].push({
        trackIndex: t,
        phraseIndex: p,
        startBeat,
        endBeat,
        startSec: startBeat * secPerBeat + offsetSec,
        endSec: endBeat * secPerBeat + offsetSec,
        noteIds: [],
        isPowerUp,
        powerUpType,
        isFreestyle,
        captured: false,
        failed: false,
      });
    }
  }

  for (let t = 0; t < STEMS.length; t++) {
    const stemId = STEMS[t].id;
    const rawEvents = [...song.stemEvents[stemId]].sort((a, b) => a.step - b.step);

    // Group events by 2-bar phrase (32 steps per phrase)
    const byPhrase = new Map<number, MusicalEvent[]>();
    for (const ev of rawEvents) {
      const phraseIndex = Math.floor(ev.step / 32);
      if (phraseIndex < 0 || phraseIndex >= totalPhrases) continue;
      if (!byPhrase.has(phraseIndex)) byPhrase.set(phraseIndex, []);
      byPhrase.get(phraseIndex)!.push(ev);
    }

    for (let p = 0; p < totalPhrases; p++) {
      const phrase = phrases[t][p];
      if (phrase.isFreestyle) continue; // Freestyle sections are open synth jam zones!

      const evs = byPhrase.get(p);
      if (!evs || evs.length === 0) continue;

      // Deduplicate same-step hits (keep highest velocity) and enforce difficulty spacing
      const chosen: MusicalEvent[] = [];
      let lastStep = -999;
      const gap = minStepGap[difficulty];
      const cap = maxNotesPerPhrase[difficulty];

      for (const ev of evs) {
        if (ev.step === lastStep) continue;
        // On chill/flow, prefer on-beat or strong syncopation
        if (difficulty === 'chill' && ev.step % 4 !== 0 && chosen.length > 0) continue;
        if (ev.step - lastStep < gap) continue;
        chosen.push(ev);
        lastStep = ev.step;
        if (chosen.length >= cap) break;
      }

      // Ensure at least 2 notes if events exist so a phrase is meaningful
      if (chosen.length === 0 && evs.length > 0) {
        chosen.push(evs[0]);
      }

      for (const ev of chosen) {
        const beat = ev.step / 4;
        const timeSec = ev.step * secPerStep + offsetSec;
        const isHold = ev.durationSteps >= 4 && difficulty !== 'chill' && stemId !== 'drums';
        const durationSec = isHold ? Math.min(ev.durationSteps * secPerStep * 0.8, secPerBeat * 1.5) : 0;

        const note: ChartNote = {
          id: nextNoteId++,
          trackIndex: t,
          lane: ev.lane,
          phraseIndex: p,
          beat,
          timeSec,
          durationSec,
          isHold,
          isPowerUp: phrase.isPowerUp,
          powerUpType: phrase.powerUpType,
          hit: false,
          missed: false,
          holdCompleted: !isHold,
        };
        notes.push(note);
        phrase.noteIds.push(note.id);
      }

      // Clear power-up flag if phrase ended up empty
      if (phrase.noteIds.length === 0) {
        phrase.isPowerUp = false;
        phrase.powerUpType = undefined;
      }
    }
  }

  notes.sort((a, b) => a.timeSec - b.timeSec || a.trackIndex - b.trackIndex || a.lane - b.lane);

  return {
    song,
    difficulty,
    notes,
    phrases,
    totalPhrases,
    durationSec,
  };
}
