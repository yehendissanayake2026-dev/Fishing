import * as THREE from 'three/webgpu';
import {
  clamp,
  color,
  cos,
  float,
  mix,
  positionWorld,
  sin,
  smoothstep,
  time,
  uniform,
  vec3,
} from 'three/tsl';
import { computeFlexedRodTipLocal, createRodFlexMaterial, type RodFlexMaterialResult } from '../simulation/RodFlexMaterial';
import type { TackleLoadout, VerletNode } from '../simulation/FishingPhysicsEngine';

export interface HarborWorldScene {
  scene: THREE.Scene;
  boatGroup: THREE.Group;
  rodPivot: THREE.Group;
  rodFlex: RodFlexMaterialResult;
  reelCrank: THREE.Group;
  lureMesh: THREE.Group;
  lureBodyMat: THREE.MeshStandardNodeMaterial;
  uLureColor: { value: THREE.Color };
  hookedFishGroup: THREE.Group;
  hookedFishMat: THREE.MeshStandardNodeMaterial;
  uHookedFishColor: { value: THREE.Color };
  lineMesh: THREE.Line;
  lighthouseBeam: THREE.Group;
  getBentRodTipWorld: (out: THREE.Vector3) => THREE.Vector3;
  updateRodAndLine: (
    tensionWorld: THREE.Vector3,
    loadout: TackleLoadout,
    rodPitchRad: number,
    rodYawRad: number,
    crankRPM: number,
    lineNodes: VerletNode[],
    lineTensionRatio: number,
    dt: number,
  ) => void;
  updateEnvironment: (timeS: number, sunsetT: number) => void;
  setUnderwaterAmount: (uwAmount: number) => void;
  dispose: () => void;
}

const _localTension = new THREE.Vector3();
const _invQuat = new THREE.Quaternion();
const _tipLocal = new THREE.Vector3();
const _worldPos = new THREE.Vector3();

/**
 * Pure Three.js WebGPU / TSL harbor environment and fishing boat rig.
 * Zero legacy ShaderMaterial, zero raw GLSL strings, zero onBeforeCompile.
 */
