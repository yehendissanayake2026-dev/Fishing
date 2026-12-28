import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FishingPhysicsEngine,
  FIXED_DT,
  SPECIES_CATALOG,
  TACKLE_LOADOUTS,
  type PhysicsInput,
} from './FishingPhysicsEngine';

function baseInput(overrides: Partial<PhysicsInput> = {}): PhysicsInput {
  return {
    castHeld: false,
    reelHeld: false,
    hookPullJustTriggered: false,
    twitchJustTriggered: false,
    dragSettingNorm: 0.55,
    rodPitchRad: 0.48,
    rodYawRad: 0,
    boatX: 0,
    boatZ: 0,
    boatY: 0,
    currentVecX: 0.4,
    currentVecZ: 0.1,
    ...overrides,
  };
}

test('ballistic cast launches lure airborne and lands with splash event', () => {
  const engine = new FishingPhysicsEngine(TACKLE_LOADOUTS[0], () => 0, () => -10, () => 0.25);

  // Charge cast for 0.6s
  for (let i = 0; i < 72; i++) {
    engine.advance(FIXED_DT, baseInput({ castHeld: true }));
  }
  assert.equal(engine.castPhase, 'charging');
  assert.ok(engine.castCharge > 0.5);

  // Release cast -> airborne
  engine.advance(FIXED_DT, baseInput({ castHeld: false }));
  assert.equal(engine.castPhase, 'airborne');

  // Step until water impact splash
  let splashed = false;
  for (let i = 0; i < 420; i++) {
    engine.advance(FIXED_DT, baseInput());
    const events = engine.consumeEvents();
    if (events.some((e) => e.type === 'splash')) {
      splashed = true;
      break;
    }
  }
  assert.equal(splashed, true);
  assert.equal(engine.castPhase, 'water');
  assert.ok(engine.lurePos.z < -8, 'lure should travel forward downrange');
});

test('drag curve scales non-linearly and hookset reacts to line elasticity', () => {
  const monoRig = new FishingPhysicsEngine(TACKLE_LOADOUTS[1]); // 0.30 elasticity
  const braidRig = new FishingPhysicsEngine(TACKLE_LOADOUTS[2]); // 0.05 elasticity
  const lowDrag = braidRig.computeCurrentDragN(0.25);
  const fullDrag = braidRig.computeCurrentDragN(1.0);
  assert.ok(fullDrag > lowDrag * 4);

  monoRig.activeFish = SPECIES_CATALOG[3];
  braidRig.activeFish = SPECIES_CATALOG[3];
  assert.ok(
    braidRig.evaluateHooksetSuccess(1.6) > monoRig.evaluateHooksetSuccess(1.6),
    'low-stretch braid should transmit stronger hookset impulse than stretchy mono',
  );
});

test('drag clutch slips and pays out line smoothly instead of snapping instantly', () => {
  const engine = new FishingPhysicsEngine(TACKLE_LOADOUTS[0], () => 0, () => -12, () => 0.1);
  engine.castPhase = 'hooked';
  engine.activeFish = SPECIES_CATALOG[4]; // Golden Dorado (92N max pull)
  engine.activeFishMassKg = 14.0;
  engine.fishState = 'BurstRun';
  engine.fishStateTimer = 3.0;
  engine.fishStamina = 100;
  engine.fishPos = { x: 0, y: -2.0, z: -22 };
  engine.lineOutM = 22;

  const startLineOut = engine.lineOutM;
  // Set light drag (20%) while fish surges
  for (let i = 0; i < 60; i++) {
    engine.advance(FIXED_DT, baseInput({ dragSettingNorm: 0.2 }));
  }
  assert.equal(engine.castPhase, 'hooked', 'drag clutch should protect line from snapping');
  assert.ok(engine.dragSlipVelocityMs > 0, 'drag clutch should emit positive slip velocity');
  assert.ok(engine.lineOutM > startLineOut, 'line should pay out during drag slip');
});

