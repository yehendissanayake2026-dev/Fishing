import * as THREE from 'three/webgpu';
import {
  clamp,
  color,
  float,
  positionLocal,
  pow,
  sin,
  time,
  uniform,
  vec3,
} from 'three/tsl';

export interface RodFlexUniforms {
  uRodTensionVector: { value: THREE.Vector3 };
  uRodAction: { value: number };
  uRodPower: { value: number };
  uRodLength: { value: number };
  uLineVibration: { value: number };
}

export interface RodFlexMaterialResult {
  material: THREE.MeshStandardNodeMaterial;
  uniforms: RodFlexUniforms;
  setFlexState: (
    localTension: THREE.Vector3,
    action: number,
    powerStiffness: number,
    rodLength: number,
    vibration: number,
  ) => void;
  dispose: () => void;
}

/**
 * Exact CPU mirror of the TSL vertex bending curve so the Verlet fishing line
 * attaches precisely to the flexed rod tip with zero GPU readback latency.
 * Rod blank extends along local +Y from 0 (butt grip) to rodLength (tip).
 */
export function computeFlexedRodTipLocal(
  localTension: THREE.Vector3,
  action: number,
  powerStiffness: number,
  rodLength: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  // Bend power exponent: 0.0 -> Fast/Tip-flex (exponent ~3.5), 1.0 -> Slow/Parabolic (exponent ~1.65)
  const clampedAction = Math.max(0, Math.min(1, action));
  const exponent = 3.55 - clampedAction * 1.9;
  const maxSafeDeflection = rodLength * 0.56;
  const safePower = Math.max(8, powerStiffness);

  // At tip t = 1, t^exponent == 1
  const rawDx = localTension.x / safePower;
  const rawDz = localTension.z / safePower;
  const mag = Math.hypot(rawDx, rawDz);
  const clampedMag = mag > maxSafeDeflection ? maxSafeDeflection / mag : 1;
  const dx = rawDx * clampedMag;
  const dz = rawDz * clampedMag;

  // Approximate arc-length preservation foreshortening along rod axis Y
  const bendMag = Math.hypot(dx, dz);
  const foreshorten = bendMag * bendMag / Math.max(0.8, rodLength * (1.15 + (exponent - 1.5) * 0.25));
  const dy = Math.max(rodLength * 0.35, rodLength - Math.min(rodLength * 0.42, foreshorten));

  return out.set(dx, dy, dz);
}

/**
 * Creates a TSL MeshStandardNodeMaterial whose positionNode procedurally bends
 * the fishing rod blank along a cubic/parabolic deflection curve (no rigged keyframes!).
 */
export function createRodFlexMaterial(
  baseColorHex = 0x222c34,
  rodLength = 2.65,
  rodAction = 0.35,
  rodPower = 48,
): RodFlexMaterialResult {
  const material = new THREE.MeshStandardNodeMaterial();

  const uRodTensionVector = uniform(new THREE.Vector3(0, 0, 0));
  const uRodAction = uniform(rodAction);
  const uRodPower = uniform(rodPower);
  const uRodLength = uniform(rodLength);
  const uLineVibration = uniform(0);

  // Normalized distance from rod butt (0.0 = handle, 1.0 = flexible tip)
  const t = clamp(positionLocal.y.div(uRodLength), 0.0, 1.0);

  // Fast Tip-Flex (action=0 -> exponent 3.55) vs Full-Parabolic (action=1 -> exponent 1.65)
  const actionExp = float(3.55).sub(clamp(uRodAction, 0.0, 1.0).mul(1.9));
  const bendWeight = pow(t, actionExp);

  // Compute clamped tip displacement vector in rod local space
  const safePower = uRodPower.max(float(8.0));
  const rawDisp = vec3(
    uRodTensionVector.x.div(safePower),
    float(0.0),
    uRodTensionVector.z.div(safePower),
  );
  const rawLen = rawDisp.length().max(float(0.0001));
  const maxDeflect = uRodLength.mul(0.56);
  const scaleClamped = maxDeflect.div(rawLen).min(float(1.0));
  const tipDisp = rawDisp.mul(scaleClamped);

  // Subtle high-frequency tip tremor during headshakes / screaming drag
  const tremor = sin(time.mul(52.0)).mul(uLineVibration).mul(0.045).mul(bendWeight);

  // Foreshorten Y proportionally to squared lateral bend to preserve visual blank length
  const lateralOffset = vec3(tipDisp.x.mul(bendWeight).add(tremor), float(0.0), tipDisp.z.mul(bendWeight));
  const bendSq = tipDisp.x.mul(tipDisp.x).add(tipDisp.z.mul(tipDisp.z));
  const foreshorten = bendSq
    .div(uRodLength.mul(float(1.15).add(actionExp.sub(1.5).mul(0.25))))
    .min(uRodLength.mul(0.42))
    .mul(pow(t, float(2.0)));

  material.positionNode = vec3(
    positionLocal.x.add(lateralOffset.x),
    positionLocal.y.sub(foreshorten),
    positionLocal.z.add(lateralOffset.z),
  );

  material.colorNode = color(baseColorHex);
  material.roughnessNode = float(0.26);
  material.metalnessNode = float(0.58);

  const setFlexState = (
    localTension: THREE.Vector3,
    action: number,
    powerStiffness: number,
    length: number,
    vibration: number,
  ) => {
    uRodTensionVector.value.copy(localTension);
    uRodAction.value = action;
    uRodPower.value = powerStiffness;
    uRodLength.value = length;
    uLineVibration.value = vibration;
  };

  return {
    material,
    uniforms: {
      uRodTensionVector,
      uRodAction,
      uRodPower,
      uRodLength,
      uLineVibration,
    },
    setFlexState,
    dispose: () => {
      material.dispose();
    },
  };
}
