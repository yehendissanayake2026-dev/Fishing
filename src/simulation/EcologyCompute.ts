import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  color,
  float,
  hash,
  instanceIndex,
  instancedArray,
  int,
  length,
  mix,
  normalize,
  positionLocal,
  sin,
  time,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';

export interface EcologyComputeSystem {
  fishMesh: THREE.InstancedMesh;
  particleSprites: THREE.InstancedMesh;
  emitSplashBurst: (worldX: number, worldY: number, worldZ: number, intensity: number) => void;
  update: (dt: number, elapsedTime: number, lureX: number, lureY: number, lureZ: number, splashActive: number) => void;
  dispose: () => void;
}

const FISH_COUNT = 54;
const PARTICLE_COUNT = 160;

/**
 * GPU Ambient Fish Schools (boids compute shader + TSL tail-swimming vertex oscillation)
 * and Splash/Bubble/Plankton SpriteNodeMaterial particles.
 * Runs native instancedArray compute on WebGPU and falls back seamlessly to lightweight
 * in-place matrix updates on WebGL2 Node fallback backends.
 */
export function createEcologyComputeSystem(
  renderer: THREE.WebGPURenderer,
  isWebGPU: boolean,
): EcologyComputeSystem {
  const uDelta = uniform(0.016);
  const uLurePos = uniform(new THREE.Vector3(0, -2, -16));
  const uSplashActive = uniform(0);

  // Storage buffers for GPU boids & particles
  const fishPositions = instancedArray(FISH_COUNT, 'vec3');
  const fishVelocities = instancedArray(FISH_COUNT, 'vec3');

  const partPositions = instancedArray(PARTICLE_COUNT, 'vec3');
  const partVelocities = instancedArray(PARTICLE_COUNT, 'vec3');
  const partLife = instancedArray(PARTICLE_COUNT, 'float');

  // 1. Stylized Fish Geometry (sleek profile along +Z with tail at -Z)
  const fishGeo = new THREE.ConeGeometry(0.18, 0.92, 6);
  fishGeo.rotateX(Math.PI / 2);
  fishGeo.scale(0.55, 0.95, 1.0);

  const fishMat = new THREE.MeshStandardNodeMaterial();
  fishMat.roughnessNode = float(0.24);
  fishMat.metalnessNode = float(0.45);

  // TSL tail-swimming sinusoidal vertex oscillation along body length (no rigged bones!)
  const swimPhase = time.mul(9.5).add(instanceIndex.toFloat().mul(0.85));
  const bodyTailMask = float(0.5).sub(positionLocal.z).clamp(0.0, 1.0);
  const wagOffset = sin(swimPhase.sub(positionLocal.z.mul(4.5))).mul(0.11).mul(bodyTailMask);

  const dorsalTint = mix(color(0x1f6275), color(0x4ea3a8), hash(instanceIndex));
  const bellyTint = color(0xb8e0de);
  const counterShade = positionLocal.y.mul(2.5).add(0.5).clamp(0.0, 1.0);
  fishMat.colorNode = mix(bellyTint, dorsalTint, counterShade);

  if (isWebGPU) {
    // Displace directly from GPU compute storage buffer
    fishMat.positionNode = positionLocal.add(vec3(wagOffset, float(0.0), float(0.0))).add(fishPositions.element(instanceIndex));
  } else {
    fishMat.positionNode = positionLocal.add(vec3(wagOffset, float(0.0), float(0.0)));
  }

  const fishMesh = new THREE.InstancedMesh(fishGeo, fishMat, FISH_COUNT);
  fishMesh.frustumCulled = false;

  // Initialize WebGPU boids compute shaders
  const computeFishInit = isWebGPU
    ? Fn(() => {
        const pos = fishPositions.element(instanceIndex);
        const vel = fishVelocities.element(instanceIndex);
        const ang = hash(instanceIndex).mul(Math.PI * 2);
        const rad = hash(instanceIndex.add(11)).mul(20.0).add(6.0);
        pos.x.assign(ang.cos().mul(rad));
        pos.y.assign(hash(instanceIndex.add(23)).mul(-3.6).sub(2.2));
        pos.z.assign(ang.sin().mul(rad).sub(18.0));
        vel.x.assign(ang.sin().negate().mul(2.4));
        vel.y.assign(float(0.0));
        vel.z.assign(ang.cos().mul(2.4));
      })().compute(FISH_COUNT)
    : null;

  const computeFishBoids = isWebGPU
    ? Fn(() => {
        const myPos = fishPositions.element(instanceIndex);
        const myVel = fishVelocities.element(instanceIndex);

        const sep = vec3(0).toVar();
        const ali = vec3(0).toVar();
        const coh = vec3(0).toVar();
        const count = int(0).toVar();

        Loop(FISH_COUNT, ({ i }) => {
          If(i.notEqual(instanceIndex), () => {
            const otherPos = fishPositions.element(i);
            const otherVel = fishVelocities.element(i);
            const d = length(myPos.sub(otherPos));
            If(d.lessThan(5.0).and(d.greaterThan(0.01)), () => {
              If(d.lessThan(2.0), () => {
                sep.addAssign(normalize(myPos.sub(otherPos)).div(d));
              });
              ali.addAssign(otherVel);
              coh.addAssign(otherPos);
              count.addAssign(1);
            });
          });
        });

        If(count.greaterThan(0), () => {
          const nf = count.toFloat();
          const avgAli = ali.div(nf);
          const avgCoh = coh.div(nf).sub(myPos);
          myVel.addAssign(sep.mul(0.8).add(avgAli.sub(myVel).mul(0.35)).add(avgCoh.mul(0.22)).mul(uDelta));
        });

        // Keep school gently orbiting the sunlit harbor basin
        const basinCenter = vec3(0.0, -2.6, -18.0);
        const toCenter = basinCenter.sub(myPos);
        myVel.addAssign(toCenter.mul(0.18).mul(uDelta));

        // Scatter away from lure splashdown impulse
        const awayFromLure = myPos.sub(uLurePos);
        const lureDist = length(awayFromLure);
        If(uSplashActive.greaterThan(0.1).and(lureDist.lessThan(6.5)), () => {
          myVel.addAssign(normalize(awayFromLure).mul(11.0).mul(uDelta));
        });

        // Keep underwater below wave troughs & clamp swim speed
        myPos.y.assign(myPos.y.clamp(-7.6, -1.9));
        const spd = length(myVel).max(float(0.01));
        const targetSpd = spd.clamp(1.6, 4.4);
        myVel.assign(myVel.div(spd).mul(targetSpd));
        myPos.addAssign(myVel.mul(uDelta));
      })().compute(FISH_COUNT)
    : null;

  // 2. Splash, Foam & Underwater Bubble Particles (SpriteNodeMaterial)
  const particleGeo = new THREE.PlaneGeometry(0.26, 0.26);
  const particleMat = new THREE.SpriteNodeMaterial();
  particleMat.transparent = true;
  particleMat.depthWrite = false;
  particleMat.colorNode = color(0xeaf7f9);
  particleMat.opacityNode = isWebGPU ? partLife.element(instanceIndex).clamp(0.0, 0.85) : float(0.65);

  if (isWebGPU) {
    particleMat.positionNode = positionLocal.add(partPositions.element(instanceIndex));
  }

  const particleSprites = new THREE.InstancedMesh(particleGeo, particleMat, PARTICLE_COUNT);
  particleSprites.frustumCulled = false;

  const computeParticles = isWebGPU
    ? Fn(() => {
        const pos = partPositions.element(instanceIndex);
        const vel = partVelocities.element(instanceIndex);
        const life = partLife.element(instanceIndex);

        If(life.greaterThan(0.0), () => {
          vel.y.subAssign(float(9.8).mul(uDelta));
          pos.addAssign(vel.mul(uDelta));
          life.subAssign(uDelta.mul(0.85));
          If(pos.y.lessThan(-0.2), () => {
            // Underwater rising bubble mode
            vel.y.assign(float(1.1));
            vel.x.mulAssign(float(0.95));
            vel.z.mulAssign(float(0.95));
          });
        }).Else(() => {
          // Recycle subtle suspended underwater plankton drifting around harbor basin
          pos.x.assign(hash(instanceIndex.add(time.mul(10.0).toUint())).mul(34.0).sub(17.0));
          pos.y.assign(hash(instanceIndex.add(3)).mul(-6.5).sub(0.5));
          pos.z.assign(hash(instanceIndex.add(7)).mul(-34.0).sub(4.0));
          vel.assign(vec3(float(0.0), float(0.22), float(0.0)));
          life.assign(float(0.35));
        });
      })().compute(PARTICLE_COUNT)
    : null;

  if (isWebGPU && computeFishInit) {
    renderer.compute(computeFishInit);
  }

  // Lightweight CPU fallback state for WebGL2 Node fallback backend
  const cpuFish = Array.from({ length: FISH_COUNT }, (_, i) => {
    const ang = (i / FISH_COUNT) * Math.PI * 2;
    const rad = 7 + (i % 5) * 4.2;
    return {
      x: Math.cos(ang) * rad,
      y: -2.2 - (i % 4) * 1.15,
      z: -18 + Math.sin(ang) * rad,
      ang,
      speed: 0.25 + (i % 4) * 0.06,
      rad,
    };
  });

  const cpuParticles = Array.from({ length: PARTICLE_COUNT }, (_, i) => ({
    x: (Math.sin(i * 12.7) * 0.5) * 32,
    y: -1.0 - (i % 7) * 0.9,
    z: -4 - (i % 16) * 2.1,
    vx: 0,
    vy: 0.22,
    vz: 0,
    life: i < 40 ? 0.4 : 0,
    scale: 0.4 + (i % 3) * 0.22,
  }));
  let partCursor = 0;

  const dummy = new THREE.Object3D();

  // Initialize identity matrices for WebGPU mode so buffer offset works cleanly
  if (isWebGPU) {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    for (let i = 0; i < FISH_COUNT; i++) fishMesh.setMatrixAt(i, dummy.matrix);
    fishMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < PARTICLE_COUNT; i++) particleSprites.setMatrixAt(i, dummy.matrix);
    particleSprites.instanceMatrix.needsUpdate = true;
  }

  const emitSplashBurst = (worldX: number, worldY: number, worldZ: number, intensity: number) => {
    const count = Math.floor(14 + intensity * 26);
    for (let i = 0; i < count; i++) {
      const p = cpuParticles[partCursor];
      partCursor = (partCursor + 1) % PARTICLE_COUNT;
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 1.4 + Math.random() * 3.8 * intensity;
      p.x = worldX + Math.cos(a) * 0.2;
      p.y = worldY + 0.1;
      p.z = worldZ + Math.sin(a) * 0.2;
      p.vx = Math.cos(a) * spd;
      p.vy = 2.6 + Math.random() * 4.2 * intensity;
      p.vz = Math.sin(a) * spd;
      p.life = 0.75 + Math.random() * 0.65;
      p.scale = 0.6 + Math.random() * 1.15 * intensity;
    }
  };

  const update = (dt: number, elapsedTime: number, lureX: number, lureY: number, lureZ: number, splashActive: number) => {
    uDelta.value = Math.min(dt, 0.05);
    uLurePos.value.set(lureX, lureY, lureZ);
    uSplashActive.value = splashActive;

    if (isWebGPU && computeFishBoids && computeParticles) {
      renderer.compute(computeFishBoids);
      renderer.compute(computeParticles);
      return;
    }

    // CPU fallback matrix sync for WebGL2 Node backend
    for (let i = 0; i < FISH_COUNT; i++) {
      const f = cpuFish[i];
      f.ang += f.speed * dt;
      f.x = Math.cos(f.ang) * f.rad;
      f.z = -18 + Math.sin(f.ang) * f.rad;
      dummy.position.set(f.x, f.y + Math.sin(elapsedTime * 1.4 + i) * 0.25, f.z);
      dummy.rotation.set(0, -f.ang, 0);
      dummy.scale.setScalar(0.85 + (i % 3) * 0.18);
      dummy.updateMatrix();
      fishMesh.setMatrixAt(i, dummy.matrix);
    }
    fishMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = cpuParticles[i];
      if (p.life > 0) {
        p.vy -= (p.y > -0.15 ? 9.8 : -0.6) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.life -= dt;
        const s = p.scale * Math.max(0.01, p.life);
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(s);
      } else {
        dummy.position.set(0, -50, 0);
        dummy.scale.setScalar(0.001);
      }
      dummy.updateMatrix();
      particleSprites.setMatrixAt(i, dummy.matrix);
    }
    particleSprites.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    fishGeo.dispose();
    fishMat.dispose();
    particleGeo.dispose();
    particleMat.dispose();
  };

  return {
    fishMesh,
    particleSprites,
    emitSplashBurst,
    update,
    dispose,
  };
}
