import { useEffect, useRef } from 'react';
import * as THREE from 'three/webgpu';
import { createWebGPUContext, type WebGPUContext } from '../core/WebGPUContext';
import { createWaterSimulation, sampleGerstnerHeight, type WaterSimulation } from '../simulation/WaterSimulation';
import { createEcologyComputeSystem, type EcologyComputeSystem } from '../simulation/EcologyCompute';
import { FishingPhysicsEngine, type PhysicsTelemetry, type TackleLoadout } from '../simulation/FishingPhysicsEngine';
import { buildHarborScene, type HarborWorldScene } from '../scene/HarborWorld';
import { FishingAudioEngine } from '../audio/FishingAudioEngine';

export type ScreenMode = 'title' | 'playing' | 'paused';

export interface CanvasBridgeActions {
  setDragNorm: (norm: number) => void;
  setLoadout: (loadout: TackleLoadout) => void;
  toggleUnderwaterCam: () => void;
  toggleMute: () => void;
  triggerTwitch: () => void;
  triggerHookPull: () => void;
  setHoldAction: (held: boolean) => void;
  resetCast: () => void;
}

interface FishingGameCanvasProps {
  screen: ScreenMode;
  dragNorm: number;
  loadout: TackleLoadout;
  underwaterCam: boolean;
  muted: boolean;
  onTelemetry: (telemetry: PhysicsTelemetry, backendLabel: string) => void;
  onRegisterActions: (actions: CanvasBridgeActions) => void;
  onRequestPause: () => void;
}

const _tipWorld = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camPosDesired = new THREE.Vector3();
const _uwFogColor = new THREE.Color(0x0d4f63);
const _uwBgColor = new THREE.Color(0x0b4354);

