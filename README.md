# HYPERFREQ

**HYPERFREQ** is a 3D multi-track rhythm highway browser game built as a spiritual successor to Harmonix's *Amplitude*.

## Core Features
- **6 Live Multi-Stem Tracks** (`Drums`, `Bass`, `Synth`, `Lead`, `Arp`, `Vox`): Capture 2-bar phrases to unmute each stem from its low-pass ghost mix into full studio clarity while auto-playing for subsequent bars.
- **4 Original Synthesized Multi-Stem Tracks**: `NEON SYNAPSE` (124 BPM), `ZERO-G VELOCITY` (136 BPM), `CHROME CATHEDRAL` (128 BPM), and `HYPERNOVA OVERDRIVE` (148 BPM) powered by a lookahead Web Audio synthesizer with real-time FFT audio analysis.
- **4 Iconic Power-Ups**: `Autocatcher`, `Flow Overdrive` (up to 16× multiplier), `Sedation` (65% slow-motion), and `Resonance Burst`.
- **Freestyle Synth Solo Zones**: Interactive mid-song breakdown bars where tapping lanes plays live in-key harmonized synth riffs.
- **Look-Ahead 6-Track Stem Radar**: Live HUD showing captured stem decay bars, incoming note density, and golden power-up indicators.
- **3D Highway & Performance Architecture**: Built with Three.js + half-resolution `UnrealBloomPass`, shape-coded 3D note gems, dynamic Beat Blaster ship with banking wings & triple pulse cannons, and `InstancedMesh` + typed-array zero-GC pooling.
- **Modern Web & Accessibility Standards**: Native `<dialog>` & `[popover]` top-layer UI with Invoker Commands and feature-detected polyfills, `@starting-style` + `allow-discrete` transitions, `accent-color` with fallbacks, Okabe-Ito colorblind palette, `prefers-reduced-motion`, Forced Colors Mode, interactive 120 BPM audio-visual calibration, Gamepad API support, and `content-visibility` background pausing.

## Development

```bash
pnpm install
pnpm run dev
pnpm run build
```
