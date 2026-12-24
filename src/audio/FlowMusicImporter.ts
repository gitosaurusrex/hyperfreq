import {
  ImportedSongAudio,
  MusicalEvent,
  SongDefinition,
  SongSection,
  STEMS,
  StemId,
} from '../types';

export interface DecodedAudioEntry {
  id: string;
  fileName: string;
  buffer: AudioBuffer;
  assignedStem: StemId;
}

export interface ImportAnalysisDraft {
  id: string;
  title: string;
  artist?: string;
  genre?: string;
  description?: string;
  sourceLabel: string;
  mode: 'stems' | 'single-split';
  bpm: number;
  downbeatOffsetSec: number;
  durationSec: number;
  entries: DecodedAudioEntry[];
  masterBuffer?: AudioBuffer;
}

export interface ImportProgress {
  percent: number;
  stage: string;
}

const AUDIO_EXT_RE = /\.(wav|mp3|m4a|ogg|flac|aac|webm)$/i;

/**
 * Modern Web Guidance main-thread yield helper (uses scheduler.yield when available).
 */
async function yieldToMain(): Promise<void> {
  const win = window as unknown as { scheduler?: { yield?: () => Promise<void> } };
  if (win.scheduler?.yield) {
    await win.scheduler.yield();
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function cleanTrackTitle(rawName: string): string {
  const base = rawName
    .replace(/^.*[\\/]/, '')
    .replace(/\.(zip|wav|mp3|m4a|ogg|flac|aac|webm)$/i, '')
    .replace(/[\s_-]*(stems?|multitrack|mix|master|flow[\s_-]*music|drums?|bass|synth|lead|arp|vox|vocals?|guitar|piano|other|instrumental)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (base || 'FLOW IMPORT').slice(0, 38).toUpperCase();
}

export function guessStemFromFileName(fileName: string): StemId | null {
  const lower = fileName.toLowerCase();
  if (/(drum|kick|snare|perc|beat|hat|kit|clap|tom|cymbal)/i.test(lower)) return 'drums';
  if (/(bass|sub|808|lowend)/i.test(lower)) return 'bass';
  if (/(vox|vocal|voice|sing|choir|chorus|backing|lyric|acapella)/i.test(lower)) return 'vox';
  if (/(guitar|lead|melody|solo|horn|sax|flute|violin|riff)/i.test(lower)) return 'lead';
  if (/(arp|fx|sfx|pluck|bell|other|inst|instrumental|extra|misc|ambient)/i.test(lower)) return 'arp';
  if (/(synth|pad|chord|piano|key|organ|string|brass|harmony|rhodes)/i.test(lower)) return 'synth';
  return null;
}

function assignStemSlots(rawFiles: Array<{ fileName: string; buffer: AudioBuffer }>): DecodedAudioEntry[] {
  const allSlots: StemId[] = ['drums', 'bass', 'synth', 'lead', 'arp', 'vox'];
  const used = new Set<StemId>();
  const entries: DecodedAudioEntry[] = [];

  // Pass 1: confident filename matches
  const unassigned: Array<{ fileName: string; buffer: AudioBuffer }> = [];
  for (const item of rawFiles) {
    const guess = guessStemFromFileName(item.fileName);
    if (guess && !used.has(guess)) {
      used.add(guess);
      entries.push({
        id: `stem-${entries.length}`,
        fileName: item.fileName,
        buffer: item.buffer,
        assignedStem: guess,
      });
    } else {
      unassigned.push(item);
    }
  }

  // Pass 2: place remaining files onto unused slots (or wrap cleanly if >6 files)
  for (const item of unassigned) {
    const freeSlot = allSlots.find((s) => !used.has(s)) ?? allSlots[entries.length % allSlots.length];
    used.add(freeSlot);
    entries.push({
      id: `stem-${entries.length}`,
      fileName: item.fileName,
      buffer: item.buffer,
      assignedStem: freeSlot,
    });
  }

  // Sort by standard track order 0..5
  const order = new Map<StemId, number>(STEMS.map((s, i) => [s.id, i]));
  entries.sort((a, b) => (order.get(a.assignedStem) ?? 0) - (order.get(b.assignedStem) ?? 0));
  return entries;
}

/**
 * Extracts raw audio byte buffers from either a ZIP archive (Google Flow Music Stems ZIP)
 * or one or more individual audio files.
 */
async function extractAudioPayloads(
  files: File[],
  onProgress: (p: ImportProgress) => void
): Promise<{ titleGuess: string; sourceLabel: string; payloads: Array<{ fileName: string; bytes: ArrayBuffer }> }> {
  const payloads: Array<{ fileName: string; bytes: ArrayBuffer }> = [];
  let titleGuess = cleanTrackTitle(files[0]?.name ?? 'FLOW IMPORT');
  let sourceLabel = files.length === 1 ? files[0].name : `${files.length} audio files`;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (/\.zip$/i.test(file.name)) {
      onProgress({ percent: 8, stage: `Extracting ${file.name}…` });
      await yieldToMain();

      const zipBuf = new Uint8Array(await file.arrayBuffer());
      const { unzipSync } = await import('fflate');
      const unzipped = unzipSync(zipBuf);
      titleGuess = cleanTrackTitle(file.name);
      sourceLabel = `Flow Stems ZIP (${file.name})`;

      for (const [entryPath, data] of Object.entries(unzipped)) {
        if (entryPath.includes('__MACOSX/') || entryPath.endsWith('/')) continue;
        const baseName = entryPath.replace(/^.*[\\/]/, '');
        if (baseName.startsWith('.') || !AUDIO_EXT_RE.test(baseName)) continue;
        if (data.byteLength < 512) continue;

        const copy = new Uint8Array(data.byteLength);
        copy.set(data);
        payloads.push({ fileName: baseName, bytes: copy.buffer });
      }
    } else if (AUDIO_EXT_RE.test(file.name) || file.type.startsWith('audio/')) {
      payloads.push({ fileName: file.name, bytes: await file.arrayBuffer() });
    }
  }

  if (payloads.length === 0) {
    throw new Error('No supported audio files (.wav, .mp3, .m4a, .ogg, .flac) found in selection.');
  }

  // Cap at 6 stems (largest files first if a DAW export had 10+ tracks)
  if (payloads.length > 6) {
    payloads.sort((a, b) => b.bytes.byteLength - a.bytes.byteLength);
    payloads.length = 6;
  }

  return { titleGuess, sourceLabel, payloads };
}

/**
 * Downmixes an AudioBuffer to a mono Float32Array for fast DSP analysis.
 */
function toMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const ch0 = buffer.getChannelData(0);
  if (buffer.numberOfChannels === 1) return ch0;
  const ch1 = buffer.getChannelData(1);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = 0.5 * (ch0[i] + ch1[i]);
  }
  return out;
}

