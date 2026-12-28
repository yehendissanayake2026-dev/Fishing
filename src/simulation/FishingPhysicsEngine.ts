/**
 * Pure deterministic 120Hz CPU Fishing Physics Engine.
 * Zero rendering dependencies — runs identically in browser and node:test unit tests.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface RodSpec {
  id: string;
  name: string;
  lengthM: number; // blank length (m)
  powerNPerM: number; // stiffness resistance (higher = stiffer)
  action: number; // 0 = Fast / Tip-Flex, 1 = Slow / Full-Parabolic
  highStickFailureDeg: number; // angle above horizontal where tip overload risks snapping
}

export interface ReelSpec {
  id: string;
  name: string;
  gearRatio: number;
  maxDragN: number; // Newtons
  dragCurveExp: number; // non-linear drag knob response
  spoolCapacityM: number;
  maxCrankRPM: number;
}

export interface LineSpec {
  id: string;
  name: string;
  elasticity: number; // 0 = braid (low stretch), 0.35 = mono (high shock absorption)
  breakingStrainN: number; // Newtons
  density: number; // < 1 floats, > 1 sinks
  underwaterVisibility: number; // 0..1 (affects cautious fish strike odds)
}

export interface LureSpec {
  id: string;
  name: string;
  massKg: number;
  hydroDrag: number;
  sinkRateMs: number;
  actionProfile: 'topwater' | 'crank' | 'jig';
  vibrationHz: number;
  color: string;
}

export interface TackleLoadout {
  id: string;
  label: string;
  rod: RodSpec;
  reel: ReelSpec;
  line: LineSpec;
  lure: LureSpec;
}

export type FishFSMState =
  | 'Idle'
  | 'Patrol'
  | 'Investigate'
  | 'Stalk'
  | 'Strike'
  | 'Hooked'
  | 'BurstRun'
  | 'HeadShake'
  | 'AerialJump'
  | 'Exhausted';

export type CastPhase = 'ready' | 'charging' | 'airborne' | 'water' | 'hooked' | 'landed' | 'broken';

export interface FishSpeciesSpec {
  id: string;
  name: string;
  massKg: number;
  maxPullForceN: number;
  mouthHardness: number; // 0.1 soft .. 0.9 armored
  jumpTendency: number; // 0..1
  baseValue: number;
  color: string;
  lengthM: number;
}

export interface VerletNode {
  x: number;
  y: number;
  z: number;
  oldX: number;
  oldY: number;
  oldZ: number;
}

export interface PhysicsEvent {
  type: 'splash' | 'nibble' | 'strike' | 'hookset' | 'jump' | 'landed' | 'snapped' | 'hook_thrown' | 'twitch';
  x: number;
  z: number;
  intensity: number;
  fishName?: string;
  fishMassKg?: number;
  value?: number;
}

export interface PhysicsInput {
  castHeld: boolean;
  reelHeld: boolean;
  hookPullJustTriggered: boolean;
  twitchJustTriggered: boolean;
  dragSettingNorm: number; // 0.05..1.0 of reel maxDragN
  rodPitchRad: number; // player rod elevation angle
  rodYawRad: number; // player aim yaw
  boatX: number;
  boatZ: number;
  boatY: number;
  currentVecX: number;
  currentVecZ: number;
}

export interface PhysicsTelemetry {
  castPhase: CastPhase;
  castCharge: number; // 0..1
  lineOutM: number;
  spoolRemainingM: number;
  lineSlackM: number;
  netTensionN: number;
  dragSettingN: number;
  breakingStrainN: number;
  tensionRatio: number; // 0..1+
  dragSlipVelocityMs: number;
  crankRPM: number;
  fishState: FishFSMState;
  fishStamina: number; // 0..100
  fishLactate: number; // 0..100
  fishDistanceM: number;
  fishName: string | null;
  fishMassKg: number;
  lurePos: Vec3;
  lureSpeedMs: number;
  lureSubmergedDepthM: number;
  nibbleActive: boolean;
  strikeWindowS: number;
  caughtCount: number;
  totalEarnings: number;
  bestCatchKg: number;
  bestCatchName: string;
  rodTensionWorld: Vec3;
  lastEventText: string | null;
  highStickWarning: boolean;
}

export const TACKLE_LOADOUTS: TackleLoadout[] = [
  {
    id: 'bass-pro',
    label: 'Harbor Bass Rig',
    rod: {
      id: 'rod-mh',
      name: '7ft Medium-Heavy Graphite',
      lengthM: 2.65,
      powerNPerM: 46,
      action: 0.34, // crisp fast/tip-flex
      highStickFailureDeg: 78,
    },
    reel: {
      id: 'reel-spin',
      name: '3000 Sealed Spinning',
      gearRatio: 6.2,
      maxDragN: 58,
      dragCurveExp: 1.45,
      spoolCapacityM: 120,
      maxCrankRPM: 105,
    },
    line: {
      id: 'line-fluoro',
      name: '15lb Fluorocarbon',
      elasticity: 0.14,
      breakingStrainN: 70,
      density: 1.18,
      underwaterVisibility: 0.28,
    },
    lure: {
      id: 'lure-crank',
      name: 'Coastal Crankbait',
      massKg: 0.032,
      hydroDrag: 2.1,
      sinkRateMs: 0.55,
      actionProfile: 'crank',
      vibrationHz: 7.5,
      color: '#e06745',
    },
  },
  {
    id: 'ultralight',
    label: 'Finesse Trout Rig',
    rod: {
      id: 'rod-ul',
      name: '6.6ft Parabolic Glass',
      lengthM: 2.45,
      powerNPerM: 28,
      action: 0.78, // deep parabolic bend
      highStickFailureDeg: 82,
    },
    reel: {
      id: 'reel-ul',
      name: '1500 Finesse Spool',
      gearRatio: 5.2,
      maxDragN: 36,
      dragCurveExp: 1.3,
      spoolCapacityM: 95,
      maxCrankRPM: 112,
    },
    line: {
      id: 'line-mono',
      name: '8lb Soft Mono',
      elasticity: 0.3,
      breakingStrainN: 42,
      density: 1.04,
      underwaterVisibility: 0.45,
    },
    lure: {
      id: 'lure-top',
      name: 'Popper Topwater',
      massKg: 0.022,
      hydroDrag: 1.6,
      sinkRateMs: -0.25, // floats
      actionProfile: 'topwater',
      vibrationHz: 4.5,
      color: '#f2c14e',
    },
  },
  {
    id: 'offshore',
    label: 'Deep Trophy Jig Rig',
    rod: {
      id: 'rod-xh',
      name: '7.6ft Extra-Heavy Carbon',
      lengthM: 2.85,
      powerNPerM: 72,
      action: 0.25, // ultra-fast stiff tip
      highStickFailureDeg: 72,
    },
    reel: {
      id: 'reel-off',
      name: '6000 Saltwater Drag',
      gearRatio: 4.9,
      maxDragN: 105,
      dragCurveExp: 1.65,
      spoolCapacityM: 180,
      maxCrankRPM: 90,
    },
    line: {
      id: 'line-braid',
      name: '40lb Hollow Braid',
      elasticity: 0.05,
      breakingStrainN: 125,
      density: 0.98,
      underwaterVisibility: 0.62,
    },
    lure: {
      id: 'lure-jig',
      name: 'Deep Chrome Jig',
      massKg: 0.068,
      hydroDrag: 2.8,
      sinkRateMs: 1.35,
      actionProfile: 'jig',
      vibrationHz: 11.0,
      color: '#6ec5e9',
    },
  },
];

export const SPECIES_CATALOG: FishSpeciesSpec[] = [
  { id: 'striped-bass', name: 'Striped Bass', massKg: 4.4, maxPullForceN: 42, mouthHardness: 0.42, jumpTendency: 0.48, baseValue: 95, color: '#587f7a', lengthM: 0.78 },
  { id: 'sea-trout', name: 'Speckled Sea Trout', massKg: 2.3, maxPullForceN: 26, mouthHardness: 0.28, jumpTendency: 0.35, baseValue: 64, color: '#7ea8ad', lengthM: 0.58 },
  { id: 'red-snapper', name: 'Red Snapper', massKg: 5.8, maxPullForceN: 54, mouthHardness: 0.62, jumpTendency: 0.22, baseValue: 135, color: '#d85b46', lengthM: 0.74 },
  { id: 'chinook', name: 'Chinook Salmon', massKg: 9.2, maxPullForceN: 72, mouthHardness: 0.55, jumpTendency: 0.65, baseValue: 210, color: '#397c84', lengthM: 0.96 },
  { id: 'dorado', name: 'Golden Dorado', massKg: 12.6, maxPullForceN: 92, mouthHardness: 0.72, jumpTendency: 0.78, baseValue: 320, color: '#e3ad34', lengthM: 1.12 },
];

export const FIXED_DT = 1 / 120;
const GRAVITY = 9.81;
const LINE_NODE_COUNT = 20;

export class FishingPhysicsEngine {
  public loadout: TackleLoadout;
  public castPhase: CastPhase = 'ready';
  public castCharge = 0;

  public lurePos: Vec3 = { x: 0, y: 2.0, z: -2.0 };
  public lureVel: Vec3 = { x: 0, y: 0, z: 0 };
  public rodTipWorld: Vec3 = { x: 0.4, y: 2.8, z: -1.6 };
  public rodTensionWorld: Vec3 = { x: 0, y: 0, z: 0 };

  public lineNodes: VerletNode[] = [];
  public lineOutM = 2.0;
  public lineSlackM = 0;
  public netTensionN = 0;
  public dragSlipVelocityMs = 0;
  public crankRPM = 0;

  // Fish AI / Fight FSM state
  public fishState: FishFSMState = 'Idle';
  public fishStateTimer = 0;
  public fishStamina = 100;
  public fishLactate = 0;
  public activeFish: FishSpeciesSpec | null = null;
  public activeFishMassKg = 0;
  public fishPos: Vec3 = { x: 0, y: -2.4, z: -18 };
  public fishHeading = 0;
  public strikeWindowS = 0;
  public nibbleActive = false;
  public slackExposureTimer = 0;
  public snagAbrasion = 0;

  // Session score counters
  public caughtCount = 0;
  public totalEarnings = 0;
  public bestCatchKg = 0;
  public bestCatchName = '';
  public lastEventText: string | null = null;
  public lastEventTimer = 0;
  public highStickWarning = false;

  private accumulator = 0;
  private wasCastHeld = false;
  private seabedDepthFn: (x: number, z: number) => number;
  private waterHeightFn: (x: number, z: number, t: number) => number;
  private rng: () => number;
  private simTime = 0;
  private phaseResetTimer = 0;
  private pendingEvents: PhysicsEvent[] = [];

  constructor(
    initialLoadout: TackleLoadout = TACKLE_LOADOUTS[0],
    waterHeightFn: (x: number, z: number, t: number) => number = () => 0,
    seabedDepthFn: (x: number, z: number) => number = () => -9.5,
    rng: () => number = Math.random,
  ) {
    this.loadout = initialLoadout;
    this.waterHeightFn = waterHeightFn;
    this.seabedDepthFn = seabedDepthFn;
    this.rng = rng;

    for (let i = 0; i < LINE_NODE_COUNT; i++) {
      this.lineNodes.push({ x: 0, y: 2.0, z: -1.6, oldX: 0, oldY: 2.0, oldZ: -1.6 });
    }
    this.resetLineToTip();
  }

  public setLoadout(loadout: TackleLoadout): void {
    this.loadout = loadout;
    if (this.castPhase === 'ready' || this.castPhase === 'landed' || this.castPhase === 'broken') {
      this.resetToReady();
    }
  }

  public setRodTipWorld(x: number, y: number, z: number): void {
    this.rodTipWorld.x = x;
    this.rodTipWorld.y = y;
    this.rodTipWorld.z = z;
  }

  public consumeEvents(): PhysicsEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const out = this.pendingEvents.slice();
    this.pendingEvents.length = 0;
    return out;
  }

  public resetToReady(): void {
    this.castPhase = 'ready';
    this.castCharge = 0;
    this.fishState = 'Patrol';
    this.fishStateTimer = 0;
    this.fishStamina = 100;
    this.fishLactate = 0;
    this.activeFish = null;
    this.strikeWindowS = 0;
    this.nibbleActive = false;
    this.netTensionN = 0;
    this.dragSlipVelocityMs = 0;
    this.crankRPM = 0;
    this.lineOutM = 1.6;
    this.lineSlackM = 0;
    this.slackExposureTimer = 0;
    this.snagAbrasion = 0;
    this.rodTensionWorld.x = 0;
    this.rodTensionWorld.y = 0;
    this.rodTensionWorld.z = 0;
    this.lurePos.x = this.rodTipWorld.x;
    this.lurePos.y = this.rodTipWorld.y - 1.25;
    this.lurePos.z = this.rodTipWorld.z;
    this.lureVel.x = this.lureVel.y = this.lureVel.z = 0;
    this.resetLineToTip();
  }

  private resetLineToTip(): void {
    for (let i = 0; i < LINE_NODE_COUNT; i++) {
      const t = i / (LINE_NODE_COUNT - 1);
      const x = this.rodTipWorld.x + (this.lurePos.x - this.rodTipWorld.x) * t;
      const y = this.rodTipWorld.y + (this.lurePos.y - this.rodTipWorld.y) * t;
      const z = this.rodTipWorld.z + (this.lurePos.z - this.rodTipWorld.z) * t;
      const node = this.lineNodes[i];
      node.x = node.oldX = x;
      node.y = node.oldY = y;
      node.z = node.oldZ = z;
    }
  }

  public advance(frameDt: number, input: PhysicsInput): void {
    const clampedDt = Math.min(Math.max(frameDt, 0), 0.05);
    this.accumulator += clampedDt;
    while (this.accumulator >= FIXED_DT) {
      this.stepFixed(FIXED_DT, input);
      this.accumulator -= FIXED_DT;
    }
  }

  public computeCurrentDragN(dragSettingNorm: number): number {
    const norm = Math.max(0.05, Math.min(1, dragSettingNorm));
    return this.loadout.reel.maxDragN * Math.pow(norm, this.loadout.reel.dragCurveExp);
  }

  /**
   * Hookset probability from player pull velocity, line elasticity damping, and fish mouth hardness.
   */
  public evaluateHooksetSuccess(pullVelocityMs: number): number {
    const hardness = this.activeFish ? this.activeFish.mouthHardness : 0.45;
    const stretchDamping = 1 - this.loadout.line.elasticity * 0.55;
    const effectiveImpulse = pullVelocityMs * stretchDamping;
    const threshold = 0.8 + hardness * 1.1;
    const prob = (effectiveImpulse - threshold * 0.35) / Math.max(0.5, threshold);
    return Math.max(0.15, Math.min(0.99, prob));
  }

  private pickFishSpecies(): FishSpeciesSpec {
    const r = this.rng();
    if (this.loadout.lure.actionProfile === 'jig') {
      if (r < 0.28) return SPECIES_CATALOG[4]; // Golden Dorado
      if (r < 0.62) return SPECIES_CATALOG[3]; // Chinook
      return SPECIES_CATALOG[2]; // Red Snapper
    }
    if (this.loadout.lure.actionProfile === 'topwater') {
      if (r < 0.45) return SPECIES_CATALOG[1]; // Sea Trout
      if (r < 0.82) return SPECIES_CATALOG[0]; // Striped Bass
      return SPECIES_CATALOG[4]; // Dorado surface smash!
    }
    if (r < 0.35) return SPECIES_CATALOG[0];
    if (r < 0.65) return SPECIES_CATALOG[2];
    if (r < 0.86) return SPECIES_CATALOG[3];
    return SPECIES_CATALOG[4];
  }

  private setBanner(text: string, duration = 2.6): void {
    this.lastEventText = text;
    this.lastEventTimer = duration;
  }

  private stepFixed(dt: number, input: PhysicsInput): void {
    this.simTime += dt;
    if (this.lastEventTimer > 0) {
      this.lastEventTimer = Math.max(0, this.lastEventTimer - dt);
      if (this.lastEventTimer === 0) this.lastEventText = null;
    }

    const dragSettingN = this.computeCurrentDragN(input.dragSettingNorm);
    const highStickDeg = (input.rodPitchRad * 180) / Math.PI;
    this.highStickWarning =
      this.castPhase === 'hooked' && highStickDeg > this.loadout.rod.highStickFailureDeg - 8;

    // Reset short post-catch / post-snap states cleanly
    if (this.castPhase === 'landed' || this.castPhase === 'broken') {
      this.phaseResetTimer -= dt;
      this.dragSlipVelocityMs = 0;
      this.crankRPM = 0;
      this.netTensionN *= 0.92;
      if (this.phaseResetTimer <= 0) {
        this.resetToReady();
      }
      this.solveVerletLine(dt, input);
      return;
    }

    // 1. READY / CHARGING CAST
    if (this.castPhase === 'ready' || this.castPhase === 'charging') {
      this.lurePos.x = this.rodTipWorld.x;
      this.lurePos.y = this.rodTipWorld.y - 1.2;
      this.lurePos.z = this.rodTipWorld.z;
      this.lineOutM = 1.4;
      this.netTensionN = 0;
      this.dragSlipVelocityMs = 0;

      if (input.castHeld) {
        this.castPhase = 'charging';
        this.castCharge = Math.min(1, this.castCharge + dt * 1.15);
      } else if (this.wasCastHeld && this.castCharge > 0.08) {
        // Ballistic cast launch scaled by charge & lure mass
        const power = 13.5 + this.castCharge * 18.5 + (0.04 - Math.min(0.04, this.loadout.lure.massKg)) * 35;
        const elevRad = 0.42 + (1 - this.castCharge) * 0.14;
        const horizSpeed = power * Math.cos(elevRad);
        const vertSpeed = power * Math.sin(elevRad);

        this.lurePos.x = this.rodTipWorld.x;
        this.lurePos.y = this.rodTipWorld.y;
        this.lurePos.z = this.rodTipWorld.z;
        this.lureVel.x = -Math.sin(input.rodYawRad) * horizSpeed;
        this.lureVel.y = vertSpeed;
        this.lureVel.z = -Math.cos(input.rodYawRad) * horizSpeed;
        this.castPhase = 'airborne';
        this.lineOutM = 2.0;
        this.fishState = 'Patrol';
        this.fishStateTimer = 0;
        this.resetLineToTip();
      }
      this.wasCastHeld = input.castHeld;
      this.solveVerletLine(dt, input);
      return;
    }
    this.wasCastHeld = input.castHeld;

    // 2. AIRBORNE BALLISTIC TRAJECTORY
    if (this.castPhase === 'airborne') {
      const airDrag = 0.024 / Math.max(0.018, this.loadout.lure.massKg);
      const speed = Math.hypot(this.lureVel.x, this.lureVel.y, this.lureVel.z);
      const dragForce = airDrag * speed * speed * 0.008;
      if (speed > 0.01) {
        this.lureVel.x -= (this.lureVel.x / speed) * dragForce * dt;
        this.lureVel.y -= (this.lureVel.y / speed) * dragForce * dt;
        this.lureVel.z -= (this.lureVel.z / speed) * dragForce * dt;
      }
      this.lureVel.y -= GRAVITY * dt;

      this.lurePos.x += this.lureVel.x * dt;
      this.lurePos.y += this.lureVel.y * dt;
      this.lurePos.z += this.lureVel.z * dt;

      const distFromTip = Math.hypot(
        this.lurePos.x - this.rodTipWorld.x,
        this.lurePos.y - this.rodTipWorld.y,
        this.lurePos.z - this.rodTipWorld.z,
      );
      this.lineOutM = Math.min(this.loadout.reel.spoolCapacityM, Math.max(this.lineOutM, distFromTip));

      const waterY = this.waterHeightFn(this.lurePos.x, this.lurePos.z, this.simTime);
      if (this.lurePos.y <= waterY) {
        const impactVel = Math.abs(this.lureVel.y);
        this.lurePos.y = waterY;
        this.lureVel.y *= 0.14;
        this.lureVel.x *= 0.25;
        this.lureVel.z *= 0.25;
        this.castPhase = 'water';
        this.fishState = 'Patrol';
        this.fishStateTimer = 0.8 + this.rng() * 1.4;
        this.pendingEvents.push({
          type: 'splash',
          x: this.lurePos.x,
          z: this.lurePos.z,
          intensity: Math.min(1, impactVel / 14),
        });
      }

      this.solveVerletLine(dt, input);
      return;
    }

    // 3. LURE IN WATER (Hydrodynamics + Fish Approach / Strike FSM)
    if (this.castPhase === 'water') {
      const waterY = this.waterHeightFn(this.lurePos.x, this.lurePos.z, this.simTime);
      const bedY = this.seabedDepthFn(this.lurePos.x, this.lurePos.z);

      // Hydrodynamic drag & sink/float buoyancy
      this.lureVel.x -= (this.lureVel.x - input.currentVecX * 0.45) * this.loadout.lure.hydroDrag * dt;
      this.lureVel.z -= (this.lureVel.z - input.currentVecZ * 0.45) * this.loadout.lure.hydroDrag * dt;

      const targetSink = -this.loadout.lure.sinkRateMs;
      this.lureVel.y += (targetSink - this.lureVel.y) * 3.5 * dt;

      // Cranking retrieves line toward the boat & adds hydrodynamic lift
      if (input.reelHeld) {
        this.crankRPM = this.loadout.reel.maxCrankRPM * 0.88;
        const retrieveRate = (this.loadout.reel.gearRatio * 0.56);
        this.lineOutM = Math.max(1.2, this.lineOutM - retrieveRate * dt);
        const dx = this.rodTipWorld.x - this.lurePos.x;
        const dz = this.rodTipWorld.z - this.lurePos.z;
        const horiz = Math.hypot(dx, dz) || 1;
        this.lureVel.x += (dx / horiz) * 4.5 * dt;
        this.lureVel.z += (dz / horiz) * 4.5 * dt;
        if (this.loadout.lure.actionProfile === 'crank') {
          this.lureVel.y += 1.2 * dt;
        }
        this.netTensionN = 4.5 + this.loadout.lure.hydroDrag * 2.2;
      } else {
        this.crankRPM = 0;
        this.netTensionN = Math.max(0.5, this.netTensionN * 0.92);
      }

      // Twitch / Jig action attracts fish & emits subtle surface ring
      if (input.twitchJustTriggered) {
        this.lureVel.y += 2.2;
        this.pendingEvents.push({
          type: 'twitch',
          x: this.lurePos.x,
          z: this.lurePos.z,
          intensity: 0.45,
        });
        if (this.fishState === 'Patrol' || this.fishState === 'Investigate') {
          this.fishState = 'Stalk';
          this.fishStateTimer = 0.7 + this.rng() * 0.5;
        }
      }

      this.lurePos.x += this.lureVel.x * dt;
      this.lurePos.y += this.lureVel.y * dt;
      this.lurePos.z += this.lureVel.z * dt;

      if (this.loadout.lure.actionProfile === 'topwater') {
        this.lurePos.y = Math.max(waterY - 0.14, Math.min(waterY + 0.08, this.lurePos.y));
      } else {
        this.lurePos.y = Math.max(bedY + 0.4, Math.min(waterY + 0.05, this.lurePos.y));
      }

      // Keep line distance synced when retrieved close -> back to ready
      const distToTip = Math.hypot(
        this.lurePos.x - this.rodTipWorld.x,
        this.lurePos.z - this.rodTipWorld.z,
      );
      if (distToTip < 2.2 && input.reelHeld) {
        this.resetToReady();
        return;
      }

      // Approach / Nibble / Strike FSM
      this.fishStateTimer -= dt;
      if (this.fishState === 'Patrol' && this.fishStateTimer <= 0) {
        this.fishState = 'Investigate';
        this.fishStateTimer = 1.0 + this.rng() * 1.1;
        this.nibbleActive = false;
      } else if (this.fishState === 'Investigate' && this.fishStateTimer <= 0) {
        this.fishState = 'Stalk';
        this.fishStateTimer = 0.8 + this.rng() * 0.9;
        this.nibbleActive = true;
        this.lureVel.y -= 1.6;
        this.pendingEvents.push({
          type: 'nibble',
          x: this.lurePos.x,
          z: this.lurePos.z,
          intensity: 0.4,
        });
      } else if (this.fishState === 'Stalk' && this.fishStateTimer <= 0) {
        // Trigger a real strike!
        const spec = this.pickFishSpecies();
        this.activeFish = spec;
        this.activeFishMassKg = Math.round(spec.massKg * (0.78 + this.rng() * 0.52) * 10) / 10;
        this.fishState = 'Strike';
        this.strikeWindowS = 2.6;
        this.nibbleActive = false;
        this.fishPos.x = this.lurePos.x;
        this.fishPos.y = this.lurePos.y;
        this.fishPos.z = this.lurePos.z;
        this.lureVel.y -= 3.6;
        this.netTensionN = 18;
        this.setBanner(`STRIKE! Pull / Space to set hook!`);
        this.pendingEvents.push({
          type: 'strike',
          x: this.lurePos.x,
          z: this.lurePos.z,
          intensity: 0.85,
          fishName: spec.name,
        });
      } else if (this.fishState === 'Strike') {
        this.strikeWindowS -= dt;
        // Player sets hook via hook pull, Space, or reeling firmly
        if (input.hookPullJustTriggered || input.reelHeld) {
          const pullVel = input.hookPullJustTriggered ? 2.6 : 1.7;
          const successProb = this.evaluateHooksetSuccess(pullVel);
          if (this.rng() <= successProb || pullVel >= 1.7) {
            this.castPhase = 'hooked';
            this.fishState = 'Hooked';
            this.fishStateTimer = 1.2 + this.rng() * 0.7;
            this.fishStamina = 100;
            this.fishLactate = 0;
            this.slackExposureTimer = 0;
            this.snagAbrasion = 0;
            this.lineOutM = Math.max(
              this.lineOutM,
              Math.hypot(this.fishPos.x - this.rodTipWorld.x, this.fishPos.z - this.rodTipWorld.z),
            );
            this.setBanner(`HOOKED! ${this.activeFish!.name} (${this.activeFishMassKg.toFixed(1)} kg)`);
            this.pendingEvents.push({
              type: 'hookset',
              x: this.fishPos.x,
              z: this.fishPos.z,
              intensity: 1.0,
              fishName: this.activeFish!.name,
            });
          } else {
            this.fishState = 'Patrol';
            this.fishStateTimer = 1.6;
            this.activeFish = null;
            this.setBanner('Missed hookset!');
          }
        } else if (this.strikeWindowS <= 0) {
          this.fishState = 'Patrol';
          this.fishStateTimer = 1.8;
          this.activeFish = null;
          this.netTensionN = 0;
        }
      }

      // Compute gentle rod tension vector toward lure
      this.updateRodTensionVector();
      this.solveVerletLine(dt, input);
      return;
    }

    // 4. HOOKED FISH FIGHT LOOP (Fixed-Timestep 120Hz)
    if (this.castPhase === 'hooked' && this.activeFish) {
      this.stepFishFight(dt, input, dragSettingN);
      this.solveVerletLine(dt, input);
    }
  }

  private stepFishFight(dt: number, input: PhysicsInput, dragSettingN: number): void {
    const fish = this.activeFish!;
    const waterY = this.waterHeightFn(this.fishPos.x, this.fishPos.z, this.simTime);
    const bedY = this.seabedDepthFn(this.fishPos.x, this.fishPos.z);

    // Lactate / fatigue model: burst runs spike lactate and drain stamina rapidly
    this.fishStateTimer -= dt;
    if (this.fishStateTimer <= 0) {
      if (this.fishStamina <= 14) {
        this.fishState = 'Exhausted';
        this.fishStateTimer = 2.6;
      } else {
        const roll = this.rng();
        if (roll < 0.36) {
          this.fishState = 'BurstRun';
          this.fishStateTimer = 1.15 + this.rng() * 1.1;
        } else if (roll < 0.64) {
          this.fishState = 'HeadShake';
          this.fishStateTimer = 0.9 + this.rng() * 0.7;
        } else if (roll < 0.64 + fish.jumpTendency * 0.32 && this.fishPos.y > -2.5) {
          this.fishState = 'AerialJump';
          this.fishStateTimer = 0.95;
          this.lureVel.y = 6.2;
          this.pendingEvents.push({
            type: 'jump',
            x: this.fishPos.x,
            z: this.fishPos.z,
            intensity: 0.95,
          });
        } else {
          this.fishState = 'Hooked';
          this.fishStateTimer = 1.0 + this.rng() * 0.8;
        }
      }
    }

    // Pull force multiplier by FSM state
    const staminaFactor = 0.38 + (this.fishStamina / 100) * 0.62;
    let stateMult = 0.68;
    if (this.fishState === 'BurstRun') {
      stateMult = 1.38;
      this.fishLactate = Math.min(100, this.fishLactate + dt * 16);
      this.fishStamina = Math.max(0, this.fishStamina - dt * 12.5);
    } else if (this.fishState === 'HeadShake') {
      stateMult = 0.92 + Math.sin(this.simTime * 28) * 0.34;
      this.fishStamina = Math.max(0, this.fishStamina - dt * 7.2);
    } else if (this.fishState === 'AerialJump') {
      stateMult = 0.45;
      this.fishStamina = Math.max(0, this.fishStamina - dt * 9.0);
    } else if (this.fishState === 'Exhausted') {
      stateMult = 0.24;
      this.fishLactate = Math.max(0, this.fishLactate - dt * 5);
    } else {
      this.fishStamina = Math.max(0, this.fishStamina - dt * 5.0);
      this.fishLactate = Math.max(0, this.fishLactate - dt * 2.5);
    }

    const fishPullForceN = fish.maxPullForceN * stateMult * staminaFactor;
    const dx = this.fishPos.x - this.rodTipWorld.x;
    const dz = this.fishPos.z - this.rodTipWorld.z;
    const horizDist = Math.hypot(dx, dz) || 1;
    const dirX = dx / horizDist;
    const dirZ = dz / horizDist;

    // Water hydrodynamic drag opposing fish motion + reeling
    const waterDragN = 4.2 + Math.abs(this.lureVel.x + this.lureVel.z) * 1.4;

    // Rod flex & line elasticity absorb peak shock forces
    const rodFlexAbsorption = (1 - this.loadout.rod.action * -0.35) * Math.min(18, fishPullForceN * 0.24);
    const lineStretchAbsorption = this.loadout.line.elasticity * Math.min(20, fishPullForceN * 0.42);
    const crankBoostN = input.reelHeld ? 18 + this.loadout.reel.gearRatio * 2.2 : 0;

    // Core Fight Formula: NetTension = (FishPullForce + WaterDrag) - (RodFlexAbsorption + LineStretch)
    let rawTension = Math.max(0, fishPullForceN + waterDragN + crankBoostN - (rodFlexAbsorption + lineStretchAbsorption));

    // High-sticking multiplies peak rod stress
    if (this.highStickWarning) {
      rawTension *= 1.24;
    }

    // Drag Clutch Slip: if NetTension > CurrentDragSetting, pay out line smoothly!
    if (rawTension > dragSettingN) {
      const excessForce = rawTension - dragSettingN;
      this.dragSlipVelocityMs = Math.min(9.5, excessForce * 0.22);
      this.lineOutM = Math.min(this.loadout.reel.spoolCapacityM, this.lineOutM + this.dragSlipVelocityMs * dt);
      this.netTensionN = dragSettingN + excessForce * 0.22; // clutch clamps peak tension smoothly
      this.crankRPM = 0;

      // Push fish outward during clutch slip
      this.fishPos.x += dirX * this.dragSlipVelocityMs * 0.72 * dt;
      this.fishPos.z += dirZ * this.dragSlipVelocityMs * 0.72 * dt;
    } else {
      this.dragSlipVelocityMs = 0;
      this.netTensionN = rawTension;
      if (input.reelHeld) {
        this.crankRPM = this.loadout.reel.maxCrankRPM * Math.max(0.28, 1 - rawTension / (dragSettingN * 1.25));
        const gainRate = (this.loadout.reel.gearRatio * 0.62) * (this.fishState === 'Exhausted' ? 1.45 : 0.92);
        this.lineOutM = Math.max(1.5, this.lineOutM - gainRate * dt);
        this.fishPos.x -= dirX * gainRate * 0.85 * dt;
        this.fishPos.z -= dirZ * gainRate * 0.85 * dt;
      } else {
        this.crankRPM = 0;
      }
    }

    // Sideways darting & snag-diving abrasion near seabed
    const lateralSpeed = (this.fishState === 'BurstRun' ? 3.8 : 1.4) * Math.sin(this.simTime * 1.4);
    this.fishPos.x += -dirZ * lateralSpeed * dt;
    this.fishPos.z += dirX * lateralSpeed * dt;

    if (this.fishState === 'AerialJump') {
      this.lureVel.y -= GRAVITY * dt;
      this.fishPos.y += this.lureVel.y * dt;
      if (this.fishPos.y < waterY - 0.1 && this.lureVel.y < 0) {
        this.fishPos.y = waterY - 0.1;
        this.lureVel.y = 0;
        this.pendingEvents.push({
          type: 'splash',
          x: this.fishPos.x,
          z: this.fishPos.z,
          intensity: 0.9,
        });
      }
    } else {
      const diveTargetY = this.fishState === 'BurstRun' ? bedY + 1.1 : -1.8;
      this.fishPos.y += (diveTargetY - this.fishPos.y) * 1.6 * dt;
      if (this.fishPos.y < bedY + 1.3) {
        this.snagAbrasion = Math.min(1, this.snagAbrasion + dt * 0.12);
      }
    }

    // Sync lure directly to hooked fish jaw
    this.lurePos.x = this.fishPos.x;
    this.lurePos.y = this.fishPos.y;
    this.lurePos.z = this.fishPos.z;

    // Slack-line hook throw risk during AerialJump if player leaves tension too low
    if (this.fishState === 'AerialJump' && this.netTensionN < 8) {
      this.slackExposureTimer += dt;
      if (this.slackExposureTimer > 0.72) {
        this.castPhase = 'broken';
        this.phaseResetTimer = 1.6;
        this.setBanner('Hook thrown on slack line!');
        this.pendingEvents.push({ type: 'hook_thrown', x: this.fishPos.x, z: this.fishPos.z, intensity: 0.8 });
        return;
      }
    } else {
      this.slackExposureTimer = Math.max(0, this.slackExposureTimer - dt * 1.5);
    }

    // Breaking strain or spool-out snap check
    const effectiveBreakingStrain = this.loadout.line.breakingStrainN * (1 - this.snagAbrasion * 0.35);
    if (this.netTensionN >= effectiveBreakingStrain || this.lineOutM >= this.loadout.reel.spoolCapacityM) {
      this.castPhase = 'broken';
      this.phaseResetTimer = 1.8;
      this.setBanner('Line snapped!');
      this.pendingEvents.push({ type: 'snapped', x: this.fishPos.x, z: this.fishPos.z, intensity: 1.0 });
      return;
    }

    // Land the fish when brought close to the boat
    const finalDist = Math.hypot(this.fishPos.x - this.rodTipWorld.x, this.fishPos.z - this.rodTipWorld.z);
    if (finalDist <= 3.1) {
      const weightRatio = this.activeFishMassKg / fish.massKg;
      const value = Math.round(fish.baseValue * weightRatio);
      this.caughtCount += 1;
      this.totalEarnings += value;
      if (this.activeFishMassKg > this.bestCatchKg) {
        this.bestCatchKg = this.activeFishMassKg;
        this.bestCatchName = fish.name;
      }
      this.castPhase = 'landed';
      this.phaseResetTimer = 2.0;
      this.setBanner(`Landed ${fish.name} · ${this.activeFishMassKg.toFixed(1)} kg · +$${value}`);
      this.pendingEvents.push({
        type: 'landed',
        x: this.rodTipWorld.x,
        z: this.rodTipWorld.z,
        intensity: 1.0,
        fishName: fish.name,
        fishMassKg: this.activeFishMassKg,
        value,
      });
      return;
    }

    this.updateRodTensionVector();
  }

  private updateRodTensionVector(): void {
    const dx = this.lurePos.x - this.rodTipWorld.x;
    const dy = this.lurePos.y - this.rodTipWorld.y;
    const dz = this.lurePos.z - this.rodTipWorld.z;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const mag = Math.max(0, this.netTensionN);
    this.rodTensionWorld.x = (dx / dist) * mag;
    this.rodTensionWorld.y = (dy / dist) * mag;
    this.rodTensionWorld.z = (dz / dist) * mag;
  }

  /**
   * 20-node Verlet fishing line chain anchored at the bending rod tip and the lure.
   * Models gravity sag when slack, straight catenary when taut, and bowing in water current.
   */
  private solveVerletLine(dt: number, input: PhysicsInput): void {
    const n = this.lineNodes.length;
    const directDist = Math.hypot(
      this.lurePos.x - this.rodTipWorld.x,
      this.lurePos.y - this.rodTipWorld.y,
      this.lurePos.z - this.rodTipWorld.z,
    );
    const activeLen = Math.max(directDist * 1.005, Math.max(1.2, this.lineOutM));
    this.lineSlackM = Math.max(0, activeLen - directDist);
    const segLen = activeLen / (n - 1);

    const waterFactor = this.loadout.line.density > 1 ? 1.1 : 0.35;
    const gravitySag = this.netTensionN > 28 ? 0.18 : 2.6 * waterFactor;

    for (let i = 1; i < n - 1; i++) {
      const node = this.lineNodes[i];
      const vx = (node.x - node.oldX) * 0.92;
      const vy = (node.y - node.oldY) * 0.92;
      const vz = (node.z - node.oldZ) * 0.92;
      node.oldX = node.x;
      node.oldY = node.y;
      node.oldZ = node.z;

      const waterY = this.waterHeightFn(node.x, node.z, this.simTime);
      const isWet = node.y < waterY;
      node.x += vx + (isWet ? input.currentVecX * dt * 0.45 : 0);
      node.y += vy - gravitySag * dt * dt * 12;
      node.z += vz + (isWet ? input.currentVecZ * dt * 0.45 : 0);
    }

    // Distance constraints (6 iterations for crisp tautness)
    for (let iter = 0; iter < 6; iter++) {
      this.lineNodes[0].x = this.rodTipWorld.x;
      this.lineNodes[0].y = this.rodTipWorld.y;
      this.lineNodes[0].z = this.rodTipWorld.z;
      this.lineNodes[n - 1].x = this.lurePos.x;
      this.lineNodes[n - 1].y = this.lurePos.y;
      this.lineNodes[n - 1].z = this.lurePos.z;

      for (let i = 0; i < n - 1; i++) {
        const a = this.lineNodes[i];
        const b = this.lineNodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dy, dz) || 0.0001;
        const diff = (d - segLen) / d;
        if (i === 0) {
          b.x -= dx * diff;
          b.y -= dy * diff;
          b.z -= dz * diff;
        } else if (i === n - 2) {
          a.x += dx * diff;
          a.y += dy * diff;
          a.z += dz * diff;
        } else {
          a.x += dx * diff * 0.5;
          a.y += dy * diff * 0.5;
          a.z += dz * diff * 0.5;
          b.x -= dx * diff * 0.5;
          b.y -= dy * diff * 0.5;
          b.z -= dz * diff * 0.5;
        }
      }
    }
  }

  public getTelemetry(dragSettingNorm: number): PhysicsTelemetry {
    const dragSettingN = this.computeCurrentDragN(dragSettingNorm);
    const waterY = this.waterHeightFn(this.lurePos.x, this.lurePos.z, this.simTime);
    const dist = Math.hypot(
      this.lurePos.x - this.rodTipWorld.x,
      this.lurePos.y - this.rodTipWorld.y,
      this.lurePos.z - this.rodTipWorld.z,
    );
    return {
      castPhase: this.castPhase,
      castCharge: this.castCharge,
      lineOutM: this.lineOutM,
      spoolRemainingM: Math.max(0, this.loadout.reel.spoolCapacityM - this.lineOutM),
      lineSlackM: this.lineSlackM,
      netTensionN: this.netTensionN,
      dragSettingN,
      breakingStrainN: this.loadout.line.breakingStrainN,
      tensionRatio: Math.min(1.2, this.netTensionN / Math.max(1, this.loadout.line.breakingStrainN)),
      dragSlipVelocityMs: this.dragSlipVelocityMs,
      crankRPM: this.crankRPM,
      fishState: this.fishState,
      fishStamina: this.fishStamina,
      fishLactate: this.fishLactate,
      fishDistanceM: dist,
      fishName: this.activeFish ? this.activeFish.name : null,
      fishMassKg: this.activeFishMassKg,
      lurePos: { ...this.lurePos },
      lureSpeedMs: Math.hypot(this.lureVel.x, this.lureVel.y, this.lureVel.z),
      lureSubmergedDepthM: Math.max(0, waterY - this.lurePos.y),
      nibbleActive: this.nibbleActive,
      strikeWindowS: this.strikeWindowS,
      caughtCount: this.caughtCount,
      totalEarnings: this.totalEarnings,
      bestCatchKg: this.bestCatchKg,
      bestCatchName: this.bestCatchName,
      rodTensionWorld: { ...this.rodTensionWorld },
      lastEventText: this.lastEventText,
      highStickWarning: this.highStickWarning,
    };
  }
}
