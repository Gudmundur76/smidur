/**
 * Phase 68 — motion: springs, the first-person weapon rig and locomotion clip selection.
 *
 * Pure math (no three.js, no DOM) so it is unit-testable; exposed to games through
 * `@amplify/game/render` (client/src/runtime/render.ts), which applies the pose to three objects.
 */

/** Damped spring toward `target`. Stable for any dt (sub-stepped at 120 Hz). */
export function createSpring(stiffness = 120, damping = 14, initial = 0) {
  let value = initial;
  let velocity = 0;
  let target = initial;
  return {
    get value() {
      return value;
    },
    get velocity() {
      return velocity;
    },
    set target(next: number) {
      target = next;
    },
    get target() {
      return target;
    },
    /** Instant velocity change (recoil, landing dip). */
    kick(impulse: number) {
      velocity += impulse;
    },
    snap(next: number) {
      value = next;
      target = next;
      velocity = 0;
    },
    update(dt: number) {
      if (!(dt > 0)) return value;
      let remaining = Math.min(dt, 0.1);
      while (remaining > 1e-6) {
        const step = Math.min(remaining, 1 / 120);
        const force = (target - value) * stiffness - velocity * damping;
        velocity += force * step;
        value += velocity * step;
        remaining -= step;
      }
      return value;
    },
  };
}
export type Spring = ReturnType<typeof createSpring>;

export type ViewmodelInput = {
  /** Horizontal speed normalised to the walk speed (0 idle, 1 walk, ~1.6 sprint). */
  speed: number;
  grounded?: boolean;
  sprinting?: boolean;
  aiming?: boolean;
  crouching?: boolean;
  /** Mouse/stick look delta this frame (pixels or scaled stick units). */
  lookX?: number;
  lookY?: number;
};

export type ViewmodelPose = {
  /** Offsets in camera space (metres) added to the weapon's hip/aim position. */
  x: number;
  y: number;
  z: number;
  /** Rotation offsets (radians). */
  pitch: number;
  yaw: number;
  roll: number;
  /** 0 = hip, 1 = fully aimed down sights. */
  aim: number;
  /** Camera field of view to apply this frame. */
  fov: number;
  /** Extra camera pitch from recoil (radians, apply to the view, not just the weapon). */
  cameraKick: number;
};

export type ViewmodelOptions = {
  hipFov?: number;
  aimFov?: number;
  /** Seconds to go from hip to sights. */
  aimTime?: number;
  bobAmount?: number;
  swayAmount?: number;
};

/**
 * Procedural first-person weapon motion: walk bob (figure-eight), look sway, recoil springs with
 * recovery, aim-down-sights blend + FOV zoom, sprint lowering, crouch dip and landing impact.
 * All motion is damped while aiming so the optic stays steady.
 */
export function createViewmodelRig(options: ViewmodelOptions = {}) {
  const hipFov = options.hipFov ?? 72;
  const aimFov = options.aimFov ?? 52;
  const aimTime = Math.max(0.05, options.aimTime ?? 0.18);
  const bobAmount = options.bobAmount ?? 1;
  const swayAmount = options.swayAmount ?? 1;

  const swayX = createSpring(90, 12);
  const swayY = createSpring(90, 12);
  const recoilPitch = createSpring(160, 18);
  const recoilBack = createSpring(220, 22);
  const recoilRoll = createSpring(140, 16);
  const cameraKick = createSpring(110, 16);
  const dip = createSpring(140, 15);
  const sprint = createSpring(60, 12);
  const crouch = createSpring(60, 12);
  let aim = 0;
  let phase = 0;
  let bobWeight = 0;
  let wasGrounded = true;
  let airTime = 0;
  const pose: ViewmodelPose = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, aim: 0, fov: hipFov, cameraKick: 0 };

  return {
    get pose(): ViewmodelPose {
      return pose;
    },
    /** Weapon fired: `strength` 1 = rifle, ~2.5 shotgun, ~4 rocket. Aiming reduces kick by 40 %. */
    kick(strength = 1, random: () => number = Math.random) {
      const scale = strength * (aim > 0.5 ? 0.6 : 1);
      recoilPitch.kick(2.2 * scale);
      recoilBack.kick(1.4 * scale);
      recoilRoll.kick((random() - 0.5) * 1.6 * scale);
      cameraKick.kick(0.9 * scale);
    },
    /** Landing after a jump/fall; `impact` ≈ fall speed in m/s. */
    land(impact: number) {
      dip.kick(-Math.min(6, Math.abs(impact)) * 0.35);
    },
    update(dt: number, input: ViewmodelInput): ViewmodelPose {
      const step = Math.max(0, Math.min(dt, 0.1));
      const grounded = input.grounded ?? true;
      const aiming = Boolean(input.aiming) && !input.sprinting;
      aim += ((aiming ? 1 : 0) - aim) * Math.min(1, step / aimTime * 3);
      if (Math.abs(aim - (aiming ? 1 : 0)) < 0.002) aim = aiming ? 1 : 0;

      // Landing detection for games that do not call land() themselves.
      if (!grounded) airTime += step;
      if (grounded && !wasGrounded && airTime > 0.25) dip.kick(-Math.min(2.2, airTime * 2.4));
      if (grounded) airTime = 0;
      wasGrounded = grounded;

      const speed = Math.max(0, Math.min(2, input.speed));
      const targetBob = grounded ? Math.min(1, speed) : 0;
      bobWeight += (targetBob - bobWeight) * Math.min(1, step * 8);
      phase += step * (6 + speed * 4.5);
      const steady = 1 - aim * 0.85;
      const bob = bobWeight * bobAmount * steady * (input.sprinting ? 1.6 : 1);

      swayX.target = -(input.lookX ?? 0) * 0.0009 * swayAmount * steady;
      swayY.target = (input.lookY ?? 0) * 0.0009 * swayAmount * steady;
      sprint.target = input.sprinting && grounded ? 1 : 0;
      crouch.target = input.crouching ? 1 : 0;
      for (const spring of [swayX, swayY, recoilPitch, recoilBack, recoilRoll, cameraKick, dip, sprint, crouch]) spring.update(step);

      pose.x = Math.sin(phase) * 0.012 * bob + swayX.value + sprint.value * 0.05;
      pose.y = -Math.abs(Math.cos(phase)) * 0.014 * bob + swayY.value + dip.value * 0.35 - sprint.value * 0.06 - crouch.value * 0.02;
      pose.z = recoilBack.value * 0.6;
      pose.pitch = recoilPitch.value * 0.4 - sprint.value * 0.35 + swayY.value * 2;
      pose.yaw = swayX.value * 3 + sprint.value * 0.45;
      pose.roll = recoilRoll.value * 0.3 + Math.sin(phase * 0.5) * 0.01 * bob + swayX.value * 4;
      pose.aim = aim;
      pose.fov = hipFov + (aimFov - hipFov) * aim;
      pose.cameraKick = cameraKick.value * 0.2;
      return pose;
    },
  };
}
export type ViewmodelRig = ReturnType<typeof createViewmodelRig>;