/**
 * Estimates BPM (78–174 BPM) and downbeat phase offset using energy flux autocorrelation.
 */
function estimateBpmAndOffset(buffer: AudioBuffer): { bpm: number; downbeatOffsetSec: number } {
  const mono = toMono(buffer);
  const sr = buffer.sampleRate;
  const hop = 512;
  const numFrames = Math.floor(mono.length / hop);
  if (numFrames < 60) {
    return { bpm: 120, downbeatOffsetSec: 0 };
  }

  // Compute half-wave rectified energy onset flux
  const flux = new Float32Array(numFrames);
  let prevRms = 0;
  for (let f = 0; f < numFrames; f++) {
    const start = f * hop;
    let sumSq = 0;
    for (let j = 0; j < hop; j++) {
      const s = mono[start + j];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / hop);
    flux[f] = Math.max(0, rms - prevRms);
    prevRms = rms;
  }

  // Autocorrelate over middle 45s window (skip quiet intro)
  const framesPerSec = sr / hop;
  const startFrame = Math.min(Math.floor(framesPerSec * 4), Math.floor(numFrames * 0.15));
  const endFrame = Math.min(numFrames, startFrame + Math.floor(framesPerSec * 45));
  const minLag = Math.max(12, Math.floor((framesPerSec * 60) / 176));
  const maxLag = Math.min(Math.floor(framesPerSec * 0.8), Math.floor((framesPerSec * 60) / 76));

  let bestLag = Math.round((framesPerSec * 60) / 120);
  let bestScore = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = startFrame; i < endFrame - lag; i++) {
      corr += flux[i] * flux[i + lag];
    }
    const bpmCandidate = (framesPerSec * 60) / lag;
    // Gentle Gaussian prior favoring common dance/pop/electronic tempos around 124 BPM
    const prior = 0.72 + 0.28 * Math.exp(-Math.pow((bpmCandidate - 124) / 36, 2));
    const score = corr * prior;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  let bpm = Math.round((framesPerSec * 60) / bestLag);
  if (bpm < 80) bpm *= 2;
  if (bpm > 175) bpm = Math.round(bpm / 2);
  bpm = Math.max(75, Math.min(180, bpm));

  // Estimate downbeat phase offset within [0, secPerBeat)
  const secPerBeat = 60 / bpm;
  const framesPerBeat = secPerBeat * framesPerSec;
  const phaseBins = 24;
  let bestPhase = 0;
  let bestPhaseEnergy = -1;
  for (let b = 0; b < phaseBins; b++) {
    const offsetFrames = (b / phaseBins) * framesPerBeat;
    let acc = 0;
    for (let beat = 0; beat < 64; beat++) {
      const idx = Math.round(offsetFrames + beat * framesPerBeat);
      if (idx >= numFrames) break;
      acc += flux[idx];
    }
    if (acc > bestPhaseEnergy) {
      bestPhaseEnergy = acc;
      bestPhase = b;
    }
  }

  const downbeatOffsetSec = Number(((bestPhase / phaseBins) * secPerBeat).toFixed(3));
  return { bpm, downbeatOffsetSec };
}

