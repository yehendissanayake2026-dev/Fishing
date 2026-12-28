import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  cameraPosition,
  clamp,
  color,
  cos,
  dot,
  float,
  instanceIndex,
  int,
  ivec2,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  select,
  sin,
  smoothstep,
  storageTexture,
  texture,
  textureLoad,
  textureStore,
  time,
  uniform,
  uv,
  uvec2,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

export interface RippleImpulse {
  worldX: number;
  worldZ: number;
  radius: number;
  strength: number;
}

export interface WaterSimulationConfig {
  renderer: THREE.WebGPURenderer;
  isWebGPU: boolean;
  rippleResolution?: number;
  rippleWorldSize?: number;
  planeSize?: number;
  planeSegments?: number;
}

export interface WaterSimulation {
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalNodeMaterial;
  rippleWorldSize: number;
  rippleCenter: THREE.Vector2;
  injectImpulse: (worldX: number, worldZ: number, radius: number, strength: number) => void;
  update: (dt: number, elapsedTime: number, focusX: number, focusZ: number, sunsetT?: number) => void;
  sampleHeightAt: (worldX: number, worldZ: number, elapsedTime: number) => number;
  dispose: () => void;
}

/**
 * Shared analytical Gerstner-inspired wave elevation matching the TSL vertex shader 1-to-1.
 * Used on the CPU for boat buoyancy, lure surface splash detection, and camera water clearance.
 */
export function sampleGerstnerHeight(x: number, z: number, t: number): number {
  const w1 = Math.sin(x * 0.14 + z * 0.08 + t * 1.35) * 0.28;
  const w2 = Math.sin(x * -0.09 + z * 0.17 + t * 1.72) * 0.17;
  const w3 = Math.cos(x * 0.26 - z * 0.21 + t * 2.25) * 0.08;
  const w4 = Math.sin(x * 0.42 + z * 0.35 - t * 2.8) * 0.03;
  return w1 + w2 + w3 + w4;
}

/**
 * Hybrid WebGPU Compute Ping-Pong StorageTexture Water Simulation + TSL MeshPhysicalNodeMaterial.
 * - On WebGPU backends: executes a true 2D shallow-water wave equation compute shader
 *   via ping-pong THREE.StorageTexture + textureLoad / textureStore.
 * - On WebGL2 Node fallback backends: runs the identical finite-difference wave equation on a
 *   compact CPU Float32Array uploaded into a DataTexture sampled by the same TSL water material.
 */
