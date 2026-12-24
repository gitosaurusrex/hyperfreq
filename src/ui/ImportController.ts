import {
  analyzeFlowMusicFiles,
  analyzeFlowMusicUrl,
  buildImportedSongDefinition,
  ImportAnalysisDraft,
} from '../audio/FlowMusicImporter';
import { SynthEngine } from '../audio/SynthEngine';
import { SongDefinition, STEMS, StemId } from '../types';
import { closeDialogSmoothly } from '../utils/topLayer';

export interface ImportCallbacks {
  onSongImported: (song: SongDefinition, autoLaunch: boolean) => void;
  onAnnounce: (msg: string) => void;
}

export class ImportController {
  private synth: SynthEngine;
  private callbacks: ImportCallbacks;

  private dialog: HTMLDialogElement;
  private urlForm: HTMLFormElement;
  private urlInput: HTMLInputElement;
  private btnImportUrl: HTMLButtonElement;
  private dropzone: HTMLElement;
  private fileInput: HTMLInputElement;
  private progressWrap: HTMLElement;
  private progressBar: HTMLProgressElement;
  private statusLabel: HTMLElement;
  private pctOut: HTMLElement;
  private errorEl: HTMLElement;
  private reviewEl: HTMLElement;
  private titleInput: HTMLInputElement;
  private bpmInput: HTMLInputElement;
  private btnBpmHalf: HTMLButtonElement;
  private btnBpmDouble: HTMLButtonElement;
  private modeBadge: HTMLElement;
  private stemListEl: HTMLElement;
  private btnAdd: HTMLButtonElement;
  private btnPlay: HTMLButtonElement;

  private currentDraft: ImportAnalysisDraft | null = null;
  private busy = false;

  constructor(synth: SynthEngine, callbacks: ImportCallbacks) {
    this.synth = synth;
    this.callbacks = callbacks;

    this.dialog = document.getElementById('import-dialog') as HTMLDialogElement;
    this.urlForm = document.getElementById('import-url-form') as HTMLFormElement;
    this.urlInput = document.getElementById('import-url-input') as HTMLInputElement;
    this.btnImportUrl = document.getElementById('btn-import-url') as HTMLButtonElement;
    this.dropzone = document.getElementById('import-dropzone')!;
    this.fileInput = document.getElementById('import-file-input') as HTMLInputElement;
    this.progressWrap = document.getElementById('import-progress-wrap')!;
    this.progressBar = document.getElementById('import-progress') as HTMLProgressElement;
    this.statusLabel = document.getElementById('import-status-label')!;
    this.pctOut = document.getElementById('import-pct-out')!;
    this.errorEl = document.getElementById('import-error')!;
    this.reviewEl = document.getElementById('import-review')!;
    this.titleInput = document.getElementById('import-song-title') as HTMLInputElement;
    this.bpmInput = document.getElementById('import-song-bpm') as HTMLInputElement;
    this.btnBpmHalf = document.getElementById('btn-bpm-half') as HTMLButtonElement;
    this.btnBpmDouble = document.getElementById('btn-bpm-double') as HTMLButtonElement;
    this.modeBadge = document.getElementById('import-mode-badge')!;
    this.stemListEl = document.getElementById('import-stem-list')!;
    this.btnAdd = document.getElementById('btn-import-add') as HTMLButtonElement;
    this.btnPlay = document.getElementById('btn-import-play') as HTMLButtonElement;

    this.bindEvents();
  }

  public getDialog(): HTMLDialogElement {
    return this.dialog;
  }

  public openWithFiles(files: File[]): void {
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
    void this.handleFiles(files);
  }