/**
 * Extracts 16th-note quantized MusicalEvents from a single AudioBuffer using 3-band
 * energy flux + adaptive local thresholding. Low/mid/high energy balance maps naturally
 * to Left (0), Center (1), Right (2) highway lanes!
 */
function analyzeStemBufferToEvents(
  buffer: AudioBuffer,
  stemId: StemId,
  bpm: number,
  downbeatOffsetSec: number,
  bandFilter?: { lowCutHz: number; highCutHz: number }
): MusicalEvent[] {
  const mono = toMono(buffer);
  const sr = buffer.sampleRate;
  const hop = 512;
  const numFrames = Math.floor(mono.length / hop);
  if (numFrames < 10) return [];

  // First-order IIR crossover coefficients to split low / mid / high register per frame
  const alphaLow = (2 * Math.PI * 260) / (2 * Math.PI * 260 + sr);
  const alphaHigh = (2 * Math.PI * 2200) / (2 * Math.PI * 2200 + sr);
  const alphaBandLo = bandFilter ? (2 * Math.PI * bandFilter.lowCutHz) / (2 * Math.PI * bandFilter.lowCutHz + sr) : 0;
  const alphaBandHi = bandFilter ? (2 * Math.PI * bandFilter.highCutHz) / (2 * Math.PI * bandFilter.highCutHz + sr) : 1;

  const flux = new Float32Array(numFrames);
  const laneHint = new Uint8Array(numFrames);
  const frameRms = new Float32Array(numFrames);

  let lpLow = 0;
  let lpHigh = 0;
  let bpLo = 0;
  let bpHi = 0;
  let prevEnergy = 0;

  for (let f = 0; f < numFrames; f++) {
    const base = f * hop;
    let eLow = 0;
    let eMid = 0;
    let eHigh = 0;
    let eTotal = 0;

    for (let j = 0; j < hop; j++) {
      let s = mono[base + j];

      // Optional frequency-band isolation for single-file stereo split mode
      if (bandFilter) {
        bpHi += alphaBandHi * (s - bpHi);
        bpLo += alphaBandLo * (bpHi - bpLo);
        s = bandFilter.lowCutHz > 30 ? bpHi - bpLo : bpHi;
      }

      lpLow += alphaLow * (s - lpLow);
      lpHigh += alphaHigh * (s - lpHigh);
      const low = lpLow;
      const mid = lpHigh - lpLow;
      const high = s - lpHigh;

      eLow += low * low;
      eMid += mid * mid;
      eHigh += high * high;
      eTotal += s * s;
    }

    const rms = Math.sqrt(eTotal / hop);
    frameRms[f] = rms;
    flux[f] = Math.max(0, rms - prevEnergy);
    prevEnergy = rms;

    // Determine spectral lane (0 = low/left, 1 = mid/center, 2 = high/right)
    const nLow = Math.sqrt(eLow / hop);
    const nMid = Math.sqrt(eMid / hop) * 1.15;
    const nHigh = Math.sqrt(eHigh / hop) * 1.45;
    if (nLow >= nMid && nLow >= nHigh) laneHint[f] = 0;
    else if (nMid >= nHigh) laneHint[f] = 1;
    else laneHint[f] = 2;
  }

  // Adaptive local threshold peak picking
  const win = 16;
  const secPerStep = 60 / bpm / 4;
  const stepBest = new Map<number, { strength: number; lane: 0 | 1 | 2; sustainFrames: number }>();

  // Skip near-silent stems cleanly
  let maxFlux = 0;
  for (let i = 0; i < numFrames; i++) {
    if (flux[i] > maxFlux) maxFlux = flux[i];
  }
  if (maxFlux < 0.004) return [];

  const globalFloor = maxFlux * 0.14;

  for (let f = 2; f < numFrames - 2; f++) {
    const cur = flux[f];
    if (cur < globalFloor) continue;
    // Strict local peak
    if (cur < flux[f - 1] || cur < flux[f + 1]) continue;

    let sum = 0;
    let count = 0;
    const wStart = Math.max(0, f - win);
    const wEnd = Math.min(numFrames - 1, f + win);
    for (let k = wStart; k <= wEnd; k++) {
      sum += flux[k];
      count++;
    }
    const mean = sum / Math.max(1, count);
    if (cur < mean * 1.45) continue;

    const timeSec = (f * hop) / sr - downbeatOffsetSec;
    if (timeSec < 0) continue;
    const step = Math.round(timeSec / secPerStep);

    // Measure rough sustain length for non-drum hold notes
    let sustainFrames = 1;
    if (stemId !== 'drums') {
      const thresh = frameRms[f] * 0.45;
      while (f + sustainFrames < numFrames && sustainFrames < 32 && frameRms[f + sustainFrames] > thresh) {
        sustainFrames++;
      }
    }

    const existing = stepBest.get(step);
    if (!existing || cur > existing.strength) {
      stepBest.set(step, {
        strength: cur,
        lane: laneHint[f] as 0 | 1 | 2,
        sustainFrames,
      });
    }
  }

  const events: MusicalEvent[] = [];
  const sortedSteps = Array.from(stepBest.keys()).sort((a, b) => a - b);

  // Add subtle musical lane variety if a narrow-band stem pinned every hit to the same lane
  let sameLaneRun = 0;
  let prevLane: 0 | 1 | 2 = 1;

  for (const step of sortedSteps) {
    const info = stepBest.get(step)!;
    let lane = info.lane;
    if (lane === prevLane) {
      sameLaneRun++;
      if (sameLaneRun >= 4) {
        lane = ((lane + 1 + (step % 2)) % 3) as 0 | 1 | 2;
        sameLaneRun = 0;
      }
    } else {
      sameLaneRun = 0;
    }
    prevLane = lane;

    const durSteps =
      stemId === 'drums'
        ? 1
        : Math.max(1, Math.min(6, Math.round(((info.sustainFrames * hop) / sr) / secPerStep)));

    events.push({
      step,
      durationSteps: durSteps,
      midi: [60],
      velocity: Math.min(1, 0.55 + (info.strength / maxFlux) * 0.45),
      lane,
    });
  }

  return events;
}

