import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  ChartNote,
  GameSettings,
  PhraseInfo,
  SongChart,
  STEMS,
  TrackRuntimeState,
} from '../types';
import { AudioBands } from '../audio/SynthEngine';

export const TRACK_WIDTH = 3.2;
export const TRACK_GAP = 0.65;
export const TRACK_SPACING = TRACK_WIDTH + TRACK_GAP;
export const LANE_OFFSET = 0.88;
export const HIGHWAY_LENGTH = 118;
export const STRIKE_Z = 0;

const MAX_LANE_NOTES = 180;
const MAX_HALOS = 96;
const MAX_TAILS = 120;
const MAX_PHRASE_BARS = 72;
const MAX_PARTICLES = 256;
const MAX_RINGS = 32;
const MAX_LASERS = 24;
const EQ_PAIRS = 16;

export function getTrackCenterX(trackIndex: number): number {
  return (trackIndex - 2.5) * TRACK_SPACING;
}

export function getTrackCenterY(trackIndex: number): number {
  const dx = trackIndex - 2.5;
  return dx * dx * 0.085;
}

export function getTrackRoll(trackIndex: number): number {
  const dx = trackIndex - 2.5;
  return -dx * 0.045;
}

interface TrackRig {
  group: THREE.Group;
  deckMat: THREE.MeshStandardMaterial;
  captureFillMat: THREE.MeshBasicMaterial;
  leftRailMat: THREE.MeshBasicMaterial;
  rightRailMat: THREE.MeshBasicMaterial;
  catcherPads: THREE.Mesh[];
  catcherMats: THREE.MeshBasicMaterial[];
  beaconMat: THREE.MeshBasicMaterial;
}

interface CaptureWaveSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
}

interface PhraseGateMeta {
  beat: number;
  trackIndex: number;
  isPowerUp: boolean;
  isFreestyle: boolean;
}

export interface RenderState {
  songTimeSec: number;
  scrollUnitsPerSec: number;
  activeTrack: number;
  trackStates: TrackRuntimeState[];
  chart: SongChart | null;
  visibleNotes: ChartNote[];
  activePhrases: PhraseInfo[];
  audioBands: AudioBands;
  beatPhase: number;
  multiplier: number;
  overdriveActive: boolean;
  sedationActive: boolean;
  autocatcherTrack: number | null;
  isFreestyle: boolean;
  lanePressFlash: [number, number, number];
  touchDeckVisible?: boolean;
  settings: GameSettings;
}

/**
 * Performance-Refactored Three.js SceneRenderer:
 * - InstancedMesh rendering for all 3 note shapes, power-up halos, sustain tails,
 *   phrase divider gates, equalizer monoliths, burst particles, shockwave rings, and lasers.
 * - Typed-array ring buffers for zero per-frame garbage collection in hot loops.
 * - Adaptive pixel ratio & draw-call telemetry.
 */
export class SceneRenderer {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private webglAvailable = true;

  // World groups
  private highwayGroup = new THREE.Group();
  private trackRigs: TrackRig[] = [];
  private shipGroup = new THREE.Group();
  private shipBodyGroup = new THREE.Group();
  private shipCannons: THREE.Mesh[] = [];
  private shipThrusterMesh!: THREE.Mesh;
  private shipThrusterMat!: THREE.MeshBasicMaterial;
  private autocatcherDrone!: THREE.Group;

  // Instanced meshes (single draw call per category)
  private instDiamond!: THREE.InstancedMesh;
  private instHex!: THREE.InstancedMesh;
  private instChevron!: THREE.InstancedMesh;
  private instHalos!: THREE.InstancedMesh;
  private instTails!: THREE.InstancedMesh;
  private instPhraseBars!: THREE.InstancedMesh;
  private instEqBars!: THREE.InstancedMesh;
  private instParticles!: THREE.InstancedMesh;
  private instRings!: THREE.InstancedMesh;
  private instLasers!: THREE.InstancedMesh;

  // Tunnel & starfield
  private tunnelArches: THREE.Group[] = [];
  private starField!: THREE.Points;
  private starPositions!: Float32Array;
  private horizonRing!: THREE.Mesh;
  private captureWaves: CaptureWaveSlot[] = [];

  // Phrase gate metadata (no per-gate meshes!)
  private phraseGateMetas: PhraseGateMeta[] = [];
  private eqHeights = new Float32Array(EQ_PAIRS);

  // Zero-GC Typed-Array Particle Pool
  private pPos = new Float32Array(MAX_PARTICLES * 3);
  private pVel = new Float32Array(MAX_PARTICLES * 3);
  private pLife = new Float32Array(MAX_PARTICLES);
  private pMaxLife = new Float32Array(MAX_PARTICLES);
  private pColor = new Uint32Array(MAX_PARTICLES);
  private pCursor = 0;

  // Zero-GC Shock Ring Pool
  private rPos = new Float32Array(MAX_RINGS * 3);
  private rLife = new Float32Array(MAX_RINGS);
  private rMaxLife = new Float32Array(MAX_RINGS);
  private rColor = new Uint32Array(MAX_RINGS);
  private rCursor = 0;

  // Zero-GC Laser Beam Pool
  private lPos = new Float32Array(MAX_LASERS * 3);
  private lLife = new Float32Array(MAX_LASERS);
  private lMaxLife = new Float32Array(MAX_LASERS);
  private lColor = new Uint32Array(MAX_LASERS);
  private lCursor = 0;

  // Reusable scratch math objects (zero allocations per frame)
  private readonly _dummy = new THREE.Object3D();
  private readonly _color = new THREE.Color();
  private readonly _hasUpcomingFlag = new Uint8Array(6);

  // Smoothed camera & ship animation state
  private shipX = getTrackCenterX(0);
  private shipY = getTrackCenterY(0);
  private shipBank = 0;
  private camX = getTrackCenterX(0) * 0.68;
  private camShake = 0;
  private tunnelScroll = 0;
  private elapsed = 0;