export function buildHarborScene(): HarborWorldScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9bcce0);
  scene.fog = new THREE.FogExp2(0xc8dfea, 0.0082);

  // Warm / Cool Color-Temperature Lighting Rig (WebGPU compatible PBR)
  const hemi = new THREE.HemisphereLight(0xa7dcf5, 0x244656, 0.92);
  scene.add(hemi);

  const sunKey = new THREE.DirectionalLight(0xfff0d2, 2.35);
  sunKey.position.set(-48, 56, -72);
  sunKey.castShadow = true;
  sunKey.shadow.mapSize.set(1024, 1024);
  sunKey.shadow.camera.near = 10;
  sunKey.shadow.camera.far = 180;
  sunKey.shadow.camera.left = -45;
  sunKey.shadow.camera.right = 45;
  sunKey.shadow.camera.top = 45;
  sunKey.shadow.camera.bottom = -45;
  sunKey.shadow.bias = -0.0005;
  scene.add(sunKey);

  const rimLight = new THREE.DirectionalLight(0x88c9e8, 0.65);
  rimLight.position.set(35, 18, 42);
  scene.add(rimLight);

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  // 1. TSL Gradient Sky Dome (shifts morning -> golden hour)
  const uSunsetMix = uniform(0);
  const skyGeo = track(new THREE.SphereGeometry(220, 24, 16));
  const skyMat = track(new THREE.MeshBasicNodeMaterial());
  skyMat.side = THREE.BackSide;
  skyMat.depthWrite = false;
  skyMat.fog = false;
  const hNorm = clamp(positionWorld.y.div(115.0), 0.0, 1.0);
  const horCol = mix(color(0xf2e3cb), color(0xf6aa66), uSunsetMix);
  const midCol = mix(color(0x88c8e3), color(0xe29972), uSunsetMix);
  const topCol = mix(color(0x2870ad), color(0x3a4d7c), uSunsetMix);
  skyMat.colorNode = mix(mix(horCol, midCol, smoothstep(0.0, 0.25, hNorm)), topCol, smoothstep(0.2, 0.9, hNorm));
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);

  // Sun disc positioned gracefully on upper-center-left open sky, off-axis from lighthouse
  const sunDiscMat = track(new THREE.MeshBasicNodeMaterial());
  sunDiscMat.colorNode = mix(color(0xfff5d6), color(0xffc978), uSunsetMix);
  sunDiscMat.fog = false;
  const sunDisc = new THREE.Mesh(track(new THREE.CircleGeometry(8.2, 24)), sunDiscMat);
  sunDisc.position.set(-14, 52, -162);
  sunDisc.lookAt(0, 0, 0);
  scene.add(sunDisc);

  const sunHaloMat = track(new THREE.MeshBasicNodeMaterial());
  sunHaloMat.colorNode = mix(color(0xffefd0), color(0xffbe72), uSunsetMix);
  sunHaloMat.transparent = true;
  sunHaloMat.opacityNode = float(0.18);
  sunHaloMat.depthWrite = false;
  sunHaloMat.fog = false;
  const sunHalo = new THREE.Mesh(track(new THREE.CircleGeometry(15.5, 24)), sunHaloMat);
  sunHalo.position.set(-14, 52, -164);
  sunHalo.lookAt(0, 0, 0);
  scene.add(sunHalo);

  // 2. Sculpted Sandy Seabed with TSL Animated Caustics (visible underwater!)
  const bedGeo = track(new THREE.PlaneGeometry(180, 180, 32, 32));
  bedGeo.rotateX(-Math.PI / 2);
  const bedMat = track(new THREE.MeshStandardNodeMaterial());
  bedMat.roughnessNode = float(0.95);
  const cA = sin(positionWorld.x.mul(0.85).add(time.mul(1.2))).mul(cos(positionWorld.z.mul(0.9).sub(time.mul(0.9))));
  const cB = cos(positionWorld.x.mul(1.2).sub(time.mul(0.8))).mul(sin(positionWorld.z.mul(1.15).add(time.mul(1.1))));
  const caustics = clamp(cA.add(cB).mul(0.5).add(0.5), 0.0, 1.0);
  bedMat.colorNode = mix(color(0x365b62), color(0x76b8b0), smoothstep(0.62, 0.98, caustics).mul(0.65));
  const seabed = new THREE.Mesh(bedGeo, bedMat);
  seabed.position.y = -9.5;
  scene.add(seabed);

  // 3. Coastal Islands, Lighthouse Landmark & Organic Multi-Tier Sea Stacks
  const wetRockMat = track(new THREE.MeshStandardNodeMaterial());
  wetRockMat.colorNode = color(0x3a474b);
  wetRockMat.roughnessNode = float(0.42);
  wetRockMat.flatShading = true;

  const rockMat = track(new THREE.MeshStandardNodeMaterial());
  rockMat.colorNode = color(0x6c7572);
  rockMat.roughnessNode = float(0.88);
  rockMat.flatShading = true;

  const grassMat = track(new THREE.MeshStandardNodeMaterial());
  grassMat.colorNode = color(0x4d7d47);
  grassMat.roughnessNode = float(0.94);

  const lhRedMat = track(new THREE.MeshStandardNodeMaterial());
  lhRedMat.colorNode = color(0xc94636);
  lhRedMat.roughnessNode = float(0.6);

  const lhIvoryMat = track(new THREE.MeshStandardNodeMaterial());
  lhIvoryMat.colorNode = color(0xf3ede1);
  lhIvoryMat.roughnessNode = float(0.58);

  const lanternMat = track(new THREE.MeshBasicNodeMaterial());
  lanternMat.colorNode = color(0xffe6a3);

  // Helper to build organic stepped rocky island clusters instead of single smooth cones
  const addRockCluster = (cx: number, cz: number, scale: number, seed: number, withGrass = false) => {
    const grp = new THREE.Group();
    grp.position.set(cx, 0, cz);
    const wetSkirt = new THREE.Mesh(track(new THREE.CylinderGeometry(scale * 1.12, scale * 1.38, 2.2, 10)), wetRockMat);
    wetSkirt.position.y = -0.35;
    wetSkirt.rotation.y = seed;
    grp.add(wetSkirt);

    const boulders = [
      { ox: 0, oz: 0, r: scale * 0.96, h: scale * 0.72, y: scale * 0.24 },
      { ox: scale * 0.55, oz: scale * 0.28, r: scale * 0.58, h: scale * 0.52, y: scale * 0.14 },
      { ox: -scale * 0.62, oz: scale * 0.15, r: scale * 0.54, h: scale * 0.45, y: scale * 0.12 },
      { ox: -scale * 0.18, oz: -scale * 0.56, r: scale * 0.62, h: scale * 0.58, y: scale * 0.18 },
      { ox: scale * 0.28, oz: -scale * 0.32, r: scale * 0.44, h: scale * 0.36, y: scale * 0.32 },
    ];
    boulders.forEach((b, idx) => {
      const geo = track(new THREE.DodecahedronGeometry(b.r, 0));
      geo.scale(1.12, b.h / b.r, 0.96 + (idx % 2) * 0.18);
      const m = new THREE.Mesh(geo, idx === 0 && withGrass ? rockMat : rockMat);
      m.position.set(b.ox, b.y, b.oz);
      m.rotation.set(idx * 0.22, seed + idx * 1.1, idx * 0.15);
      grp.add(m);
    });
    if (withGrass) {
      const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(scale * 0.74, scale * 0.92, 1.35, 9)), grassMat);
      cap.position.y = scale * 0.58;
      grp.add(cap);
    }
    scene.add(grp);
    return grp;
  };

  // Lighthouse island placed on STARBOARD horizon to leave calm upper-left sky behind title wordmark
  const lhX = 27;
  const lhZ = -52;
  const lhGroup = new THREE.Group();
  lhGroup.position.set(lhX, 0, lhZ);
  addRockCluster(lhX, lhZ, 8.2, 0.7, true);

  // Striped lighthouse tower segments perched on grassy headland
  for (let i = 0; i < 4; i++) {
    const seg = new THREE.Mesh(
      track(new THREE.CylinderGeometry(2.1 - i * 0.22, 2.35 - i * 0.22, 3.4, 14)),
      i % 2 === 0 ? lhIvoryMat : lhRedMat,
    );
    seg.position.y = 7.2 + i * 3.4;
    lhGroup.add(seg);
  }
  const gallery = new THREE.Mesh(track(new THREE.CylinderGeometry(2.25, 2.0, 0.58, 14)), wetRockMat);
  gallery.position.y = 20.7;
  const lampRoom = new THREE.Mesh(track(new THREE.CylinderGeometry(1.3, 1.3, 2.1, 12)), lanternMat);
  lampRoom.position.y = 22.0;
  const cupola = new THREE.Mesh(track(new THREE.ConeGeometry(1.82, 2.35, 12)), lhRedMat);
  cupola.position.y = 24.15;
  lhGroup.add(gallery, lampRoom, cupola);

  // Soft delicate rotating lighthouse beacon
  const lighthouseBeam = new THREE.Group();
  lighthouseBeam.position.y = 22.0;
  const beamMat = track(new THREE.MeshBasicNodeMaterial());
  beamMat.colorNode = color(0xfff0bc);
  beamMat.transparent = true;
  beamMat.opacityNode = float(0.065);
  beamMat.depthWrite = false;
  beamMat.side = THREE.DoubleSide;
  const beamGeo = track(new THREE.ConeGeometry(3.4, 24, 12, 1, true));
  beamGeo.rotateZ(Math.PI / 2);
  const b1 = new THREE.Mesh(beamGeo, beamMat);
  b1.position.x = 12.5;
  const b2 = new THREE.Mesh(beamGeo, beamMat);
  b2.rotation.y = Math.PI;
  b2.position.x = -12.5;
  lighthouseBeam.add(b1, b2);
  lhGroup.add(lighthouseBeam);
  scene.add(lhGroup);

  // Organic distant sea stacks & outer harbor breakwater islets
  addRockCluster(-32, -62, 6.2, 1.9, true);
  addRockCluster(-6, -84, 7.6, 2.8, false);
  addRockCluster(54, -34, 5.8, 0.3, false);
  addRockCluster(-58, -32, 6.8, 4.1, false);

  // Harbor Pine Trees clustered organically on Lighthouse Isle
  const trunkMat = track(new THREE.MeshStandardNodeMaterial());
  trunkMat.colorNode = color(0x5b3c27);
  trunkMat.roughnessNode = float(0.92);
  const leafMat = track(new THREE.MeshStandardNodeMaterial());
  leafMat.colorNode = color(0x2f5f3c);
  leafMat.roughnessNode = float(0.86);
  leafMat.flatShading = true;

  for (let i = 0; i < 5; i++) {
    const a = i * 1.26 + 0.3;
    const dist = i % 2 === 0 ? 4.4 : 3.6;
    const tx = lhX + Math.cos(a) * dist;
    const tz = lhZ + Math.sin(a) * dist;
    const trunk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.22, 0.32, 2.2, 6)), trunkMat);
    trunk.position.set(tx, 6.4, tz);
    const coneLow = new THREE.Mesh(track(new THREE.ConeGeometry(1.55, 3.0, 7)), leafMat);
    coneLow.position.set(tx, 8.2, tz);
    const coneTop = new THREE.Mesh(track(new THREE.ConeGeometry(1.12, 2.6, 7)), leafMat);
    coneTop.position.set(tx, 9.8, tz);
    scene.add(trunk, coneLow, coneTop);
  }

  // Two pines on far western islet for balanced horizon silhouette
  for (let i = 0; i < 2; i++) {
    const tx = -32 + (i === 0 ? -1.4 : 1.8);
    const tz = -62 + (i === 0 ? 0.8 : -0.9);
    const trunk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.2, 0.28, 1.8, 6)), trunkMat);
    trunk.position.set(tx, 4.9, tz);
    const cone = new THREE.Mesh(track(new THREE.ConeGeometry(1.3, 3.4, 7)), leafMat);
    cone.position.set(tx, 7.1, tz);
    scene.add(trunk, cone);
  }

  // Floating navigation buoy marking the deep channel
  const buoyGroup = new THREE.Group();
  buoyGroup.position.set(-10.5, 0, -25);
  const buoyBase = new THREE.Mesh(track(new THREE.CylinderGeometry(0.82, 0.96, 0.88, 10)), lhRedMat);
  const buoyTop = new THREE.Mesh(track(new THREE.ConeGeometry(0.42, 1.55, 10)), lhIvoryMat);
  buoyTop.position.y = 1.15;
  const buoyLight = new THREE.Mesh(track(new THREE.SphereGeometry(0.18, 8, 8)), lanternMat);
  buoyLight.position.y = 2.05;
  buoyGroup.add(buoyBase, buoyTop, buoyLight);
  scene.add(buoyGroup);

  // 4. First-Person / Over-Shoulder Fishing Boat Bow Deck
  const boatGroup = new THREE.Group();
  const teakMat = track(new THREE.MeshStandardNodeMaterial());
  const plankSeam = smoothstep(0.9, 0.98, sin(positionWorld.x.mul(22.0)).abs());
  const grain = sin(positionWorld.z.mul(9.5).add(positionWorld.x.mul(4.0))).mul(0.5).add(0.5);
  const teakBase = mix(color(0x885b35), color(0xa87549), grain.mul(0.42));
  teakMat.colorNode = mix(teakBase, color(0x472d18), plankSeam.mul(0.65));
  teakMat.roughnessNode = float(0.76);

  const gunwaleMat = track(new THREE.MeshStandardNodeMaterial());
  gunwaleMat.colorNode = color(0xeae3d4);
  gunwaleMat.roughnessNode = float(0.42);

  const navyTrimMat = track(new THREE.MeshStandardNodeMaterial());
  navyTrimMat.colorNode = color(0x1b3d54);
  navyTrimMat.roughnessNode = float(0.36);

  const brassMat = track(new THREE.MeshStandardNodeMaterial());
  brassMat.colorNode = color(0xd8a346);
  brassMat.roughnessNode = float(0.24);
  brassMat.metalnessNode = float(0.86);

  const steelMat = track(new THREE.MeshStandardNodeMaterial());
  steelMat.colorNode = color(0xbbc4cb);
  steelMat.roughnessNode = float(0.26);
  steelMat.metalnessNode = float(0.88);

  const deck = new THREE.Mesh(track(new THREE.BoxGeometry(3.8, 0.25, 5.2)), teakMat);
  deck.position.set(0, 0.72, 0.4);
  boatGroup.add(deck);

  // Curved bow walls framing lower viewport naturally with side trim caps
  const leftWall = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.85, 5.0)), gunwaleMat);
  leftWall.position.set(-1.82, 1.15, 0.35);
  const leftCap = new THREE.Mesh(track(new THREE.BoxGeometry(0.36, 0.1, 5.08)), navyTrimMat);
  leftCap.position.set(-1.82, 1.61, 0.35);
  const rightWall = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.85, 5.0)), gunwaleMat);
  rightWall.position.set(1.82, 1.15, 0.35);
  const rightCap = new THREE.Mesh(track(new THREE.BoxGeometry(0.36, 0.1, 5.08)), navyTrimMat);
  rightCap.position.set(1.82, 1.61, 0.35);
  const frontWall = new THREE.Mesh(track(new THREE.BoxGeometry(3.9, 0.92, 0.34)), gunwaleMat);
  frontWall.position.set(0, 1.18, -2.18);
  const capRail = new THREE.Mesh(track(new THREE.BoxGeometry(4.06, 0.14, 0.46)), navyTrimMat);
  capRail.position.set(0, 1.66, -2.18);
  boatGroup.add(leftWall, leftCap, rightWall, rightCap, frontWall, capRail);

  // Chrome bow pulpit railing & center stanchion
  const railPostL = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 8)), steelMat);
  railPostL.position.set(-1.6, 1.94, -2.1);
  const railPostR = railPostL.clone();
  railPostR.position.set(1.6, 1.94, -2.1);
  const railPostM = new THREE.Mesh(track(new THREE.CylinderGeometry(0.028, 0.028, 0.52, 8)), steelMat);
  railPostM.position.set(0, 1.94, -2.1);
  const railTop = new THREE.Mesh(track(new THREE.CylinderGeometry(0.035, 0.035, 3.25, 8)), steelMat);
  railTop.rotation.z = Math.PI / 2;
  railTop.position.set(0, 2.2, -2.1);
  boatGroup.add(railPostL, railPostR, railPostM, railTop);

  // Bait / tackle crate with contrasting brass latch & teak top
  const tackleBox = new THREE.Mesh(track(new THREE.BoxGeometry(0.92, 0.52, 0.58)), navyTrimMat);
  tackleBox.position.set(-1.12, 1.08, -1.55);
  const tackleLid = new THREE.Mesh(track(new THREE.BoxGeometry(0.96, 0.07, 0.62)), teakMat);
  tackleLid.position.set(-1.12, 1.37, -1.55);
  const tackleLatch = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 0.08, 0.06)), brassMat);
  tackleLatch.position.set(-1.12, 1.29, -1.24);
  boatGroup.add(tackleBox, tackleLid, tackleLatch);

  // Brass bow cleat
  const cleat = new THREE.Mesh(track(new THREE.BoxGeometry(0.45, 0.09, 0.12)), brassMat);
  cleat.position.set(1.05, 1.76, -2.18);
  boatGroup.add(cleat);

  // Brass deck gimbal rod holder grounding the rod cork handle cleanly
  const holderPlate = new THREE.Mesh(track(new THREE.CylinderGeometry(0.14, 0.16, 0.06, 12)), brassMat);
  holderPlate.position.set(0.58, 0.87, -0.82);
  const holderTube = new THREE.Mesh(track(new THREE.CylinderGeometry(0.062, 0.072, 0.62, 12)), steelMat);
  holderTube.position.set(0.58, 1.16, -0.88);
  holderTube.rotation.x = -0.34;
  holderTube.rotation.z = -0.14;
  boatGroup.add(holderPlate, holderTube);

  scene.add(boatGroup);

  // 5. Procedural Bending Fishing Rod + Spinning Reel Assembly
  const rodPivot = new THREE.Group();
  rodPivot.position.set(0.58, 1.38, -0.95);
  boatGroup.add(rodPivot);

  const rodFlex = createRodFlexMaterial(0x1f2e38, 2.65, 0.34, 46);
  // High-segment tapered cylinder so TSL vertex bending forms a silky smooth parabolic curve!
  const rodBlankGeo = track(new THREE.CylinderGeometry(0.011, 0.032, 2.65, 10, 28));
  rodBlankGeo.translate(0, 2.65 / 2, 0); // pivot at butt grip y = 0 -> tip y = 2.65
  const rodBlank = new THREE.Mesh(rodBlankGeo, rodFlex.material);
  rodPivot.add(rodBlank);

  // Cork grip handle
  const corkMat = track(new THREE.MeshStandardNodeMaterial());
  corkMat.colorNode = color(0xc59a69);
  corkMat.roughnessNode = float(0.9);
  const corkGrip = new THREE.Mesh(track(new THREE.CylinderGeometry(0.044, 0.048, 0.62, 10)), corkMat);
  corkGrip.position.y = -0.14;
  rodPivot.add(corkGrip);

  // Brass reel seat & spinning reel housing
  const reelBody = new THREE.Mesh(track(new THREE.CylinderGeometry(0.075, 0.075, 0.12, 12)), steelMat);
  reelBody.rotation.z = Math.PI / 2;
  reelBody.position.set(0, 0.24, -0.09);
  rodPivot.add(reelBody);

  const reelSpool = new THREE.Mesh(track(new THREE.CylinderGeometry(0.058, 0.058, 0.09, 12)), brassMat);
  reelSpool.rotation.x = Math.PI / 2;
  reelSpool.position.set(0, 0.24, -0.17);
  rodPivot.add(reelSpool);

  const reelCrank = new THREE.Group();
  reelCrank.position.set(0.08, 0.24, -0.09);
  const crankArm = new THREE.Mesh(track(new THREE.BoxGeometry(0.02, 0.14, 0.02)), steelMat);
  crankArm.position.y = 0.07;
  const crankKnob = new THREE.Mesh(track(new THREE.CylinderGeometry(0.024, 0.024, 0.06, 8)), corkMat);
  crankKnob.rotation.z = Math.PI / 2;
  crankKnob.position.set(0.035, 0.14, 0);
  reelCrank.add(crankArm, crankKnob);
  rodPivot.add(reelCrank);

  // 6. Dynamic Fishing Line (20-node Verlet curve rendered with LineBasicNodeMaterial)
  const linePositions = new Float32Array(20 * 3);
  const lineGeo = track(new THREE.BufferGeometry());
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
  const uLineTension = uniform(0);
  const lineMat = track(new THREE.LineBasicNodeMaterial());
  lineMat.colorNode = mix(color(0xecf6f8), color(0xf7c56b), clamp(uLineTension.mul(1.1), 0.0, 1.0));
  lineMat.transparent = true;
  lineMat.opacityNode = float(0.88);
  const lineMesh = new THREE.Line(lineGeo, lineMat);
  lineMesh.frustumCulled = false;
  scene.add(lineMesh);

  // 7. Lure / Bobber Rig
  const lureMesh = new THREE.Group();
  const uLureColor = uniform(new THREE.Color(0xe06745));
  const lureBodyMat = track(new THREE.MeshStandardNodeMaterial());
  lureBodyMat.colorNode = uLureColor;
  lureBodyMat.roughnessNode = float(0.22);
  lureBodyMat.metalnessNode = float(0.35);
  const lureBody = new THREE.Mesh(track(new THREE.SphereGeometry(0.16, 12, 10)), lureBodyMat);
  lureBody.scale.set(0.65, 0.72, 1.85);
  const lureTail = new THREE.Mesh(track(new THREE.ConeGeometry(0.11, 0.25, 6)), lhIvoryMat);
  lureTail.rotation.x = Math.PI / 2;
  lureTail.position.z = 0.28;
  lureMesh.add(lureBody, lureTail);
  scene.add(lureMesh);

  // 8. Hooked Fighting Fish (visible thrashing in water & leaping during AerialJump!)
  const hookedFishGroup = new THREE.Group();
  const uHookedFishColor = uniform(new THREE.Color(0x587f7a));
  const hookedFishMat = track(new THREE.MeshStandardNodeMaterial());
  hookedFishMat.colorNode = uHookedFishColor;
  hookedFishMat.roughnessNode = float(0.24);
  hookedFishMat.metalnessNode = float(0.45);
  const hfBody = new THREE.Mesh(track(new THREE.SphereGeometry(0.32, 12, 8)), hookedFishMat);
  hfBody.scale.set(0.46, 0.88, 2.3);
  const hfTail = new THREE.Mesh(track(new THREE.ConeGeometry(0.32, 0.56, 4)), hookedFishMat);
  hfTail.rotation.x = Math.PI / 2;
  hfTail.scale.set(0.25, 1.0, 1.0);
  hfTail.position.z = 0.82;
  hookedFishGroup.add(hfBody, hfTail);
  hookedFishGroup.visible = false;
  scene.add(hookedFishGroup);

  const getBentRodTipWorld = (out: THREE.Vector3): THREE.Vector3 => {
    rodPivot.updateMatrixWorld(true);
    return out.copy(_tipLocal).applyMatrix4(rodPivot.matrixWorld);
  };

  const updateRodAndLine = (
    tensionWorld: THREE.Vector3,
    loadout: TackleLoadout,
    rodPitchRad: number,
    rodYawRad: number,
    crankRPM: number,
    lineNodes: VerletNode[],
    lineTensionRatio: number,
    dt: number,
  ) => {
    // Orient rod handle relative to boat deck
    rodPivot.rotation.order = 'YXZ';
    rodPivot.rotation.y = rodYawRad;
    rodPivot.rotation.x = -Math.PI * 0.5 + rodPitchRad;
    rodPivot.rotation.z = -0.14;
    rodPivot.updateMatrixWorld(true);

    // Transform world tension force into rod local space for accurate TSL vertex bend
    rodPivot.getWorldQuaternion(_invQuat).invert();
    _localTension.copy(tensionWorld).applyQuaternion(_invQuat);

    const vibration = lineTensionRatio > 0.35 ? Math.min(1, (lineTensionRatio - 0.35) * 1.6) : 0;
    rodFlex.setFlexState(_localTension, loadout.rod.action, loadout.rod.powerNPerM, loadout.rod.lengthM, vibration);
    computeFlexedRodTipLocal(_localTension, loadout.rod.action, loadout.rod.powerNPerM, loadout.rod.lengthM, _tipLocal);

    // Rotate spinning reel crank handle by real crank RPM
    if (crankRPM > 1) {
      reelCrank.rotation.x += ((crankRPM * Math.PI * 2) / 60) * dt;
    }

    // Update 20-node Verlet fishing line vertices in-place (zero GC)
    uLineTension.value = lineTensionRatio;
    const posAttr = lineMesh.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < lineNodes.length; i++) {
      const i3 = i * 3;
      arr[i3] = lineNodes[i].x;
      arr[i3 + 1] = lineNodes[i].y;
      arr[i3 + 2] = lineNodes[i].z;
    }
    posAttr.needsUpdate = true;

    // Position lure directly on final Verlet endpoint
    const endNode = lineNodes[lineNodes.length - 1];
    lureMesh.position.set(endNode.x, endNode.y, endNode.z);
    uLureColor.value.set(loadout.lure.color);

    // Subtle buoy bob synced outside
    _worldPos.copy(lureMesh.position);
  };

  const updateEnvironment = (timeS: number, sunsetT: number) => {
    uSunsetMix.value = sunsetT;
    lighthouseBeam.rotation.y = timeS * 0.72;
    buoyGroup.position.y = Math.sin(timeS * 1.5) * 0.22;
    buoyGroup.rotation.z = Math.sin(timeS * 1.4) * 0.1;
    sunDisc.position.y = THREE.MathUtils.lerp(52, 22, sunsetT);
    sunHalo.position.y = sunDisc.position.y;
    const fogCol = scene.fog as THREE.FogExp2;
    fogCol.color.setHex(0xc8dfea).lerp(new THREE.Color(0xf1b27a), sunsetT * 0.65);
  };

  const setUnderwaterAmount = (uwAmount: number) => {
    const submerged = uwAmount > 0.35;
    skyDome.visible = !submerged;
    sunDisc.visible = !submerged;
    sunHalo.visible = !submerged;
  };

  return {
    scene,
    boatGroup,
    rodPivot,
    rodFlex,
    reelCrank,
    lureMesh,
    lureBodyMat,
    uLureColor,
    hookedFishGroup,
    hookedFishMat,
    uHookedFishColor,
    lineMesh,
    lighthouseBeam,
    getBentRodTipWorld,
    updateRodAndLine,
    updateEnvironment,
    setUnderwaterAmount,
    dispose: () => {
      rodFlex.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
