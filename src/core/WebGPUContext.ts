import * as THREE from 'three/webgpu';
import {
  Fn,
  clamp,
  color,
  cos,
  float,
  max,
  mix,
  pass,
  pow,
  screenUV,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

export interface WebGPUContextOptions {
  container: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  waterLevel?: number;
  onDeviceLost?: (reason: string) => void;
}

export interface UniformValueRef<T> {
  value: T;
}

export interface UnderwaterUniforms {
  underwaterFactor: UniformValueRef<number>;
  submergeDepth: UniformValueRef<number>;
  turbidity: UniformValueRef<number>;
  sunScreenX: UniformValueRef<number>;
  sunScreenY: UniformValueRef<number>;
  tensionVignette: UniformValueRef<number>;
}

export interface WebGPUContext {
  renderer: THREE.WebGPURenderer;
  renderPipeline: THREE.RenderPipeline;
  scenePass: ReturnType<typeof pass>;
  isWebGPU: boolean;
  isSoftwareGl: boolean;
  underwater: UnderwaterUniforms;
  render: () => void;
  resize: (width: number, height: number) => void;
  afterDraw: (cb: () => void) => () => void;
  dispose: () => void;
}

function detectSoftwareRenderer(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

/**
 * Initializes Three.js r188 WebGPURenderer (with automatic WebGL2 Node backend fallback),
 * builds the RenderPipeline with a TSL underwater volumetric depth/caustics/light-shaft pass,
 * and attaches WebGPU device loss listeners.
 */
export async function createWebGPUContext(options: WebGPUContextOptions): Promise<WebGPUContext> {
  const { container, scene, camera, onDeviceLost } = options;
  const isSoftwareGl = detectSoftwareRenderer();
  const hasWebGPUApi = typeof navigator !== 'undefined' && 'gpu' in navigator;

  const renderer = new THREE.WebGPURenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    forceWebGL: false,
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));

  const rect = container.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width || window.innerWidth));
  const height = Math.max(1, Math.floor(rect.height || window.innerHeight));
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);

  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // Must await renderer.init() before any compute or RenderPipeline call
  await renderer.init();

  const backend = renderer.backend as unknown as {
    isWebGPUBackend?: boolean;
    device?: { lost?: Promise<{ reason: string; message?: string }> };
  };
  const isWebGPU = Boolean(hasWebGPUApi && backend?.isWebGPUBackend);

  if (backend?.device?.lost) {
    backend.device.lost.then((info) => {
      if (info.reason === 'unknown') {
        onDeviceLost?.(info.reason);
      }
    });
  }

  container.innerHTML = '';
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  // Build modern RenderPipeline (replaces deprecated PostProcessing in Three.js r183+)
  const renderPipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');

  // Dynamic uniforms synced from CPU camera & fight state
  const underwaterFactor = uniform(0);
  const submergeDepth = uniform(0);
  const turbidity = uniform(0.55);
  const sunScreenX = uniform(0.32);
  const sunScreenY = uniform(0.84);
  const tensionVignette = uniform(0);

  const deepWaterTint = color(0x093b4f);
  const shallowAquaTint = color(0x1f7f8c);
  const causticTint = color(0x7be0dc);
  const shaftTint = color(0xc9f3ea);

  const underwaterComposite = Fn(() => {
    // Subtle refraction wave wobble strictly when submerged
    const wobbleX = sin(screenUV.y.mul(22.0).add(time.mul(2.1))).mul(0.0045).mul(underwaterFactor);
    const wobbleY = cos(screenUV.x.mul(18.0).add(time.mul(1.7))).mul(0.0035).mul(underwaterFactor);
    const distortedUV = vec2(
      clamp(screenUV.x.add(wobbleX), 0.0, 1.0),
      clamp(screenUV.y.add(wobbleY), 0.0, 1.0),
    );

    const baseCol = sceneColor.sample(distortedUV);

    // Beer-Lambert-inspired vertical depth fog gradient inside screen space
    const verticalDepth = clamp(float(1.0).sub(screenUV.y), 0.0, 1.0);
    const depthFactor = clamp(
      verticalDepth.mul(0.65).add(submergeDepth.mul(0.09)).mul(turbidity.add(0.45)),
      0.0,
      0.92,
    );
    const fogColor = mix(shallowAquaTint, deepWaterTint, verticalDepth);
    const absorbedRGB = mix(baseCol.rgb, fogColor, depthFactor.mul(0.72));

    // Animated submerged volumetric light shafts descending from sun azimuth
    const toSunX = screenUV.x.sub(sunScreenX).add(verticalDepth.mul(0.18));
    const rays1 = pow(clamp(cos(toSunX.mul(18.0).add(time.mul(0.35))).mul(0.5).add(0.5), 0.0, 1.0), 5.0);
    const rays2 = pow(clamp(cos(toSunX.mul(31.0).sub(time.mul(0.28))).mul(0.5).add(0.5), 0.0, 1.0), 7.0);
    const shaftFade = smoothstep(0.0, 0.25, screenUV.y).mul(smoothstep(1.0, 0.15, verticalDepth));
    const lightShafts = shaftTint.mul(rays1.mul(0.18).add(rays2.mul(0.12))).mul(shaftFade);

    // Fine layered caustic filaments descending near upper sunlit water column
    const uA = screenUV.x.mul(16.0).add(screenUV.y.mul(9.0)).add(time.mul(1.1));
    const uB = screenUV.x.mul(-13.0).add(screenUV.y.mul(14.0)).sub(time.mul(0.95));
    const uC = screenUV.x.mul(22.0).sub(screenUV.y.mul(18.0)).add(time.mul(1.35));
    const w1 = float(1.0).sub(sin(uA).abs());
    const w2 = float(1.0).sub(sin(uB).abs());
    const w3 = float(1.0).sub(cos(uC).abs());
    const caustics = pow(clamp(w1.mul(w2).mul(0.75).add(w2.mul(w3).mul(0.45)), 0.0, 1.0), 3.0);
    const causticMask = smoothstep(0.05, 0.85, screenUV.y).mul(0.19);
    const underwaterRGB = absorbedRGB.add(lightShafts).add(causticTint.mul(caustics.mul(causticMask)));

    // Radial edge darkening when underwater (mask/goggle depth cue) or near breaking strain
    const distFromCenter = screenUV.sub(vec2(0.5, 0.5)).length();
    const uwVignette = smoothstep(0.85, 0.28, distFromCenter);
    const finalUwRGB = underwaterRGB.mul(mix(float(1.0), uwVignette, float(0.42)));

    const blended = mix(baseCol.rgb, finalUwRGB, clamp(underwaterFactor, 0.0, 1.0));

    // Diegetic subtle amber/coral edge cue only when line tension is extreme (>82%)
    const tensionEdge = smoothstep(0.35, 0.78, distFromCenter).mul(clamp(tensionVignette, 0.0, 1.0)).mul(0.38);
    const strained = mix(blended, vec3(0.85, 0.28, 0.18), tensionEdge);

    // Slight crisp contrast lift when above water
    const aboveTone = max(strained, vec3(0.0));
    return vec4(mix(aboveTone, finalUwRGB, clamp(underwaterFactor, 0.0, 1.0)), 1.0);
  });

  renderPipeline.outputNode = underwaterComposite();

  const render = () => {
    renderPipeline.render();
  };

  const resize = (newWidth: number, newHeight: number) => {
    const w = Math.max(1, Math.floor(newWidth));
    const h = Math.max(1, Math.floor(newHeight));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };

  // Software-WebGL cooperative pacing so headless Chromium stays responsive
  const afterDraw = (cb: () => void): (() => void) => {
    let timerId = 0;
    let cancelled = false;
    if (!isSoftwareGl || isWebGPU) {
      const rafId = requestAnimationFrame(() => {
        if (!cancelled) cb();
      });
      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
      };
    }

    // Pace software WebGL via fenceSync poll + 80ms rest when available
    try {
      const gl = renderer.domElement.getContext('webgl2');
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (cancelled) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
          if (status === gl.UNSIGNALED) {
            timerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timerId = window.setTimeout(() => {
              if (!cancelled) cb();
            }, 80);
          }
        };
        timerId = window.setTimeout(poll, 5);
        return () => {
          cancelled = true;
          clearTimeout(timerId);
        };
      }
    } catch {
      // Fallback timeout pacing if fenceSync unavailable
    }
    timerId = window.setTimeout(() => {
      if (!cancelled) cb();
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timerId);
    };
  };

  const dispose = () => {
    renderPipeline.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return {
    renderer,
    renderPipeline,
    scenePass,
    isWebGPU,
    isSoftwareGl,
    underwater: {
      underwaterFactor,
      submergeDepth,
      turbidity,
      sunScreenX,
      sunScreenY,
      tensionVignette,
    },
    render,
    resize,
    afterDraw,
    dispose,
  };
}