export type LocomotionClips = {
  idle: string;
  walk?: string;
  run?: string;
  jump?: string;
  fall?: string;
  crouch?: string;
};

/**
 * Picks the locomotion clip from movement speed with hysteresis (no idle/walk flicker at the
 * threshold) and returns the playback rate that keeps feet matched to ground speed.
 */
export function createLocomotion(clips: LocomotionClips, options: { walkSpeed?: number; runSpeed?: number } = {}) {
  const walkSpeed = options.walkSpeed ?? 3;
  const runSpeed = options.runSpeed ?? 6;
  let current = clips.idle;
  let rate = 1;
  let airborne = 0;
  return {
    get clip() {
      return current;
    },
    get rate() {
      return rate;
    },
    /** `speed` in m/s. Returns the clip name to pass to animator.play(). */
    update(dt: number, state: { speed: number; grounded?: boolean; crouching?: boolean; verticalVelocity?: number }) {
      const speed = Math.max(0, state.speed);
      airborne = state.grounded === false ? airborne + Math.max(0, dt) : 0;
      let next = current;
      if (airborne > 0.12 && (clips.fall || clips.jump)) {
        next = (state.verticalVelocity ?? 0) > 0.5 && clips.jump ? clips.jump : clips.fall ?? clips.jump!;
      } else if (state.crouching && clips.crouch) {
        next = clips.crouch;
      } else {
        const isRun = current === clips.run;
        const isWalk = current === clips.walk;
        const runEnter = (walkSpeed + runSpeed) / 2;
        const runExit = runEnter * 0.85;
        const walkEnter = 0.35;
        const walkExit = 0.2;
        if (clips.run && (speed > runEnter || (isRun && speed > runExit))) next = clips.run;
        else if (clips.walk && (speed > walkEnter || ((isWalk || isRun) && speed > walkExit))) next = clips.walk;
        else if (!clips.walk && clips.run && speed > walkEnter) next = clips.run;
        else next = clips.idle;
      }
      current = next;
      if (current === clips.run) rate = Math.max(0.7, Math.min(1.5, speed / runSpeed));
      else if (current === clips.walk) rate = Math.max(0.6, Math.min(1.6, speed / walkSpeed));
      else rate = 1;
      return current;
    },
  };
}
export type Locomotion = ReturnType<typeof createLocomotion>;

export type WeatherKind = "rain" | "drizzle" | "snow" | "none";
export const WEATHER_SETTINGS: Record<Exclude<WeatherKind, "none">, { count: number; fallSpeed: number; length: number; width: number; opacity: number; drift: number }> = {
  rain: { count: 2400, fallSpeed: 22, length: 0.55, width: 0.012, opacity: 0.35, drift: 1.5 },
  drizzle: { count: 1400, fallSpeed: 11, length: 0.22, width: 0.008, opacity: 0.25, drift: 0.8 },
  snow: { count: 1800, fallSpeed: 1.6, length: 0.05, width: 0.05, opacity: 0.8, drift: 0.9 },
};

/** Particle budget per quality tier (phones get a fraction; nobody gets an unreadable screen). */
export function weatherCount(kind: Exclude<WeatherKind, "none">, tier: "low" | "medium" | "high", intensity = 1) {
  const scale = tier === "low" ? 0.35 : tier === "medium" ? 0.65 : 1;
  return Math.max(50, Math.round(WEATHER_SETTINGS[kind].count * scale * Math.max(0, Math.min(1.5, intensity))));
}