  // Performance telemetry
  public lastFrameMs = 0;
  public currentFps = 60;
  public lastDrawCalls = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private lastHighQuality = true;

  constructor(container: HTMLElement) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute(
      'aria-label',
      'HYPERFREQ 3D six-track musical highway with Beat Blaster ship and audio-reactive neon tunnel'
    );
    this.container.appendChild(this.canvas);

    this.initRenderer();
    if (this.webglAvailable) {
      this.buildScene();
      this.handleResize();
    }
  }

  public isWebGLAvailable(): boolean {
    return this.webglAvailable;
  }

  private initRenderer(): void {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.14;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.info.autoReset = false;
    } catch {
      this.webglAvailable = false;
      this.canvas.remove();
      const fallback = document.createElement('div');
      fallback.className = 'webgl-fallback';
      fallback.innerHTML =
        '<h2>WebGL Required</h2><p>HYPERFREQ requires WebGL 2 hardware acceleration to render the 3D highway. Please enable WebGL in your browser settings.</p>';
      this.container.appendChild(fallback);
    }
  }

  private buildScene(): void {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05060f);
    this.scene.fog = new THREE.FogExp2(0x05060f, 0.0112);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.2, 260);
    this.camera.position.set(0, 6.5, 10.6);
    this.camera.lookAt(0, -0.25, -22);

    // Lighting
    const ambient = new THREE.AmbientLight(0x88a8ff, 0.72);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xe4f3ff, 1.5);
    keyLight.position.set(4, 18, 12);
    this.scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x00e5ff, 3.4, 64);
    rimLight.position.set(0, 6.5, -12);
    this.scene.add(rimLight);

    // Post-processing with half-resolution bloom for crisp glow & high throughput
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
      0.72,
      0.42,
      0.24
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.scene.add(this.highwayGroup);

    this.buildSixTracks();
    this.buildInstancedPools();
    this.buildShip();
    this.buildAutocatcherDrone();
    this.buildReactiveTunnel();
    this.buildStarfield();
    this.buildHorizonRing();
  }

  private getStemColorInt(trackIndex: number, colorblind: boolean): number {
    const meta = STEMS[trackIndex];
    return colorblind ? meta.cbColorInt : meta.colorInt;
  }

  private createInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    maxCount: number,
    parent: THREE.Object3D
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Initialize instanceColor attribute up front so setColorAt never reallocates
    const initColor = new THREE.Color(0xffffff);
    for (let i = 0; i < maxCount; i++) {
      mesh.setColorAt(i, initColor);
    }
    if (mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    parent.add(mesh);
    return mesh;
  }

  private buildInstancedPools(): void {
    // 3 distinct shape-coded note geometries (never color-alone!)
    const noteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x303040,
      emissiveIntensity: 0.75,
      metalness: 0.25,
      roughness: 0.14,
      toneMapped: false,
    });

    const geoDiamond = new THREE.OctahedronGeometry(0.37, 0);
    const geoHex = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 6);
    const geoChevron = new THREE.ConeGeometry(0.37, 0.64, 3);
    geoChevron.rotateX(Math.PI / 2);

    this.instDiamond = this.createInstanced(geoDiamond, noteMat, MAX_LANE_NOTES, this.highwayGroup);
    this.instHex = this.createInstanced(geoHex, noteMat, MAX_LANE_NOTES, this.highwayGroup);
    this.instChevron = this.createInstanced(geoChevron, noteMat, MAX_LANE_NOTES, this.highwayGroup);

    // Power-up spinning energy halos
    const geoHalo = new THREE.TorusGeometry(0.52, 0.06, 8, 20);
    geoHalo.rotateX(Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    });
    this.instHalos = this.createInstanced(geoHalo, haloMat, MAX_HALOS, this.highwayGroup);

    // Sustain hold ribbons
    const geoTail = new THREE.BoxGeometry(0.28, 0.09, 1);
    const tailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.66,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.instTails = this.createInstanced(geoTail, tailMat, MAX_TAILS, this.highwayGroup);

    // 2-bar phrase divider gates (1 instanced draw call for all 6 tracks!)
    const geoBar = new THREE.BoxGeometry(TRACK_WIDTH - 0.1, 0.06, 0.14);
    const barMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.76,
    });
    this.instPhraseBars = this.createInstanced(geoBar, barMat, MAX_PHRASE_BARS, this.highwayGroup);

    // Hit burst particles (1 instanced draw call, zero GC!)
    const geoParticle = new THREE.OctahedronGeometry(0.115, 0);
    const particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.instParticles = this.createInstanced(geoParticle, particleMat, MAX_PARTICLES, this.scene);

    // Shockwave rings
    const geoRing = new THREE.RingGeometry(0.32, 0.48, 20);
    geoRing.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.instRings = this.createInstanced(geoRing, ringMat, MAX_RINGS, this.scene);

    // Cannon laser beams
    const geoLaser = new THREE.CylinderGeometry(0.04, 0.08, 2.0, 6);
    geoLaser.rotateX(Math.PI / 2);
    const laserMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.instLasers = this.createInstanced(geoLaser, laserMat, MAX_LASERS, this.scene);

    // 6 reusable Capture Wave meshes (one per track)
    const waveGeo = new THREE.BoxGeometry(TRACK_WIDTH + 0.25, 0.35, 3.2);
    for (let t = 0; t < 6; t++) {
      const mat = new THREE.MeshBasicMaterial({
        color: STEMS[t].colorInt,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(waveGeo, mat);
      mesh.visible = false;
      mesh.position.set(getTrackCenterX(t), getTrackCenterY(t) + 0.22, STRIKE_Z);
      mesh.rotation.z = getTrackRoll(t);
      this.scene.add(mesh);
      this.captureWaves.push({ mesh, mat, active: false, life: 0, maxLife: 0.72 });
    }
  }

  private buildSixTracks(): void {
    const deckGeo = new THREE.PlaneGeometry(TRACK_WIDTH, HIGHWAY_LENGTH);
    const captureFillGeo = new THREE.PlaneGeometry(TRACK_WIDTH - 0.14, HIGHWAY_LENGTH);
    const railGeo = new THREE.BoxGeometry(0.08, 0.12, HIGHWAY_LENGTH);
    const laneLineGeo = new THREE.PlaneGeometry(0.03, HIGHWAY_LENGTH);
    const beaconGeo = new THREE.BoxGeometry(TRACK_WIDTH * 0.78, 0.14, 0.35);
    const strikeBarGeo = new THREE.BoxGeometry(TRACK_WIDTH, 0.05, 0.09);
    const strikeBarMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
    const laneDivMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13 });
    const padGeos = [
      new THREE.RingGeometry(0.26, 0.39, 4),
      new THREE.RingGeometry(0.26, 0.39, 6),
      new THREE.RingGeometry(0.26, 0.39, 3),
    ];

    for (let t = 0; t < 6; t++) {
      const colorInt = STEMS[t].colorInt;
      const trackGroup = new THREE.Group();
      trackGroup.position.set(getTrackCenterX(t), getTrackCenterY(t), 0);
      trackGroup.rotation.z = getTrackRoll(t);

      const deckMat = new THREE.MeshStandardMaterial({
        color: 0x0c1020,
        metalness: 0.65,
        roughness: 0.32,
        emissive: new THREE.Color(colorInt),
        emissiveIntensity: 0.04,
      });
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.rotation.x = -Math.PI / 2;
      deck.position.z = -HIGHWAY_LENGTH / 2 + 8;
      trackGroup.add(deck);

      const captureFillMat = new THREE.MeshBasicMaterial({
        color: colorInt,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const captureFill = new THREE.Mesh(captureFillGeo, captureFillMat);
      captureFill.rotation.x = -Math.PI / 2;
      captureFill.position.set(0, 0.025, -HIGHWAY_LENGTH / 2 + 8);
      trackGroup.add(captureFill);

      const leftRailMat = new THREE.MeshBasicMaterial({ color: colorInt, transparent: true, opacity: 0.55 });
      const rightRailMat = new THREE.MeshBasicMaterial({ color: colorInt, transparent: true, opacity: 0.55 });
      const leftRail = new THREE.Mesh(railGeo, leftRailMat);
      leftRail.position.set(-TRACK_WIDTH / 2, 0.07, -HIGHWAY_LENGTH / 2 + 8);
      const rightRail = new THREE.Mesh(railGeo, rightRailMat);
      rightRail.position.set(TRACK_WIDTH / 2, 0.07, -HIGHWAY_LENGTH / 2 + 8);
      trackGroup.add(leftRail, rightRail);

      for (const xDiv of [-LANE_OFFSET * 0.5, LANE_OFFSET * 0.5]) {
        const line = new THREE.Mesh(laneLineGeo, laneDivMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(xDiv, 0.015, -HIGHWAY_LENGTH / 2 + 8);
        trackGroup.add(line);
      }

      const catcherPads: THREE.Mesh[] = [];
      const catcherMats: THREE.MeshBasicMaterial[] = [];
      for (let lane = 0; lane < 3; lane++) {
        const mat = new THREE.MeshBasicMaterial({
          color: colorInt,
          transparent: true,
          opacity: 0.5,
          side: THREE.DoubleSide,
        });
        const pad = new THREE.Mesh(padGeos[lane], mat);
        pad.rotation.x = -Math.PI / 2;
        if (lane === 0) pad.rotation.z = Math.PI / 4;
        if (lane === 2) pad.rotation.z = Math.PI / 2;
        pad.position.set((lane - 1) * LANE_OFFSET, 0.06, STRIKE_Z);
        trackGroup.add(pad);
        catcherPads.push(pad);
        catcherMats.push(mat);
      }

      const strikeBar = new THREE.Mesh(strikeBarGeo, strikeBarMat);
      strikeBar.position.set(0, 0.04, STRIKE_Z);
      trackGroup.add(strikeBar);

      const beaconMat = new THREE.MeshBasicMaterial({ color: colorInt, transparent: true, opacity: 0.2 });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(0, 0.2, -3.4);
      trackGroup.add(beacon);

      this.highwayGroup.add(trackGroup);
      this.trackRigs.push({
        group: trackGroup,
        deckMat,
        captureFillMat,
        leftRailMat,
        rightRailMat,
        catcherPads,
        catcherMats,
        beaconMat,
      });
    }
  }

  private buildShip(): void {
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0xf0f8ff,
      metalness: 0.8,
      roughness: 0.16,
      emissive: 0x1d4b80,
      emissiveIntensity: 0.58,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x162038,
      metalness: 0.9,
      roughness: 0.22,
    });
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: 0x00d4ff,
      emissiveIntensity: 1.55,
      metalness: 0.15,
      roughness: 0.1,
    });

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.4, 2.0, 6), hullMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 0.22, -0.35);
    this.shipBodyGroup.add(nose);

    const canopy = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 1), canopyMat);
    canopy.scale.set(0.85, 0.52, 1.55);
    canopy.position.set(0, 0.4, -0.05);
    this.shipBodyGroup.add(canopy);

    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.lineTo(1.32, -0.62);
    wingShape.lineTo(1.2, -0.96);
    wingShape.lineTo(0.22, -0.65);
    wingShape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelSize: 0.02,
      bevelThickness: 0.02,
    });
    const rightWing = new THREE.Mesh(wingGeo, hullMat);
    rightWing.rotation.x = Math.PI / 2;
    rightWing.position.set(0.15, 0.22, -0.08);

    const leftWing = new THREE.Mesh(wingGeo, hullMat);
    leftWing.rotation.x = Math.PI / 2;
    leftWing.scale.x = -1;
    leftWing.position.set(-0.15, 0.22, -0.08);
    this.shipBodyGroup.add(leftWing, rightWing);

    const cannonGeo = new THREE.CylinderGeometry(0.075, 0.115, 0.76, 8);
    cannonGeo.rotateX(Math.PI / 2);
    const tipGeo = new THREE.SphereGeometry(0.08, 8, 8);
    const tipMat = new THREE.MeshBasicMaterial({ color: 0x00f4ff });

    const cannonPositions = [
      new THREE.Vector3(-LANE_OFFSET, 0.2, -0.55),
      new THREE.Vector3(0, 0.14, -0.98),
      new THREE.Vector3(LANE_OFFSET, 0.2, -0.55),
    ];
    for (const pos of cannonPositions) {
      const cannon = new THREE.Mesh(cannonGeo, darkMetal);
      cannon.position.copy(pos);
      const tip = new THREE.Mesh(tipGeo, tipMat);
      tip.position.z = -0.4;
      cannon.add(tip);
      this.shipBodyGroup.add(cannon);
      this.shipCannons.push(cannon);
    }

    this.shipThrusterMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.95,
    });
    this.shipThrusterMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.34, 1.05, 10),
      this.shipThrusterMat
    );
    this.shipThrusterMesh.rotation.x = Math.PI / 2;
    this.shipThrusterMesh.position.set(0, 0.22, 0.96);
    this.shipBodyGroup.add(this.shipThrusterMesh);

    this.shipBodyGroup.scale.setScalar(1.12);
    this.shipGroup.add(this.shipBodyGroup);
    this.shipGroup.position.set(getTrackCenterX(0), getTrackCenterY(0) + 0.45, 1.85);
    this.scene.add(this.shipGroup);
  }

  private buildAutocatcherDrone(): void {
    this.autocatcherDrone = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.34, 0),
      new THREE.MeshBasicMaterial({ color: 0x19f59d })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.05, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    ring.rotation.x = Math.PI / 2;
    this.autocatcherDrone.add(core, ring);
    this.autocatcherDrone.visible = false;
    this.scene.add(this.autocatcherDrone);
  }

  private buildReactiveTunnel(): void {
    const archCount = 18;
    const archGeo = new THREE.TorusGeometry(19.5, 0.16, 6, 6);

    for (let i = 0; i < archCount; i++) {
      const group = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x00b8ff : 0x7b35ff,
        transparent: true,
        opacity: 0.34,
      });
      const arch = new THREE.Mesh(archGeo, mat);
      arch.rotation.z = Math.PI / 6;
      group.add(arch);
      group.position.set(0, 4.5, -i * 11.5);
      this.scene.add(group);
      this.tunnelArches.push(group);
    }

    // All 32 Equalizer Monoliths rendered via a SINGLE InstancedMesh!
    const eqGeo = new THREE.BoxGeometry(0.75, 1, 2.6);
    const eqMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x222233,
      emissiveIntensity: 0.85,
      roughness: 0.25,
      metalness: 0.65,
    });
    this.instEqBars = this.createInstanced(eqGeo, eqMat, EQ_PAIRS * 2, this.scene);
    this.instEqBars.count = EQ_PAIRS * 2;
    for (let i = 0; i < EQ_PAIRS; i++) {
      this._color.setHex(STEMS[i % 6].colorInt);
      this.instEqBars.setColorAt(i * 2, this._color);
      this.instEqBars.setColorAt(i * 2 + 1, this._color);
    }
    if (this.instEqBars.instanceColor) this.instEqBars.instanceColor.needsUpdate = true;
  }

  private buildStarfield(): void {
    const count = 640;
    this.starPositions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0x00e5ff),
      new THREE.Color(0xff5ee0),
      new THREE.Color(0xffffff),
      new THREE.Color(0x19f59d),
    ];

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 16 + Math.random() * 42;
      this.starPositions[i * 3] = Math.cos(angle) * radius;
      this.starPositions[i * 3 + 1] = Math.sin(angle) * radius + 4;
      this.starPositions[i * 3 + 2] = -Math.random() * 190 + 10;

      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.starPositions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: 0.42,
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.starField = new THREE.Points(geo, mat);
    this.scene.add(this.starField);
  }

  private buildHorizonRing(): void {
    const geo = new THREE.TorusGeometry(13.5, 0.25, 12, 64);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
    });
    this.horizonRing = new THREE.Mesh(geo, mat);
    this.horizonRing.position.set(0, 4.8, -118);
    this.scene.add(this.horizonRing);
  }

  public loadChart(chart: SongChart, _colorblind: boolean): void {
    this.clearDynamicVisuals();

    for (let t = 0; t < 6; t++) {
      for (const phrase of chart.phrases[t]) {
        if (phrase.noteIds.length === 0 && !phrase.isFreestyle) continue;
        this.phraseGateMetas.push({
          beat: phrase.startBeat,
          trackIndex: t,
          isPowerUp: phrase.isPowerUp,
          isFreestyle: phrase.isFreestyle,
        });
      }
    }
  }

  public clearDynamicVisuals(): void {
    this.phraseGateMetas.length = 0;
    this.instDiamond.count = 0;
    this.instHex.count = 0;
    this.instChevron.count = 0;
    this.instHalos.count = 0;
    this.instTails.count = 0;
    this.instPhraseBars.count = 0;
    this.pLife.fill(0);
    this.rLife.fill(0);
    this.lLife.fill(0);
    for (const cw of this.captureWaves) {
      cw.active = false;
      cw.mesh.visible = false;
    }
  }

  public applyPalette(colorblind: boolean): void {
    for (let t = 0; t < 6; t++) {
      const c = this.getStemColorInt(t, colorblind);
      const rig = this.trackRigs[t];
      if (!rig) continue;
      rig.deckMat.emissive.setHex(c);
      rig.captureFillMat.color.setHex(c);
      rig.leftRailMat.color.setHex(c);
      rig.rightRailMat.color.setHex(c);
      rig.beaconMat.color.setHex(c);
      for (const cm of rig.catcherMats) {
        cm.color.setHex(c);
      }
    }
    for (let i = 0; i < EQ_PAIRS; i++) {
      this._color.setHex(this.getStemColorInt(i % 6, colorblind));
      this.instEqBars.setColorAt(i * 2, this._color);
      this.instEqBars.setColorAt(i * 2 + 1, this._color);
    }
    if (this.instEqBars.instanceColor) this.instEqBars.instanceColor.needsUpdate = true;
  }

  public triggerHitEffect(
    trackIndex: number,
    lane: number,
    colorInt: number,
    isPerfect: boolean,
    reducedMotion: boolean
  ): void {
    const x = getTrackCenterX(trackIndex) + (lane - 1) * LANE_OFFSET;
    const y = getTrackCenterY(trackIndex) + 0.28;

    const cannon = this.shipCannons[lane];
    if (cannon) cannon.position.z = -0.25;

    // Pooled laser beam (zero allocation!)
    const li = this.lCursor;
    this.lCursor = (this.lCursor + 1) % MAX_LASERS;
    this.lPos[li * 3] = x;
    this.lPos[li * 3 + 1] = y + 0.1;
    this.lPos[li * 3 + 2] = 0.85;
    this.lLife[li] = 0.11;
    this.lMaxLife[li] = 0.11;
    this.lColor[li] = isPerfect ? 0xffffff : colorInt;

    // Pooled shockwave ring
    const ri = this.rCursor;
    this.rCursor = (this.rCursor + 1) % MAX_RINGS;
    this.rPos[ri * 3] = x;
    this.rPos[ri * 3 + 1] = y - 0.12;
    this.rPos[ri * 3 + 2] = STRIKE_Z;
    this.rLife[ri] = 0.28;
    this.rMaxLife[ri] = 0.28;
    this.rColor[ri] = isPerfect ? 0xffffff : colorInt;

    // Pooled burst particles
    const count = reducedMotion ? 4 : isPerfect ? 12 : 7;
    for (let i = 0; i < count; i++) {
      const pi = this.pCursor;
      this.pCursor = (this.pCursor + 1) % MAX_PARTICLES;
      this.pPos[pi * 3] = x;
      this.pPos[pi * 3 + 1] = y;
      this.pPos[pi * 3 + 2] = STRIKE_Z;
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 2.6 + Math.random() * 4.5;
      this.pVel[pi * 3] = Math.cos(angle) * spd;
      this.pVel[pi * 3 + 1] = 2.5 + Math.random() * 4.2;
      this.pVel[pi * 3 + 2] = -1.5 - Math.random() * 3.5;
      const maxL = 0.36 + Math.random() * 0.18;
      this.pLife[pi] = maxL;
      this.pMaxLife[pi] = maxL;
      this.pColor[pi] = i % 3 === 0 ? 0xffffff : colorInt;
    }

    if (!reducedMotion && isPerfect) {
      this.camShake = Math.min(0.14, this.camShake + 0.045);
    }
  }

  public triggerCaptureWave(trackIndex: number, colorInt: number, reducedMotion: boolean): void {
    const slot = this.captureWaves[trackIndex];
    if (slot) {
      slot.active = true;
      slot.life = 0;
      slot.mat.color.setHex(colorInt);
      slot.mat.opacity = 0.9;
      slot.mesh.position.z = STRIKE_Z;
      slot.mesh.visible = true;
    }
    if (!reducedMotion) {
      this.camShake = Math.min(0.22, this.camShake + 0.11);
    }
  }

  public render(dt: number, state: RenderState): void {
    if (!this.webglAvailable) return;
    const startMs = performance.now();
    this.elapsed += dt;

    const { settings, audioBands, activeTrack, trackStates } = state;
    const reduced = settings.reducedMotion;
    const colorblind = settings.colorblindMode;

    // Adaptive DPR when toggling quality mode
    if (settings.highQuality !== this.lastHighQuality) {
      this.lastHighQuality = settings.highQuality;
      this.renderer.setPixelRatio(settings.highQuality ? Math.min(window.devicePixelRatio, 1.75) : 1);
      this.handleResize();
    }

    if (this.bloomPass) {
      const overdriveBoost = state.overdriveActive ? 0.32 : 0;
      const baseBloom = reduced ? Math.min(0.45, settings.bloomIntensity) : settings.bloomIntensity;
      this.bloomPass.strength = settings.highQuality ? baseBloom * 0.7 + overdriveBoost : baseBloom * 0.35;
    }

    // Smooth Beat Blaster ship glide & wing banking
    const targetShipX = getTrackCenterX(activeTrack);
    const targetShipY = getTrackCenterY(activeTrack) + 0.45;
    const prevX = this.shipX;
    const lerpRate = 1 - Math.exp(-18 * dt);
    this.shipX += (targetShipX - this.shipX) * lerpRate;
    this.shipY += (targetShipY - this.shipY) * lerpRate;

    const velX = (this.shipX - prevX) / Math.max(0.001, dt);
    const targetBank = reduced ? 0 : THREE.MathUtils.clamp(-velX * 0.024, -0.5, 0.5);
    this.shipBank += (targetBank - this.shipBank) * (1 - Math.exp(-14 * dt));

    const hoverBob = reduced ? 0 : Math.sin(this.elapsed * 5.2) * 0.055;
    this.shipGroup.position.set(this.shipX, this.shipY + hoverBob, 1.85);
    this.shipBodyGroup.rotation.z = this.shipBank + getTrackRoll(activeTrack);

    // Cannon recoil recovery
    const restZ0 = -0.55;
    const restZ1 = -0.98;
    const recoilLerp = 1 - Math.exp(-20 * dt);
    this.shipCannons[0].position.z += (restZ0 - this.shipCannons[0].position.z) * recoilLerp;
    this.shipCannons[1].position.z += (restZ1 - this.shipCannons[1].position.z) * recoilLerp;
    this.shipCannons[2].position.z += (restZ0 - this.shipCannons[2].position.z) * recoilLerp;

    const thrusterHex = state.overdriveActive
      ? 0xff5ee0
      : state.sedationActive
      ? 0x00ffff
      : this.getStemColorInt(activeTrack, colorblind);
    this.shipThrusterMat.color.setHex(thrusterHex);
    const thrustScale = 0.85 + Math.min(state.multiplier, 16) * 0.045 + audioBands.bass * 0.35;
    this.shipThrusterMesh.scale.set(1, thrustScale, 1);

    // Autocatcher drone
    if (state.autocatcherTrack !== null) {
      this.autocatcherDrone.visible = true;
      const dx = getTrackCenterX(state.autocatcherTrack);
      const dy = getTrackCenterY(state.autocatcherTrack) + 1.15;
      this.autocatcherDrone.position.set(
        dx + Math.cos(this.elapsed * 7) * 0.65,
        dy + Math.sin(this.elapsed * 5) * 0.18,
        -2.2
      );
      this.autocatcherDrone.rotation.y += dt * 4.5;
    } else {
      this.autocatcherDrone.visible = false;
    }

    // Elevated hero camera framing so Beat Blaster ship sits clearly above stem radar & touch deck
    const isPortrait = this.camera.aspect < 0.85;
    const touchLift = state.touchDeckVisible ? (isPortrait ? 1.95 : 2.25) : 0;
    const targetCamX = this.shipX * (isPortrait ? 0.92 : 0.76);
    this.camX += (targetCamX - this.camX) * (1 - Math.exp(-9 * dt));
    this.camShake *= Math.exp(-14 * dt);
    const shakeX = reduced ? 0 : (Math.random() - 0.5) * this.camShake;
    const shakeY = reduced ? 0 : (Math.random() - 0.5) * this.camShake;

    const portraitFovAdd = isPortrait ? 12 : 0;
    const targetFov =
      (state.overdriveActive
        ? 66
        : state.sedationActive
        ? 55
        : 60 + (reduced ? 0 : audioBands.bass * 2.2)) + portraitFovAdd;
    if (Math.abs(targetFov - this.camera.fov) > 0.02) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-8 * dt));
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(
      this.camX + shakeX,
      6.45 + touchLift * 0.7 + this.shipY * 0.35 + shakeY,
      10.4 + touchLift * 1.55
    );
    this.camera.lookAt(
      this.camX * (isPortrait ? 0.98 : 0.92),
      -0.25 - touchLift * 2.1 + this.shipY * 0.22,
      -22
    );

    // Track flags (zero allocation)
    this._hasUpcomingFlag.fill(0);
    for (let i = 0; i < state.activePhrases.length; i++) {
      const p = state.activePhrases[i];
      if (p.noteIds.length > 0) this._hasUpcomingFlag[p.trackIndex] = 1;
    }

    let capturedCount = 0;
    for (let t = 0; t < 6; t++) {
      const rig = this.trackRigs[t];
      const ts = trackStates[t];
      const isSelected = t === activeTrack;
      const isCaptured = ts ? ts.capturedUntilSec > state.songTimeSec : false;
      if (isCaptured) capturedCount++;

      const railOpacity = isSelected ? 1.0 : isCaptured ? 0.84 : 0.3;
      rig.leftRailMat.opacity = railOpacity;
      rig.rightRailMat.opacity = railOpacity;
      rig.deckMat.emissiveIntensity = isSelected
        ? 0.24 + audioBands.overall * 0.12
        : isCaptured
        ? 0.16 + (ts?.energy ?? 0) * 0.14
        : 0.035;

      const captureRemRatio =
        isCaptured && ts && ts.captureDurationSec > 0
          ? THREE.MathUtils.clamp((ts.capturedUntilSec - state.songTimeSec) / ts.captureDurationSec, 0, 1)
          : 0;
      rig.captureFillMat.opacity = isCaptured
        ? 0.14 + captureRemRatio * 0.16 + (ts?.lastCaptureFlash ?? 0) * 0.35
        : state.isFreestyle
        ? 0.12
        : 0;

      rig.beaconMat.opacity = isCaptured
        ? 0.95
        : this._hasUpcomingFlag[t]
        ? 0.55 + Math.sin(this.elapsed * 6) * 0.2
        : 0.1;

      for (let lane = 0; lane < 3; lane++) {
        const flash = isSelected ? state.lanePressFlash[lane] : 0;
        const pad = rig.catcherPads[lane];
        const padMat = rig.catcherMats[lane];
        const scale = isSelected ? 1.1 + flash * 0.35 : 0.86;
        pad.scale.set(scale, scale, 1);
        padMat.opacity = isSelected ? 0.74 + flash * 0.26 : isCaptured ? 0.52 : 0.24;
      }
    }

    // Update Instanced Phrase Divider Gates
    const secPerBeat = state.chart ? 60 / state.chart.song.bpm : 0.5;
    let barCount = 0;
    for (let i = 0; i < this.phraseGateMetas.length && barCount < MAX_PHRASE_BARS; i++) {
      const meta = this.phraseGateMetas[i];
      const barTime = meta.beat * secPerBeat;
      const z = STRIKE_Z - (barTime - state.songTimeSec) * state.scrollUnitsPerSec;
      if (z < -HIGHWAY_LENGTH + 4 || z > 6) continue;

      this._dummy.position.set(getTrackCenterX(meta.trackIndex), getTrackCenterY(meta.trackIndex) + 0.05, z);
      this._dummy.rotation.set(0, 0, getTrackRoll(meta.trackIndex));
      this._dummy.scale.set(1, 1, 1);
      this._dummy.updateMatrix();
      this.instPhraseBars.setMatrixAt(barCount, this._dummy.matrix);

      const barHex = meta.isPowerUp
        ? 0xfff3a0
        : meta.isFreestyle
        ? 0x00ffff
        : this.getStemColorInt(meta.trackIndex, colorblind);
      this._color.setHex(barHex);
      this.instPhraseBars.setColorAt(barCount, this._color);
      barCount++;
    }
    this.instPhraseBars.count = barCount;
    if (barCount > 0) {
      this.instPhraseBars.instanceMatrix.needsUpdate = true;
      if (this.instPhraseBars.instanceColor) this.instPhraseBars.instanceColor.needsUpdate = true;
    }

    // Update Instanced Notes (Diamond, Hex, Chevron + Power Halos + Hold Tails)
    let cDia = 0;
    let cHex = 0;
    let cChev = 0;
    let cHalo = 0;
    let cTail = 0;

    const noteRotY = reduced ? 0 : this.elapsed * 1.65;
    const powerRotY = reduced ? 0 : this.elapsed * 3.5;
    const haloScale = reduced ? 1 : 1 + Math.sin(this.elapsed * 7) * 0.1;

    for (let i = 0; i < state.visibleNotes.length; i++) {
      const note = state.visibleNotes[i];
      if (note.hit && note.holdCompleted) continue;

      const dz = (note.timeSec - state.songTimeSec) * state.scrollUnitsPerSec;
      const z = STRIKE_Z - dz;
      const x = getTrackCenterX(note.trackIndex) + (note.lane - 1) * LANE_OFFSET;
      const y = getTrackCenterY(note.trackIndex) + 0.34;
      const roll = getTrackRoll(note.trackIndex);

      const ts = trackStates[note.trackIndex];
      const isTrackCaptured = ts ? ts.capturedUntilSec > state.songTimeSec : false;
      const baseHex = note.isPowerUp ? 0xfff2a6 : this.getStemColorInt(note.trackIndex, colorblind);
      this._color.setHex(baseHex);

      // Modulate brightness/scale to communicate active vs captured vs missed
      let scale = 1.0;
      if (note.missed) {
        this._color.multiplyScalar(0.22);
        scale = 0.72;
      } else if (isTrackCaptured) {
        this._color.multiplyScalar(0.32);
        scale = 0.78;
      } else if (note.trackIndex === activeTrack) {
        this._color.multiplyScalar(note.isPowerUp ? 1.6 : 1.28 + (1 - state.beatPhase) * 0.22);
        scale = 1.08;
      } else {
        this._color.multiplyScalar(0.82);
      }

      this._dummy.position.set(x, y, z);
      this._dummy.rotation.set(0, note.isPowerUp ? powerRotY : noteRotY, roll);
      this._dummy.scale.setScalar(scale);
      this._dummy.updateMatrix();

      if (note.lane === 0 && cDia < MAX_LANE_NOTES) {
        this.instDiamond.setMatrixAt(cDia, this._dummy.matrix);
        this.instDiamond.setColorAt(cDia, this._color);
        cDia++;
      } else if (note.lane === 1 && cHex < MAX_LANE_NOTES) {
        this.instHex.setMatrixAt(cHex, this._dummy.matrix);
        this.instHex.setColorAt(cHex, this._color);
        cHex++;
      } else if (note.lane === 2 && cChev < MAX_LANE_NOTES) {
        this.instChevron.setMatrixAt(cChev, this._dummy.matrix);
        this.instChevron.setColorAt(cChev, this._color);
        cChev++;
      }

      if (note.isPowerUp && !note.missed && !isTrackCaptured && cHalo < MAX_HALOS) {
        this._dummy.position.set(x, y, z);
        this._dummy.rotation.set(0, -powerRotY, roll);
        this._dummy.scale.setScalar(haloScale);
        this._dummy.updateMatrix();
        this.instHalos.setMatrixAt(cHalo, this._dummy.matrix);
        this._color.setHex(0xffe97d);
        this.instHalos.setColorAt(cHalo, this._color);
        cHalo++;
      }

      if (note.isHold && note.durationSec > 0.05 && cTail < MAX_TAILS) {
        const tailLen = Math.max(0.8, note.durationSec * state.scrollUnitsPerSec);
        this._dummy.position.set(x, y - 0.08, z - tailLen * 0.5);
        this._dummy.rotation.set(0, 0, roll);
        this._dummy.scale.set(1, 1, tailLen);
        this._dummy.updateMatrix();
        this.instTails.setMatrixAt(cTail, this._dummy.matrix);
        this.instTails.setColorAt(cTail, this._color);
        cTail++;
      }
    }

    this.flushInstanced(this.instDiamond, cDia);
    this.flushInstanced(this.instHex, cHex);
    this.flushInstanced(this.instChevron, cChev);
    this.flushInstanced(this.instHalos, cHalo);
    this.flushInstanced(this.instTails, cTail);

    // Animate reactive tunnel arches
    const tunnelSpeed = reduced
      ? 6
      : state.sedationActive
      ? 14
      : state.overdriveActive
      ? 46
      : 26 + capturedCount * 2.5;
    this.tunnelScroll = (this.tunnelScroll + dt * tunnelSpeed) % 11.5;
    const resonanceFactor = capturedCount / 6;

    for (let i = 0; i < this.tunnelArches.length; i++) {
      const archGroup = this.tunnelArches[i];
      const z = -i * 11.5 + this.tunnelScroll;
      archGroup.position.z = z > 10 ? z - this.tunnelArches.length * 11.5 : z;
      const pulse = 1 + (reduced ? 0 : audioBands.bass * 0.08);
      archGroup.scale.set(pulse, pulse, 1);
      if (!reduced) {
        archGroup.rotation.z = Math.sin(this.elapsed * 0.35 + i * 0.25) * 0.14;
      }
      const mat = (archGroup.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
      mat.opacity = 0.16 + resonanceFactor * 0.26 + audioBands.overall * 0.18;
      if (state.overdriveActive) mat.color.setHex(0xff5ee0);
      else if (state.isFreestyle) mat.color.setHex(0x19f59d);
      else mat.color.setHex(i % 2 === 0 ? 0x00c8ff : 0x8b45ff);
    }

    // Update Instanced Equalizer Monoliths (1 draw call for all 32 towers!)
    const eqLerp = 1 - Math.exp(-16 * dt);
    for (let i = 0; i < EQ_PAIRS; i++) {
      const bandVal = i % 3 === 0 ? audioBands.bass : i % 3 === 1 ? audioBands.mid : audioBands.high;
      const wave = 0.4 + Math.sin(this.elapsed * 3.2 + i * 0.65) * 0.22;
      const targetH = Math.max(0.6, (bandVal * 10.5 + wave * 2.2) * (0.65 + resonanceFactor * 0.6));
      this.eqHeights[i] += (targetH - this.eqHeights[i]) * eqLerp;
      const h = this.eqHeights[i];
      const y = h * 0.5 - 1.5;
      const z = -6 - i * 7.2;

      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(1, h, 1);
      this._dummy.position.set(-15.5, y, z);
      this._dummy.updateMatrix();
      this.instEqBars.setMatrixAt(i * 2, this._dummy.matrix);

      this._dummy.position.set(15.5, y, z);
      this._dummy.updateMatrix();
      this.instEqBars.setMatrixAt(i * 2 + 1, this._dummy.matrix);
    }
    this.instEqBars.instanceMatrix.needsUpdate = true;

    // Fast typed-array starfield scroll
    const starStep = dt * (reduced ? 4 : tunnelSpeed * 1.45);
    for (let i = 2; i < this.starPositions.length; i += 3) {
      let z = this.starPositions[i] + starStep;
      if (z > 14) z -= 200;
      this.starPositions[i] = z;
    }
    (this.starField.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    // Horizon ring pulse
    const hScale = 1 + audioBands.overall * 0.22 + resonanceFactor * 0.15;
    this.horizonRing.scale.set(hScale, hScale, 1);
    (this.horizonRing.material as THREE.MeshBasicMaterial).color.setHex(
      state.overdriveActive ? 0xff5ee0 : this.getStemColorInt(activeTrack, colorblind)
    );

    // Update Zero-GC Pooled Effects
    this.updatePooledEffects(dt);

    // Render
    this.renderer.info.reset();
    if (this.composer && settings.highQuality) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastFrameMs = performance.now() - startMs;
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }

  private flushInstanced(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    if (count > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private updatePooledEffects(dt: number): void {
    // 1. Pooled Particles
    let pCount = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const life = this.pLife[i];
      if (life <= 0) continue;
      const nextLife = life - dt;
      this.pLife[i] = nextLife;
      if (nextLife <= 0) continue;

      const idx = i * 3;
      this.pVel[idx + 1] -= 12 * dt;
      this.pPos[idx] += this.pVel[idx] * dt;
      this.pPos[idx + 1] += this.pVel[idx + 1] * dt;
      this.pPos[idx + 2] += this.pVel[idx + 2] * dt;

      const t = nextLife / this.pMaxLife[i];
      this._dummy.position.set(this.pPos[idx], this.pPos[idx + 1], this.pPos[idx + 2]);
      this._dummy.rotation.set(this.elapsed * 9 + i, this.elapsed * 7 + i, 0);
      this._dummy.scale.setScalar(t);
      this._dummy.updateMatrix();
      this.instParticles.setMatrixAt(pCount, this._dummy.matrix);
      this._color.setHex(this.pColor[i]).multiplyScalar(t);
      this.instParticles.setColorAt(pCount, this._color);
      pCount++;
    }
    this.flushInstanced(this.instParticles, pCount);

    // 2. Pooled Shockwave Rings
    let rCount = 0;
    for (let i = 0; i < MAX_RINGS; i++) {
      const life = this.rLife[i];
      if (life <= 0) continue;
      const nextLife = life - dt;
      this.rLife[i] = nextLife;
      if (nextLife <= 0) continue;

      const idx = i * 3;
      const prog = 1 - nextLife / this.rMaxLife[i];
      const s = 1 + prog * 2.6;
      this._dummy.position.set(this.rPos[idx], this.rPos[idx + 1], this.rPos[idx + 2]);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(s, 1, s);
      this._dummy.updateMatrix();
      this.instRings.setMatrixAt(rCount, this._dummy.matrix);
      this._color.setHex(this.rColor[i]).multiplyScalar(1 - prog);
      this.instRings.setColorAt(rCount, this._color);
      rCount++;
    }
    this.flushInstanced(this.instRings, rCount);

    // 3. Pooled Cannon Lasers
    let lCount = 0;
    for (let i = 0; i < MAX_LASERS; i++) {
      const life = this.lLife[i];
      if (life <= 0) continue;
      const nextLife = life - dt;
      this.lLife[i] = nextLife;
      if (nextLife <= 0) continue;

      const idx = i * 3;
      const t = nextLife / this.lMaxLife[i];
      this._dummy.position.set(this.lPos[idx], this.lPos[idx + 1], this.lPos[idx + 2]);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(t, t, 1);
      this._dummy.updateMatrix();
      this.instLasers.setMatrixAt(lCount, this._dummy.matrix);
      this._color.setHex(this.lColor[i]).multiplyScalar(t);
      this.instLasers.setColorAt(lCount, this._color);
      lCount++;
    }
    this.flushInstanced(this.instLasers, lCount);

    // 4. Pooled Capture Waves
    for (let t = 0; t < 6; t++) {
      const cw = this.captureWaves[t];
      if (!cw.active) continue;
      cw.life += dt;
      if (cw.life >= cw.maxLife) {
        cw.active = false;
        cw.mesh.visible = false;
        continue;
      }
      const prog = cw.life / cw.maxLife;
      cw.mesh.position.z = STRIKE_Z - prog * HIGHWAY_LENGTH * 0.88;
      cw.mat.opacity = (1 - prog) * 0.85;
    }
  }

  public handleResize(): void {
    if (!this.webglAvailable) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    if (this.bloomPass) {
      this.bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    }
  }

  public dispose(): void {
    this.clearDynamicVisuals();
    this.renderer?.dispose();
  }
}