  private bindEvents(): void {
    this.urlForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const rawUrl = this.urlInput.value.trim();
      if (rawUrl) {
        void this.handleUrl(rawUrl);
      }
    });

    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []);
      this.fileInput.value = '';
      if (files.length > 0) {
        void this.handleFiles(files);
      }
    });

    // Dropzone drag & drop
    const setDragState = (active: boolean) => {
      this.dropzone.dataset.dragover = String(active);
    };

    this.dropzone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      setDragState(true);
    });
    this.dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragState(true);
    });
    this.dropzone.addEventListener('dragleave', (e) => {
      if (!this.dropzone.contains(e.relatedTarget as Node | null)) {
        setDragState(false);
      }
    });
    this.dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      setDragState(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0) {
        void this.handleFiles(files);
      }
    });

    // BPM controls
    this.btnBpmHalf.addEventListener('click', () => {
      const next = Math.max(60, Math.round(Number(this.bpmInput.value) / 2));
      this.bpmInput.value = String(next);
      if (this.currentDraft) this.currentDraft.bpm = next;
    });

    this.btnBpmDouble.addEventListener('click', () => {
      const next = Math.min(200, Math.round(Number(this.bpmInput.value) * 2));
      this.bpmInput.value = String(next);
      if (this.currentDraft) this.currentDraft.bpm = next;
    });

    this.bpmInput.addEventListener('change', () => {
      const clamped = Math.max(60, Math.min(200, Math.round(Number(this.bpmInput.value) || 120)));
      this.bpmInput.value = String(clamped);
      if (this.currentDraft) this.currentDraft.bpm = clamped;
    });

    this.titleInput.addEventListener('input', () => {
      if (this.currentDraft) {
        this.currentDraft.title = (this.titleInput.value.trim() || 'FLOW IMPORT').toUpperCase();
      }
    });

    this.btnAdd.addEventListener('click', () => void this.finalizeImport(false));
    this.btnPlay.addEventListener('click', () => void this.finalizeImport(true));
  }

  private setProgress(percent: number, stage: string): void {
    this.progressWrap.hidden = false;
    this.progressBar.value = percent;
    this.statusLabel.textContent = stage;
    this.pctOut.textContent = `${Math.round(percent)}%`;
  }

  private showError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.hidden = false;
    this.progressWrap.hidden = true;
  }

  private clearError(): void {
    this.errorEl.textContent = '';
    this.errorEl.hidden = true;
  }

  private async handleUrl(rawUrl: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.clearError();
    this.reviewEl.hidden = true;
    this.btnAdd.disabled = true;
    this.btnPlay.disabled = true;
    this.btnImportUrl.disabled = true;

    try {
      this.setProgress(4, 'Connecting to Google Flow Music…');
      const ctx = await this.synth.ensureContext();
      const draft = await analyzeFlowMusicUrl(rawUrl, ctx, (p) =>
        this.setProgress(p.percent, p.stage)
      );
      this.currentDraft = draft;
      this.renderDraftReview(draft);
      this.callbacks.onAnnounce(
        `Loaded ${draft.title} at ${draft.bpm} BPM from Google Flow Music.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load Flow Music link.';
      this.showError(msg);
      this.callbacks.onAnnounce(`Import error: ${msg}`);
    } finally {
      this.busy = false;
      this.btnImportUrl.disabled = false;
    }
  }

  private async handleFiles(files: File[]): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.clearError();
    this.reviewEl.hidden = true;
    this.btnAdd.disabled = true;
    this.btnPlay.disabled = true;

    try {
      this.setProgress(4, 'Initializing Web Audio decoder…');
      const ctx = await this.synth.ensureContext();
      const draft = await analyzeFlowMusicFiles(files, ctx, (p) => this.setProgress(p.percent, p.stage));
      this.currentDraft = draft;
      this.renderDraftReview(draft);
      this.callbacks.onAnnounce(
        `Analyzed ${draft.title} at ${draft.bpm} BPM. Ready to import.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to decode imported audio files.';
      this.showError(msg);
      this.callbacks.onAnnounce(`Import error: ${msg}`);
    } finally {
      this.busy = false;
    }
  }

  private renderDraftReview(draft: ImportAnalysisDraft): void {
    this.progressWrap.hidden = true;
    this.reviewEl.hidden = false;
    this.btnAdd.disabled = false;
    this.btnPlay.disabled = false;

    this.titleInput.value = draft.title;
    this.bpmInput.value = String(draft.bpm);
    this.modeBadge.textContent =
      draft.mode === 'stems'
        ? `${draft.entries.length} REAL STEMS`
        : 'SINGLE TRACK → 6-BAND SPLIT';

    this.stemListEl.innerHTML = '';

    if (draft.mode === 'stems') {
      draft.entries.forEach((entry, idx) => {
        const li = document.createElement('li');
        li.className = 'import-stem-row';

        const selectId = `stem-map-${idx}`;
        const optionsHtml = STEMS.map(
          (s) =>
            `<option value="${s.id}" ${s.id === entry.assignedStem ? 'selected' : ''}>${
              s.index + 1
            }. ${s.label} (${s.shortLabel})</option>`
        ).join('');

        const durSec = Math.round(entry.buffer.duration);
        const mins = Math.floor(durSec / 60);
        const secs = (durSec % 60).toString().padStart(2, '0');

        li.innerHTML = `
          <div class="import-stem-file">
            <strong title="${entry.fileName}">${entry.fileName}</strong>
            <span>${mins}:${secs} · ${entry.buffer.numberOfChannels}ch</span>
          </div>
          <label for="${selectId}" class="visually-hidden">Track slot for ${entry.fileName}</label>
          <select id="${selectId}" class="select-input stem-map-select">${optionsHtml}</select>
        `;

        const select = li.querySelector('select') as HTMLSelectElement;
        select.addEventListener('change', () => {
          const nextStem = select.value as StemId;
          // Swap cleanly if another stem was already on nextStem
          const prevStem = entry.assignedStem;
          const collision = draft.entries.find((e) => e !== entry && e.assignedStem === nextStem);
          if (collision) collision.assignedStem = prevStem;
          entry.assignedStem = nextStem;
          this.renderDraftReview(draft);
        });

        this.stemListEl.appendChild(li);
      });
    } else {
      const labels = [
        '1. Drums (Sub / Kick 20–240 Hz)',
        '2. Bass (Low Groove 70–320 Hz)',
        '3. Synth (Warm Mids 300–1100 Hz)',
        '4. Lead (Presence 1–3 kHz)',
        '5. Arp (Highs & Hats 3–9.5 kHz)',
        '6. Vox (Formant Band 550–2600 Hz)',
      ];
      labels.forEach((lbl, idx) => {
        const li = document.createElement('li');
        li.className = 'import-stem-row';
        li.innerHTML = `
          <div class="import-stem-file">
            <strong>${lbl}</strong>
            <span>Auto-charted from ${draft.entries[0]?.fileName ?? 'stereo mix'}</span>
          </div>
          <span class="stem-chip" style="--chip-color:${STEMS[idx].colorHex}">${STEMS[idx].shortLabel}</span>
        `;
        this.stemListEl.appendChild(li);
      });
    }
  }

  private async finalizeImport(autoLaunch: boolean): Promise<void> {
    if (!this.currentDraft || this.busy) return;
    this.busy = true;
    this.btnAdd.disabled = true;
    this.btnPlay.disabled = true;
    this.clearError();

    try {
      this.currentDraft.title = (this.titleInput.value.trim() || 'FLOW IMPORT').toUpperCase();
      this.currentDraft.bpm = Math.max(60, Math.min(200, Math.round(Number(this.bpmInput.value) || 120)));

      const song = await buildImportedSongDefinition(this.currentDraft, (p) =>
        this.setProgress(p.percent, p.stage)
      );

      this.progressWrap.hidden = true;
      await closeDialogSmoothly(this.dialog, 'imported');
      this.callbacks.onSongImported(song, autoLaunch);
      this.callbacks.onAnnounce(`Imported ${song.title} onto the track list.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to chart imported track.';
      this.showError(msg);
      this.btnAdd.disabled = false;
      this.btnPlay.disabled = false;
    } finally {
      this.busy = false;
    }
  }
}