export function createWaterSimulation(config: WaterSimulationConfig): WaterSimulation {
  const {
    renderer,
    isWebGPU,
    rippleResolution = 128,
    rippleWorldSize = 56,
    planeSize = 420,
    planeSegments = 96,
  } = config;

  const rippleCenter = new THREE.Vector2(0, -14);
  const uRippleCenter = uniform(new THREE.Vector2(0, -14));
  const uRippleWorldSize = uniform(rippleWorldSize);
  const uSunDir = uniform(new THREE.Vector3(-0.42, 0.52, -0.74).normalize());
  const uShallowColor = uniform(new THREE.Color(0x136a7e));
  const uDeepColor = uniform(new THREE.Color(0x06253c));
  const uHorizonColor = uniform(new THREE.Color(0xc8dfea));
  const uSunsetMix = uniform(0);

  // Impulse uniforms for CPU-to-GPU ripple injection
  const uImpulseUV = uniform(new THREE.Vector2(-10, -10));
  const uImpulseRadius = uniform(0.05);
  const uImpulseStrength = uniform(0.0);
  const uImpulseActive = uniform(0.0);
  const uDamping = uniform(0.986);

  const pendingImpulses: RippleImpulse[] = [];

  // Create ping-pong StorageTextures (RG: current height, previous height; B: foam energy)
  const makeStorageTex = () => {
    const tex = new THREE.StorageTexture(rippleResolution, rippleResolution);
    tex.type = THREE.HalfFloatType;
    tex.format = THREE.RGBAFormat;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };

  let storageA = makeStorageTex();
  let storageB = makeStorageTex();

  // WebGL2 fallback DataTexture (identical RG height + B foam layout)
  const fallbackRes = Math.min(64, rippleResolution);
  const fallbackCurr = new Float32Array(fallbackRes * fallbackRes);
  const fallbackPrev = new Float32Array(fallbackRes * fallbackRes);
  const fallbackFoam = new Float32Array(fallbackRes * fallbackRes);
  const fallbackPixels = new Uint8Array(fallbackRes * fallbackRes * 4);
  const fallbackTex = new THREE.DataTexture(fallbackPixels, fallbackRes, fallbackRes, THREE.RGBAFormat);
  fallbackTex.magFilter = THREE.LinearFilter;
  fallbackTex.minFilter = THREE.LinearFilter;
  fallbackTex.wrapS = THREE.ClampToEdgeWrapping;
  fallbackTex.wrapT = THREE.ClampToEdgeWrapping;
  fallbackTex.needsUpdate = true;

  // Build ping-pong WebGPU shallow-water wave equation compute node
  const buildComputeStep = (readTex: THREE.StorageTexture, writeTex: THREE.StorageTexture) => {
    const writeNode = storageTexture(writeTex).toWriteOnly();
    const resInt = int(rippleResolution);
    const maxCoord = int(rippleResolution - 1);
    const invRes = float(1 / rippleResolution);
    const totalTexels = rippleResolution * rippleResolution;

    return Fn(() => {
      // Derive 2D texel coordinate from 1D instanceIndex so all 128x128 texels execute
      // regardless of WebGPU workgroup grid dimensions.
      const flatIdx = int(instanceIndex);
      const ix = flatIdx.mod(resInt);
      const iy = flatIdx.div(resInt);
      const coord = ivec2(ix, iy);
      const storeCoord = uvec2(ix.toUint(), iy.toUint());

      // Read ping-pong input via textureLoad(StorageTexture, ...) so WGSL binds a
      // read-only texture_2d<f32> instead of a write-only texture_storage_2d.
      const center = textureLoad(readTex, coord);
      const hCurr = center.x;
      const hPrev = center.y;
      const foamPrev = center.z;

      const leftIdx = select(ix.greaterThan(int(0)), ix.sub(1), int(0));
      const rightIdx = select(ix.add(1).lessThan(maxCoord), ix.add(1), maxCoord);
      const downIdx = select(iy.greaterThan(int(0)), iy.sub(1), int(0));
      const upIdx = select(iy.add(1).lessThan(maxCoord), iy.add(1), maxCoord);

      const left = textureLoad(readTex, ivec2(leftIdx, iy)).x;
      const right = textureLoad(readTex, ivec2(rightIdx, iy)).x;
      const down = textureLoad(readTex, ivec2(ix, downIdx)).x;
      const up = textureLoad(readTex, ivec2(ix, upIdx)).x;

      // 2D shallow-water wave equation: h_next = ((L + R + U + D)/2 - h_prev) * damping
      const waveAvg = left.add(right).add(up).add(down).mul(0.5);
      const hNext = waveAvg.sub(hPrev).mul(uDamping).toVar();

      // Soft boundary fade so ripples never harshly bounce off the simulation box edge
      const uvCoord = vec2(float(ix).mul(invRes), float(iy).mul(invRes));
      const edgeDist = max(uvCoord.x.sub(0.5).abs(), uvCoord.y.sub(0.5).abs());
      const edgeFade = smoothstep(0.5, 0.42, edgeDist);
      hNext.mulAssign(edgeFade);

      // Inject CPU impulse (lure splashdown, twitch, fish jump, line slice)
      const distImp = length(uvCoord.sub(uImpulseUV));
      const falloff = smoothstep(uImpulseRadius, float(0.0), distImp);
      const addH = falloff.mul(uImpulseStrength).mul(uImpulseActive);
      hNext.addAssign(addH);
      hNext.assign(clamp(hNext, -1.6, 1.6));

      // Foam accumulates on sharp positive impulses and decays gently
      const nextFoam = clamp(foamPrev.mul(0.965).add(falloff.mul(uImpulseActive).mul(uImpulseStrength.abs()).mul(0.9)), 0.0, 1.0);

      textureStore(writeNode, storeCoord, vec4(hNext, hCurr, nextFoam, float(1.0)));
    })().compute(totalTexels);
  };

  let computeAtoB = isWebGPU ? buildComputeStep(storageA, storageB) : null;
  let computeBtoA = isWebGPU ? buildComputeStep(storageB, storageA) : null;
  let pingPongIndex = 0;

  // Bind whichever texture node holds the active heightfield
  const activeRippleTexNode = isWebGPU ? texture(storageA) : texture(fallbackTex);

  // Build MeshPhysicalNodeMaterial with Gerstner waves + ripple normals + Fresnel + depth turbidity
  const geometry = new THREE.PlaneGeometry(planeSize, planeSize, planeSegments, planeSegments);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshPhysicalNodeMaterial();
  material.roughnessNode = float(0.11);
  material.metalnessNode = float(0.08);
  material.clearcoatNode = float(0.85);
  material.clearcoatRoughnessNode = float(0.08);
  material.transparent = true;
  material.side = THREE.FrontSide;

  const gerstnerY = (px: typeof positionLocal.x, pz: typeof positionLocal.z) => {
    const w1 = sin(px.mul(0.14).add(pz.mul(0.08)).add(time.mul(1.35))).mul(0.28);
    const w2 = sin(px.mul(-0.09).add(pz.mul(0.17)).add(time.mul(1.72))).mul(0.17);
    const w3 = cos(px.mul(0.26).sub(pz.mul(0.21)).add(time.mul(2.25))).mul(0.08);
    const w4 = sin(px.mul(0.42).add(pz.mul(0.35)).sub(time.mul(2.8))).mul(0.03);
    return w1.add(w2).add(w3).add(w4);
  };

  // Convert world XZ to normalized ripple UV [0..1]
  const rippleUVNode = positionWorld.xz
    .sub(uRippleCenter)
    .div(uRippleWorldSize)
    .add(vec2(0.5, 0.5));

  const insideRipple = rippleUVNode.x
    .greaterThan(0.0)
    .and(rippleUVNode.x.lessThan(1.0))
    .and(rippleUVNode.y.greaterThan(0.0))
    .and(rippleUVNode.y.lessThan(1.0));

  const sampleRipple = (sampleUv: typeof rippleUVNode) => {
    const clamped = vec2(clamp(sampleUv.x, 0.0, 1.0), clamp(sampleUv.y, 0.0, 1.0));
    const raw = activeRippleTexNode.sample(clamped);
    // WebGL fallback packs signed height into [0..1] around 0.5
    const h = isWebGPU ? raw.x : raw.x.sub(0.5).mul(2.2);
    return select(insideRipple, h, float(0.0));
  };

  // Displace vertex vertically with Gerstner swells + interactive ripple heightfield
  const localPos = positionLocal;
  const gHeight = gerstnerY(localPos.x, localPos.z);
  const rHeight = sampleRipple(rippleUVNode).mul(0.55);
  material.positionNode = vec3(localPos.x, gHeight.add(rHeight), localPos.z);

  // Analytical Gerstner + finite-difference ripple surface normal
  const eps = float(0.42);
  const rStep = float(1.0 / (isWebGPU ? rippleResolution : fallbackRes));
  const hCenter = gerstnerY(positionWorld.x, positionWorld.z);
  const dhdxG = gerstnerY(positionWorld.x.add(eps), positionWorld.z).sub(hCenter).div(eps);
  const dhdzG = gerstnerY(positionWorld.x, positionWorld.z.add(eps)).sub(hCenter).div(eps);

  const dhdxR = sampleRipple(rippleUVNode.add(vec2(rStep, 0.0)))
    .sub(sampleRipple(rippleUVNode.sub(vec2(rStep, 0.0))))
    .mul(2.4);
  const dhdzR = sampleRipple(rippleUVNode.add(vec2(0.0, rStep)))
    .sub(sampleRipple(rippleUVNode.sub(vec2(0.0, rStep))))
    .mul(2.4);

  const waveNormal = normalize(vec3(dhdxG.add(dhdxR).negate(), float(1.0), dhdzG.add(dhdzR).negate()));
  material.normalNode = waveNormal;

  // Schlick Fresnel + Depth Absorption + Crest Foam + Sun Sparkle
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndotv = clamp(dot(waveNormal, viewDir), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndotv), 4.0).mul(0.86).add(0.04);

  // Distance-based depth & turbidity darkening from harbor pier shore
  const distFromShore = length(positionWorld.xz.sub(vec2(0.0, 14.0)));
  const depthMix = clamp(distFromShore.div(58.0), 0.0, 1.0);
  const bodyColor = mix(uShallowColor, uDeepColor, depthMix);

  // Subtle subsurface turquoise glow strictly on sunlit wave crests
  const crest = smoothstep(0.08, 0.54, gHeight.add(rHeight));
  const scatterTint = color(0x2d9ba8);
  const scattered = mix(bodyColor, scatterTint, crest.mul(0.28));

  // Sky / horizon reflection blended by Fresnel + far horizon mist seam fade
  const distFromCam = length(positionWorld.xz.sub(cameraPosition.xz));
  const horizonFade = smoothstep(55.0, 155.0, distFromCam);
  const reflectedHorizon = mix(uHorizonColor, color(0xf7be7d), uSunsetMix.mul(0.65));
  const surfaceColor = mix(scattered, reflectedHorizon, clamp(fresnel.mul(0.76).add(horizonFade.mul(0.72)), 0.0, 0.96));

  // Crisp ripple crest & Gerstner whitecap foam
  const rippleFoamRaw = activeRippleTexNode.sample(vec2(clamp(rippleUVNode.x, 0.0, 1.0), clamp(rippleUVNode.y, 0.0, 1.0))).z;
  const rippleFoam = select(insideRipple, rippleFoamRaw, float(0.0));
  const causticGrid = sin(positionWorld.x.mul(1.8).add(time.mul(1.6)))
    .mul(cos(positionWorld.z.mul(1.9).sub(time.mul(1.3))))
    .mul(0.5)
    .add(0.5);
  const whitecap = smoothstep(0.38, 0.58, gHeight).mul(causticGrid).mul(0.55);
  const foamMask = clamp(whitecap.add(rippleFoam.mul(0.75)), 0.0, 0.88).mul(float(1.0).sub(horizonFade.mul(0.8)));
  const foamColor = color(0xf2f6f4);

  // Direct sun specular glints on rippled water
  const halfVec = normalize(uSunDir.add(viewDir));
  const spec = pow(clamp(dot(waveNormal, halfVec), 0.0, 1.0), 190.0).mul(1.85);
  const sunGlint = mix(color(0xfff4d6), color(0xffc985), uSunsetMix).mul(spec);

  material.colorNode = mix(surfaceColor, foamColor, foamMask);
  material.emissiveNode = sunGlint;
  material.opacityNode = clamp(float(0.92).add(fresnel.mul(0.07)).add(foamMask.mul(0.08)).add(horizonFade.mul(0.08)).add(uv().x.mul(0.0)), 0.88, 1.0);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;

  const injectImpulse = (worldX: number, worldZ: number, radius: number, strength: number) => {
    pendingImpulses.push({ worldX, worldZ, radius, strength });
    if (pendingImpulses.length > 8) {
      pendingImpulses.shift();
    }
  };

  // CPU fallback ripple solver updating the DataTexture when running on WebGL2 fallback backend
  const stepCpuFallback = () => {
    const res = fallbackRes;
    // Inject pending impulses
    while (pendingImpulses.length > 0) {
      const imp = pendingImpulses.shift()!;
      const u = (imp.worldX - rippleCenter.x) / rippleWorldSize + 0.5;
      const v = (imp.worldZ - rippleCenter.y) / rippleWorldSize + 0.5;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const cx = Math.floor(u * res);
      const cy = Math.floor(v * res);
      const radCells = Math.max(1, Math.ceil((imp.radius / rippleWorldSize) * res));
      for (let dy = -radCells; dy <= radCells; dy++) {
        for (let dx = -radCells; dx <= radCells; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x <= 0 || x >= res - 1 || y <= 0 || y >= res - 1) continue;
          const d = Math.hypot(dx, dy) / radCells;
          if (d <= 1) {
            const fall = (1 - d) * (1 - d);
            const idx = y * res + x;
            fallbackCurr[idx] = Math.max(-1.4, Math.min(1.4, fallbackCurr[idx] + imp.strength * fall));
            fallbackFoam[idx] = Math.min(1, fallbackFoam[idx] + Math.abs(imp.strength) * fall * 0.85);
          }
        }
      }
    }

    // 2D wave equation integration
    for (let y = 1; y < res - 1; y++) {
      const row = y * res;
      for (let x = 1; x < res - 1; x++) {
        const idx = row + x;
        const avg = (fallbackCurr[idx - 1] + fallbackCurr[idx + 1] + fallbackCurr[idx - res] + fallbackCurr[idx + res]) * 0.5;
        let next = (avg - fallbackPrev[idx]) * 0.962;
        if (next > 1.4) next = 1.4;
        else if (next < -1.4) next = -1.4;
        fallbackPrev[idx] = next;
        fallbackFoam[idx] *= 0.945;
      }
    }

    // Swap heightfield buffers
    for (let i = 0; i < res * res; i++) {
      const tmp = fallbackCurr[i];
      fallbackCurr[i] = fallbackPrev[i];
      fallbackPrev[i] = tmp;

      const i4 = i * 4;
      fallbackPixels[i4] = Math.max(0, Math.min(255, Math.round((fallbackCurr[i] * 0.45 + 0.5) * 255)));
      fallbackPixels[i4 + 1] = Math.max(0, Math.min(255, Math.round((fallbackPrev[i] * 0.45 + 0.5) * 255)));
      fallbackPixels[i4 + 2] = Math.max(0, Math.min(255, Math.round(fallbackFoam[i] * 255)));
      fallbackPixels[i4 + 3] = 255;
    }
    fallbackTex.needsUpdate = true;
  };

  let ambientRippleTimer = 0;

  const update = (dt: number, _elapsedTime: number, focusX: number, focusZ: number, sunsetT = 0) => {
    uSunsetMix.value = sunsetT;
    rippleCenter.set(focusX, focusZ - 14);
    uRippleCenter.value.copy(rippleCenter);

    // Subtle ambient harbor chop droplets so the ripple texture stays lively
    ambientRippleTimer += dt;
    if (ambientRippleTimer > 0.95) {
      ambientRippleTimer = 0;
      const rx = rippleCenter.x + (Math.random() - 0.5) * 32;
      const rz = rippleCenter.y + (Math.random() - 0.5) * 32;
      injectImpulse(rx, rz, 1.35, 0.22);
    }

    if (isWebGPU && computeAtoB && computeBtoA) {
      const imp = pendingImpulses.shift();
      if (imp) {
        const u = (imp.worldX - rippleCenter.x) / rippleWorldSize + 0.5;
        const v = (imp.worldZ - rippleCenter.y) / rippleWorldSize + 0.5;
        uImpulseUV.value.set(u, v);
        uImpulseRadius.value = Math.max(0.015, imp.radius / rippleWorldSize);
        uImpulseStrength.value = imp.strength;
        uImpulseActive.value = 1.0;
      } else {
        uImpulseActive.value = 0.0;
      }

      if (pingPongIndex === 0) {
        renderer.compute(computeAtoB);
        activeRippleTexNode.value = storageB;
        pingPongIndex = 1;
      } else {
        renderer.compute(computeBtoA);
        activeRippleTexNode.value = storageA;
        pingPongIndex = 0;
      }
    } else {
      stepCpuFallback();
    }
  };

  const dispose = () => {
    geometry.dispose();
    material.dispose();
    storageA.dispose();
    storageB.dispose();
    fallbackTex.dispose();
  };

  return {
    mesh,
    material,
    rippleWorldSize,
    rippleCenter,
    injectImpulse,
    update,
    sampleHeightAt: sampleGerstnerHeight,
    dispose,
  };
}