test('Verlet line anchors stay pinned to bending rod tip and lure with finite coordinates', () => {
  const engine = new FishingPhysicsEngine(TACKLE_LOADOUTS[0]);
  engine.setRodTipWorld(0.6, 3.1, -1.8);
  engine.castPhase = 'water';
  engine.lurePos = { x: 2.0, y: -1.5, z: -16.0 };
  engine.lineOutM = 18.0;

  for (let i = 0; i < 30; i++) {
    engine.advance(FIXED_DT, baseInput());
  }

  const first = engine.lineNodes[0];
  const last = engine.lineNodes[engine.lineNodes.length - 1];
  assert.ok(Math.hypot(first.x - 0.6, first.y - 3.1, first.z + 1.8) < 0.001);
  assert.ok(Math.hypot(last.x - engine.lurePos.x, last.y - engine.lurePos.y, last.z - engine.lurePos.z) < 0.001);
  for (const node of engine.lineNodes) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z));
  }
});

test('full strike -> hookset -> exhausted fight -> landed fish awards value', () => {
  const engine = new FishingPhysicsEngine(TACKLE_LOADOUTS[2], () => 0, () => -10, () => 0.15);
  engine.setRodTipWorld(0.3, 2.7, -1.5);
  engine.castPhase = 'water';
  engine.lurePos = { x: 0, y: -0.5, z: -10 };
  engine.lineOutM = 10;
  engine.fishState = 'Stalk';
  engine.fishStateTimer = 0.05;

  // Trigger strike
  let struck = false;
  for (let i = 0; i < 40; i++) {
    engine.advance(FIXED_DT, baseInput());
    if (engine.consumeEvents().some((e) => e.type === 'strike')) {
      struck = true;
      break;
    }
  }
  assert.equal(struck, true);
  assert.equal(engine.fishState, 'Strike');

  // Set hook
  engine.advance(FIXED_DT, baseInput({ hookPullJustTriggered: true, reelHeld: true }));
  assert.equal(engine.castPhase, 'hooked');

  // Tire fish out and reel in
  engine.fishStamina = 5;
  engine.fishState = 'Exhausted';
  engine.fishStateTimer = 10;
  let landed = false;
  for (let i = 0; i < 800; i++) {
    engine.advance(FIXED_DT, baseInput({ reelHeld: true, dragSettingNorm: 0.85 }));
    if (engine.consumeEvents().some((e) => e.type === 'landed')) {
      landed = true;
      break;
    }
  }
  assert.equal(landed, true);
  assert.equal(engine.caughtCount, 1);
  assert.ok(engine.totalEarnings > 0);
});

test('slack line during aerial jump throws the hook', () => {
  const engine = new FishingPhysicsEngine(TACKLE_LOADOUTS[0], () => 0, () => -10, () => 0.5);
  engine.castPhase = 'hooked';
  engine.activeFish = SPECIES_CATALOG[1];
  engine.activeFishMassKg = 2.0;
  engine.fishState = 'AerialJump';
  engine.fishStateTimer = 2.0;
  engine.fishPos = { x: 0, y: 1.5, z: -15 };
  engine.netTensionN = 0;

  // Low tension while fish jumps should throw hook after exposure timer
  let thrown = false;
  for (let i = 0; i < 200; i++) {
    engine.fishState = 'AerialJump';
    engine.fishStateTimer = 2.0;
    engine.fishStamina = 100;
    engine.activeFish = { ...SPECIES_CATALOG[1], maxPullForceN: 4 }; // low pull = slack
    engine.advance(FIXED_DT, baseInput({ reelHeld: false }));
    if (engine.consumeEvents().some((e) => e.type === 'hook_thrown')) {
      thrown = true;
      break;
    }
  }
  assert.equal(thrown, true);
  assert.equal(engine.castPhase, 'broken');
});