/**
 * Full pipeline: unzips / reads files, decodes audio with AudioContext, detects BPM & downbeat,
 * and returns an editable ImportAnalysisDraft for user preview.
 */
export async function analyzeFlowMusicFiles(
  files: File[],
  audioCtx: AudioContext,
  onProgress: (p: ImportProgress) => void
): Promise<ImportAnalysisDraft> {
  const { titleGuess, sourceLabel, payloads } = await extractAudioPayloads(files, onProgress);

  const decoded: Array<{ fileName: string; buffer: AudioBuffer }> = [];
  for (let i = 0; i < payloads.length; i++) {
    const pct = 15 + Math.round((i / payloads.length) * 55);
    onProgress({ percent: pct, stage: `Decoding ${payloads[i].fileName} (${i + 1}/${payloads.length})…` });
    await yieldToMain();

    try {
      const buffer = await audioCtx.decodeAudioData(payloads[i].bytes.slice(0));
      decoded.push({ fileName: payloads[i].fileName, buffer });
    } catch {
      // Skip unreadable files if others succeed
    }
  }

  if (decoded.length === 0) {
    throw new Error('Could not decode any audio streams. Ensure files are valid WAV, MP3, M4A, or OGG audio.');
  }

  onProgress({ percent: 76, stage: 'Detecting BPM & beat grid…' });
  await yieldToMain();

  const isMultiStem = decoded.length >= 2;
  const entries = isMultiStem
    ? assignStemSlots(decoded)
    : [
        {
          id: 'master-0',
          fileName: decoded[0].fileName,
          buffer: decoded[0].buffer,
          assignedStem: 'drums' as StemId,
        },
      ];

  // Prefer drums stem for tightest BPM detection, else first decoded buffer
  const tempoSource =
    entries.find((e) => e.assignedStem === 'drums')?.buffer ?? decoded[0].buffer;
  const { bpm, downbeatOffsetSec } = estimateBpmAndOffset(tempoSource);

  const durationSec = Math.max(...decoded.map((d) => d.buffer.duration));

  onProgress({ percent: 100, stage: 'Analysis complete!' });

  return {
    id: `flow-${Date.now()}`,
    title: titleGuess,
    sourceLabel,
    mode: isMultiStem ? 'stems' : 'single-split',
    bpm,
    downbeatOffsetSec,
    durationSec,
    entries,
    masterBuffer: isMultiStem ? undefined : decoded[0].buffer,
  };
}