export function FishingGameCanvas({
  screen,
  dragNorm,
  loadout,
  underwaterCam,
  muted,
  onTelemetry,
  onRegisterActions,
  onRequestPause,
}: FishingGameCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  // Store reactive React props in refs so WebGPU scene never tears down or resets
  const screenRef = useRef(screen);
  const dragRef = useRef(dragNorm);
  const loadoutRef = useRef(loadout);
  const underwaterRef = useRef(underwaterCam);
  const mutedRef = useRef(muted);
  const onTelemetryRef = useRef(onTelemetry);
  const onRequestPauseRef = useRef(onRequestPause);

  screenRef.current = screen;
  dragRef.current = dragNorm;
  loadoutRef.current = loadout;
  underwaterRef.current = underwaterCam;
  mutedRef.current = muted;
  onTelemetryRef.current = onTelemetry;
  onRequestPauseRef.current = onRequestPause;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let cancelFrame = () => {};
    let gpuCtx: WebGPUContext | null = null;
    let waterSim: WaterSimulation | null = null;
    let ecology: EcologyComputeSystem | null = null;
    let harbor: HarborWorldScene | null = null;

    const physics = new FishingPhysicsEngine(
      loadoutRef.current,
      (x, z, t) => sampleGerstnerHeight(x, z, t),
      () => -9.5,
    );
    const audio = new FishingAudioEngine();
    audio.setMuted(mutedRef.current);

    const keys = new Set<string>();
    let pointerActionHeld = false;
    let uiHoldAction = false;
    let twitchQueued = false;
    let hookPullQueued = false;

    const onKeyDown = (e: KeyboardEvent) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      audio.unlock();
      if (e.code === 'Space' && !e.repeat) {
        if (physics.fishState === 'Strike') hookPullQueued = true;
      }
      if ((e.code === 'KeyQ' || e.code === 'KeyE') && !e.repeat) {
        twitchQueued = true;
        if (physics.fishState === 'Strike') hookPullQueued = true;
      }
      if (e.code === 'KeyR' && !e.repeat && screenRef.current === 'playing') {
        physics.resetToReady();
      }
      if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat && screenRef.current !== 'title') {
        onRequestPauseRef.current();
      }
      keys.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

    const onBlur = () => {
      keys.clear();
      pointerActionHeld = false;
      uiHoldAction = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('button, input, label, select')) return;
      if (screenRef.current !== 'playing') return;
      audio.unlock();
      pointerActionHeld = true;
      if (physics.fishState === 'Strike') {
        hookPullQueued = true;
      }
    };

    const onPointerUp = () => {
      pointerActionHeld = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointerdown', onPointerDown);

    // Expose imperative bridge for HUD buttons
    onRegisterActions({
      setDragNorm: (n) => {
        dragRef.current = n;
      },
      setLoadout: (lo) => {
        loadoutRef.current = lo;
        physics.setLoadout(lo);
      },
      toggleUnderwaterCam: () => {
        underwaterRef.current = !underwaterRef.current;
      },
      toggleMute: () => {
        audio.unlock();
        mutedRef.current = !mutedRef.current;
        audio.setMuted(mutedRef.current);
      },
      triggerTwitch: () => {
        audio.unlock();
        twitchQueued = true;
        if (physics.fishState === 'Strike') hookPullQueued = true;
      },
      triggerHookPull: () => {
        audio.unlock();
        hookPullQueued = true;
      },
      setHoldAction: (held) => {
        audio.unlock();
        uiHoldAction = held;
        if (held && physics.fishState === 'Strike') {
          hookPullQueued = true;
        }
      },
      resetCast: () => {
        physics.resetToReady();
      },
    });

    const init = async () => {
      const builtHarbor = buildHarborScene();
      harbor = builtHarbor;

      const initRect = container.getBoundingClientRect();
      const initAspect = Math.max(0.4, (initRect.width || window.innerWidth) / Math.max(1, initRect.height || window.innerHeight));
      const camera = new THREE.PerspectiveCamera(58, initAspect, 0.25, 360);
      camera.position.set(0.25, 2.75, 1.35);
      camera.lookAt(0, 1.3, -18);

      const ctx = await createWebGPUContext({
        container,
        scene: builtHarbor.scene,
        camera,
        onDeviceLost: () => {
          // Graceful notification handled via telemetry
        },
      });
      if (disposed) {
        ctx.dispose();
        builtHarbor.dispose();
        return;
      }
      gpuCtx = ctx;

      // Build interactive WaterSimulation & GPU Ecology compute systems
      waterSim = createWaterSimulation({
        renderer: ctx.renderer,
        isWebGPU: ctx.isWebGPU,
        rippleResolution: 128,
        rippleWorldSize: 56,
        planeSize: 420,
        planeSegments: ctx.isSoftwareGl ? 64 : 96,
      });
      builtHarbor.scene.add(waterSim.mesh);

      ecology = createEcologyComputeSystem(ctx.renderer, ctx.isWebGPU);
      builtHarbor.scene.add(ecology.fishMesh);
      builtHarbor.scene.add(ecology.particleSprites);

      const backendLabel = ctx.isWebGPU ? 'WebGPU Compute' : 'WebGL2 Node';

      const onResize = () => {
        if (!mountRef.current || !gpuCtx) return;
        const r = mountRef.current.getBoundingClientRect();
        gpuCtx.resize(r.width, r.height);
      };
      window.addEventListener('resize', onResize);

      let elapsed = 0;
      let lastNow = performance.now();
      let lastHudPush = 0;
      let rodPitchRad = 0.44;
      let rodYawRad = 0.0;
      let underwaterBlend = 0;
      let splashCooldown = 0;

      // Sync resting rod tip & Verlet lure position immediately before frame 1
      builtHarbor.updateRodAndLine(
        new THREE.Vector3(0, 0, 0),
        physics.loadout,
        rodPitchRad,
        rodYawRad,
        0,
        physics.lineNodes,
        0,
        0.016,
      );
      builtHarbor.getBentRodTipWorld(_tipWorld);
      physics.setRodTipWorld(_tipWorld.x, _tipWorld.y, _tipWorld.z);
      physics.resetToReady();

      const tick = () => {
        if (disposed || !gpuCtx || !waterSim || !ecology || !harbor) return;

        const now = performance.now();
        const rawDt = Math.min((now - lastNow) / 1000, 0.05);
        lastNow = now;
        const isPlaying = screenRef.current === 'playing';
        const dt = screenRef.current === 'paused' ? 0 : rawDt;
        elapsed += dt;

        // Sync mute preference cleanly
        if (audio.isMuted() !== mutedRef.current) {
          audio.setMuted(mutedRef.current);
        }

        // Gentle boat buoyancy riding the analytical Gerstner swell
        const boatWaveY = sampleGerstnerHeight(0, 0, elapsed);
        harbor.boatGroup.position.y = boatWaveY * 0.55;
        harbor.boatGroup.rotation.x = Math.sin(elapsed * 1.1) * 0.025;
        harbor.boatGroup.rotation.z = Math.cos(elapsed * 0.85) * 0.032;

        // Player aiming & rod pitch controls
        if (isPlaying) {
          if (keys.has('KeyA') || keys.has('ArrowLeft')) rodYawRad = Math.min(0.68, rodYawRad + dt * 1.35);
          if (keys.has('KeyD') || keys.has('ArrowRight')) rodYawRad = Math.max(-0.68, rodYawRad - dt * 1.35);
          if (keys.has('KeyW') || keys.has('ArrowUp')) rodPitchRad = Math.min(1.42, rodPitchRad + dt * 1.25);
          if (keys.has('KeyS') || keys.has('ArrowDown')) rodPitchRad = Math.max(0.16, rodPitchRad - dt * 1.25);
        }

        const actionHeld = isPlaying && (keys.has('Space') || pointerActionHeld || uiHoldAction);
        const isReadyOrCharging = physics.castPhase === 'ready' || physics.castPhase === 'charging';

        // Update CPU 120Hz physics accumulator
        harbor.getBentRodTipWorld(_tipWorld);
        physics.setRodTipWorld(_tipWorld.x, _tipWorld.y, _tipWorld.z);

        if (isPlaying) {
          physics.advance(dt, {
            castHeld: isReadyOrCharging && actionHeld,
            reelHeld: !isReadyOrCharging && actionHeld,
            hookPullJustTriggered: hookPullQueued,
            twitchJustTriggered: twitchQueued,
            dragSettingNorm: dragRef.current,
            rodPitchRad,
            rodYawRad,
            boatX: 0,
            boatZ: 0,
            boatY: harbor.boatGroup.position.y,
            currentVecX: 0.45,
            currentVecZ: 0.12,
          });
        }
        hookPullQueued = false;
        twitchQueued = false;

        // Drain discrete physics events -> inject GPU water ripples, splash bursts & Web Audio!
        const events = physics.consumeEvents();
        let splashActive = 0;
        for (const ev of events) {
          audio.handleEvent(ev);
          if (ev.type === 'splash' || ev.type === 'jump' || ev.type === 'strike' || ev.type === 'hookset') {
            waterSim.injectImpulse(ev.x, ev.z, ev.type === 'splash' ? 2.4 : 2.8, ev.intensity * 1.2);
            ecology.emitSplashBurst(ev.x, 0.15, ev.z, ev.intensity);
            splashActive = 1.0;
            splashCooldown = 1.2;
          } else if (ev.type === 'twitch' || ev.type === 'nibble') {
            waterSim.injectImpulse(ev.x, ev.z, 1.5, ev.intensity * 0.65);
          }
        }
        if (splashCooldown > 0) {
          splashCooldown -= dt;
          splashActive = 1.0;
        }

        // Line-slicing water micro-ripple when reeling under tension
        if (physics.castPhase === 'hooked' && physics.netTensionN > 14 && Math.random() < 0.28) {
          waterSim.injectImpulse(physics.lurePos.x, physics.lurePos.z, 1.2, 0.35);
        }

        const telemetry = physics.getTelemetry(dragRef.current);
        audio.updateTelemetry(telemetry, isPlaying);

        // Sync TSL bending rod, spinning reel crank, and 20-node Verlet fishing line
        harbor.updateRodAndLine(
          new THREE.Vector3(telemetry.rodTensionWorld.x, telemetry.rodTensionWorld.y, telemetry.rodTensionWorld.z),
          physics.loadout,
          rodPitchRad,
          rodYawRad,
          telemetry.crankRPM,
          physics.lineNodes,
          telemetry.tensionRatio,
          dt,
        );

        // Show & animate hooked fighting fish on the lure end
        if (physics.castPhase === 'hooked' && physics.activeFish) {
          harbor.hookedFishGroup.visible = true;
          harbor.uHookedFishColor.value.set(physics.activeFish.color);
          harbor.hookedFishGroup.position.set(physics.fishPos.x, physics.fishPos.y, physics.fishPos.z);
          harbor.hookedFishGroup.scale.setScalar(0.8 + physics.activeFish.lengthM * 0.6);
          harbor.hookedFishGroup.rotation.y = Math.sin(elapsed * 12) * 0.45 + (physics.fishState === 'BurstRun' ? Math.PI : 0);
          harbor.hookedFishGroup.rotation.x = physics.fishState === 'AerialJump' ? -0.55 : 0.08;
        } else {
          harbor.hookedFishGroup.visible = false;
        }

        // Update GPU water compute pass & ambient ecology boids/particles
        waterSim.update(dt, elapsed, 0, 0, 0.14);
        ecology.update(dt, elapsed, telemetry.lurePos.x, telemetry.lurePos.y, telemetry.lurePos.z, splashActive);
        harbor.updateEnvironment(elapsed, 0.14);

        // Smooth camera framing: Title orbit -> First-Person Deck -> Underwater Lure Cam
        const wantUnderwater = isPlaying && underwaterRef.current && physics.castPhase !== 'ready';
        const dampK = 1 - Math.exp(-5.0 * Math.max(dt, 0.016));
        underwaterBlend += ((wantUnderwater ? 1 : 0) - underwaterBlend) * dampK;

        if (screenRef.current === 'title') {
          const orbit = Math.sin(elapsed * 0.24) * 0.28;
          _camPosDesired.set(Math.sin(orbit) * 2.2 - 0.35, 3.05 + boatWaveY * 0.35, 3.05);
          _camTarget.set(4.2, 1.85, -28);
        } else if (wantUnderwater) {
          _camPosDesired.set(
            telemetry.lurePos.x + 2.4,
            Math.max(-5.2, Math.min(-1.95, telemetry.lurePos.y - 0.15)),
            telemetry.lurePos.z + 3.8,
          );
          _camTarget.set(telemetry.lurePos.x, Math.max(-5.6, Math.min(-1.6, telemetry.lurePos.y - 0.35)), telemetry.lurePos.z);
        } else {
          _camPosDesired.set(0.18 - rodYawRad * 0.85, 2.75 + boatWaveY * 0.45, 1.38);
          _camTarget.set(-Math.sin(rodYawRad) * 16, 0.8 + (rodPitchRad - 0.44) * 3.0, -18);
        }
        camera.position.lerp(_camPosDesired, dampK);
        camera.lookAt(_camTarget);

        // Drive RenderPipeline underwater volumetric pass uniforms & submerged scene fog
        const waterAtCam = sampleGerstnerHeight(camera.position.x, camera.position.z, elapsed);
        const depthBelow = Math.max(0, waterAtCam - camera.position.y);
        const uwAmount = Math.max(underwaterBlend, depthBelow > 0.05 ? 1 : 0);
        gpuCtx.underwater.underwaterFactor.value = uwAmount;
        gpuCtx.underwater.submergeDepth.value = depthBelow;
        gpuCtx.underwater.tensionVignette.value =
          physics.castPhase === 'hooked' ? Math.max(0, (telemetry.tensionRatio - 0.65) / 0.35) : 0;

        const fogObj = harbor.scene.fog as THREE.FogExp2;
        if (uwAmount > 0.02) {
          fogObj.density = THREE.MathUtils.lerp(0.0082, 0.072, uwAmount);
          fogObj.color.lerp(_uwFogColor, uwAmount);
          (harbor.scene.background as THREE.Color).setHex(0x9bcce0).lerp(_uwBgColor, uwAmount);
        } else {
          fogObj.density = 0.0082;
          (harbor.scene.background as THREE.Color).setHex(0x9bcce0);
        }
        harbor.setUnderwaterAmount(uwAmount);

        // Render frame through modern RenderPipeline
        gpuCtx.render();

        // Throttle React HUD reconciliation to ~10Hz
        if (now - lastHudPush > 95) {
          lastHudPush = now;
          onTelemetryRef.current(telemetry, backendLabel);
        }

        cancelFrame = gpuCtx.afterDraw(tick);
      };

      cancelFrame = gpuCtx.afterDraw(tick);

      return () => {
        window.removeEventListener('resize', onResize);
      };
    };

    let cleanupResize: (() => void) | undefined;
    void init().then((fn) => {
      cleanupResize = fn;
    });

    return () => {
      disposed = true;
      cancelFrame();
      cleanupResize?.();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointerdown', onPointerDown);
      audio.dispose();
      ecology?.dispose();
      waterSim?.dispose();
      harbor?.dispose();
      gpuCtx?.dispose();
    };
  }, [onRegisterActions]);

  return (
    <div
      ref={mountRef}
      data-testid="webgpu-canvas-mount"
      className="fixed inset-0 h-full w-full overflow-hidden bg-[#163a4f]"
    />
  );
}