const FLOW_UUID_RE =
  /(?:flowmusic\.(?:app|google)\/(?:song|clip|track)\/|clips\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

export function extractFlowMusicSongId(rawInput: string): string | null {
  const match = FLOW_UUID_RE.exec(rawInput.trim());
  return match ? match[1].toLowerCase() : null;
}

interface FlowSongApiResponse {
  id: string;
  title: string;
  artist: string;
  genre: string;
  description: string;
  durationSec: number | null;
  audioUrl: string;
  wavUrl: string | null;
  imageUrl: string | null;
  error?: string;
}

/**
 * Fetches a public Google Flow Music share link (e.g. https://www.flowmusic.app/song/<uuid>),
 * reads song metadata via /api/flow-song (with direct media.flowmusic.app CORS fallback),
 * downloads the public audio stream directly in the browser, and estimates BPM & downbeat.
 */
export async function analyzeFlowMusicUrl(
  rawUrl: string,
  audioCtx: AudioContext,
  onProgress: (p: ImportProgress) => void
): Promise<ImportAnalysisDraft> {
  const songId = extractFlowMusicSongId(rawUrl);
  if (!songId) {
    throw new Error(
      'Invalid Google Flow Music link. Paste a URL like https://www.flowmusic.app/song/<id>.'
    );
  }

  onProgress({ percent: 10, stage: 'Resolving Google Flow Music track metadata…' });
  await yieldToMain();

  let title = `FLOW ${songId.slice(0, 8).toUpperCase()}`;
  let artist = 'GOOGLE FLOW MUSIC';
  let genre = 'Google Flow Music';
  let description: string | undefined;
  let audioUrl = `https://media.flowmusic.app/clips/${songId}.m4a`;

  try {
    const metaRes = await fetch(`/api/flow-song?id=${encodeURIComponent(songId)}`);
    if (metaRes.ok) {
      const ct = metaRes.headers.get('content-type') ?? '';
      if (ct.includes('application/json')) {
        const meta = (await metaRes.json()) as FlowSongApiResponse;
        if (meta.title) title = meta.title.slice(0, 38).toUpperCase();
        if (meta.artist) artist = meta.artist.toUpperCase();
        if (meta.genre) genre = meta.genre;
        if (meta.description) description = meta.description;
        if (meta.audioUrl) audioUrl = meta.audioUrl;
      }
    } else if (metaRes.status === 404) {
      const errData = (await metaRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error ?? 'Track not found or set to Private on Google Flow Music.');
    }
  } catch (err) {
    // Re-throw explicit private/404 errors; otherwise fall back to direct CORS audio URL
    if (err instanceof Error && /private|not found/i.test(err.message)) {
      throw err;
    }
  }

  onProgress({ percent: 34, stage: `Downloading audio stream (${title})…` });
  await yieldToMain();

  const audioRes = await fetch(audioUrl, { mode: 'cors' });
  if (!audioRes.ok) {
    throw new Error(
      `Could not download public audio stream (HTTP ${audioRes.status}). Make sure the Flow Music song is set to Public, or download its Stems ZIP and drop it below.`
    );
  }

  const audioBytes = await audioRes.arrayBuffer();
  onProgress({ percent: 68, stage: 'Decoding Flow Music audio…' });
  await yieldToMain();

  let buffer: AudioBuffer;
  try {
    buffer = await audioCtx.decodeAudioData(audioBytes);
  } catch {
    throw new Error('Browser could not decode that audio stream. Try downloading WAV/MP3 stems instead.');
  }

  onProgress({ percent: 84, stage: 'Detecting BPM & beat grid…' });
  await yieldToMain();

  const { bpm, downbeatOffsetSec } = estimateBpmAndOffset(buffer);

  onProgress({ percent: 100, stage: 'Analysis complete!' });

  return {
    id: `flow-url-${songId}`,
    title,
    artist,
    genre,
    description,
    sourceLabel: `flowmusic.app/song/${songId.slice(0, 8)}…`,
    mode: 'single-split',
    bpm,
    downbeatOffsetSec,
    durationSec: buffer.duration,
    entries: [
      {
        id: 'master-0',
        fileName: `${title} (Flow Music Stream)`,
        buffer,
        assignedStem: 'drums',
      },
    ],
    masterBuffer: buffer,
  };
}

/**
 * Builds a complete playable SongDefinition + auto-charted 6-track MusicalEvents from a draft.
 * Fast enough to re-run whenever the user adjusts BPM or reassigns stem slots!
 */
export async function buildImportedSongDefinition(
  draft: ImportAnalysisDraft,
  onProgress?: (p: ImportProgress) => void
): Promise<SongDefinition> {
  const secPerBar = (60 / draft.bpm) * 4;
  // Round totalBars to an even number >= 8 (each phrase = 2 bars)
  const rawBars = Math.max(8, Math.floor((draft.durationSec - draft.downbeatOffsetSec) / secPerBar));
  const totalBars = rawBars % 2 === 0 ? rawBars : rawBars - 1;

  const stemEvents: Record<StemId, MusicalEvent[]> = {
    drums: [],
    bass: [],
    synth: [],
    lead: [],
    arp: [],
    vox: [],
  };

  const buffers: Partial<Record<StemId, AudioBuffer>> = {};
  const stemFileNames: Partial<Record<StemId, string>> = {};

  if (draft.mode === 'stems') {
    for (let i = 0; i < draft.entries.length; i++) {
      const entry = draft.entries[i];
      onProgress?.({
        percent: 20 + Math.round((i / draft.entries.length) * 75),
        stage: `Charting ${entry.assignedStem.toUpperCase()} (${entry.fileName})…`,
      });
      await yieldToMain();

      buffers[entry.assignedStem] = entry.buffer;
      stemFileNames[entry.assignedStem] = entry.fileName;
      stemEvents[entry.assignedStem] = analyzeStemBufferToEvents(
        entry.buffer,
        entry.assignedStem,
        draft.bpm,
        draft.downbeatOffsetSec
      );
    }
  } else if (draft.masterBuffer) {
    // Single stereo track -> 6 frequency-band crossover splits
    const bandSpecs: Array<{ stem: StemId; lowCutHz: number; highCutHz: number; label: string }> = [
      { stem: 'drums', lowCutHz: 20, highCutHz: 240, label: 'Kick / Sub Punch' },
      { stem: 'bass', lowCutHz: 70, highCutHz: 320, label: 'Bass Register' },
      { stem: 'synth', lowCutHz: 300, highCutHz: 1100, label: 'Warm Mids / Chords' },
      { stem: 'lead', lowCutHz: 1000, highCutHz: 3000, label: 'Lead Presence' },
      { stem: 'arp', lowCutHz: 3000, highCutHz: 9500, label: 'Highs / Hats / Arp' },
      { stem: 'vox', lowCutHz: 550, highCutHz: 2600, label: 'Vocal Formant Band' },
    ];

    for (let i = 0; i < bandSpecs.length; i++) {
      const spec = bandSpecs[i];
      onProgress?.({
        percent: 15 + Math.round((i / bandSpecs.length) * 80),
        stage: `Auto-charting ${spec.stem.toUpperCase()} (${spec.label})…`,
      });
      await yieldToMain();

      stemFileNames[spec.stem] = spec.label;
      stemEvents[spec.stem] = analyzeStemBufferToEvents(
        draft.masterBuffer,
        spec.stem,
        draft.bpm,
        draft.downbeatOffsetSec,
        { lowCutHz: spec.lowCutHz, highCutHz: spec.highCutHz }
      );
    }
  }

  // Build musical sections & place an optional 4-bar Freestyle Solo near ~55% mark if song >= 28 bars
  const freestyleBars: number[] = [];
  const sections: SongSection[] = [];
  if (totalBars >= 28) {
    const midStart = Math.floor((totalBars * 0.52) / 2) * 2;
    for (let b = midStart; b < midStart + 4; b++) freestyleBars.push(b);
    sections.push(
      { name: 'SIGNAL INTRO', startBar: 0, bars: Math.min(8, midStart), energy: 0.45 },
      { name: 'FLOW GROOVE', startBar: 8, bars: Math.max(2, midStart - 8), energy: 0.8 },
      { name: 'FREESTYLE SOLO', startBar: midStart, bars: 4, energy: 0.6, isFreestyle: true },
      { name: 'RESONANCE CLIMAX', startBar: midStart + 4, bars: Math.max(4, totalBars - (midStart + 8)), energy: 1.0 },
      { name: 'OUTRO', startBar: Math.max(midStart + 4, totalBars - 4), bars: 4, energy: 0.45 }
    );
  } else {
    sections.push(
      { name: 'FLOW INTRO', startBar: 0, bars: Math.min(4, totalBars), energy: 0.55 },
      { name: 'MAIN GROOVE', startBar: Math.min(4, totalBars), bars: Math.max(2, totalBars - 4), energy: 0.9 }
    );
  }

  const totalNotes = Object.values(stemEvents).reduce((sum, arr) => sum + arr.length, 0);
  const density = totalNotes / Math.max(1, totalBars);
  const difficultyRating = Math.max(1, Math.min(5, Math.round(density / 7)));

  const importedAudio: ImportedSongAudio = {
    mode: draft.mode,
    buffers,
    masterBuffer: draft.masterBuffer,
    stemFileNames,
    durationSec: draft.durationSec,
    downbeatOffsetSec: draft.downbeatOffsetSec,
  };

  onProgress?.({ percent: 100, stage: 'Ready to launch!' });

  return {
    id: draft.id,
    title: draft.title,
    artist: draft.artist ?? 'GOOGLE FLOW IMPORT',
    genre:
      draft.genre ??
      (draft.mode === 'stems' ? `${draft.entries.length}-Stem Import` : '6-Band Audio Split'),
    bpm: draft.bpm,
    keyName: draft.mode === 'stems' ? 'Multi-Stem' : 'Flow Stream',
    rootMidi: 60,
    scaleIntervals: [0, 2, 3, 5, 7, 8, 10],
    totalBars,
    accentHex: '#19f59d',
    secondaryHex: '#00e5ff',
    difficultyRating,
    description:
      draft.description ??
      (draft.mode === 'stems'
        ? `Imported ${draft.entries.length} real stems from ${draft.sourceLabel}. Capture phrases to unmute each studio stem live!`
        : `Imported stereo audio (${draft.sourceLabel}) split across 6 reactive frequency bands for multi-track play.`),
    sections,
    stemEvents,
    freestyleBars,
    isImported: true,
    importedAudio,
  };
}
