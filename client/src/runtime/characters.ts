/**
 * Phase 76 — procedural characters for generated games.
 *
 * Generated games used to assemble people from one cylinder, one cone and one sphere. These
 * builders give every game anatomically proportioned, jointed characters with layered materials
 * (cloth, leather, metal, skin) and procedural animation (gait, attack swing, hit flinch, death fall),
 * so a game reads as a game even before any GLB model exists. A rigged GLB from the Visual Kit is
 * still preferred when present — these are the high-quality fallback, not a replacement.
 */
import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  type BufferGeometry,
  type Material,
} from "three";
import { proceduralSurface, type ProceduralSurface } from "./surfaces";

export type CharacterPalette = {
  skin?: number;
  cloth?: number;
  leather?: number;
  metal?: number;
  accent?: number;
  /** Glowing eyes for undead/monsters (omit for humans). */
  eyes?: number;
};
export type CharacterState = {
  /** Ground speed in m/s (drives gait cadence and amplitude). */
  speed?: number;
  /** Attack progress 0..1 while swinging, otherwise undefined/-1. */
  attack?: number;
  /** "light" = one-hand swing, "heavy" = overhead two-hand slam. */
  attackKind?: "light" | "heavy";
  /** Hit flinch 0..1 (decays in the game; 1 = just hit). */
  hit?: number;
  dead?: boolean;
  airborne?: boolean;
  /** Dodge roll progress 0..1. */
  roll?: number;
};

const MATERIAL_CACHE = new Map<string, MeshStandardMaterial>();
function surface(kind: ProceduralSurface, color: number, repeat = 2) {
  const key = `${kind}|${color}|${repeat}`;
  let base = MATERIAL_CACHE.get(key);
  if (!base) {
    const c = new Color(color);
    const light = c.clone().lerp(new Color(0xffffff), 0.12);
    base = proceduralSurface(kind, { repeat, palette: { dark: c.clone().multiplyScalar(0.6).getHex(), light: light.getHex() } });
    MATERIAL_CACHE.set(key, base);
  }
  return withRim(base.clone());
}
/**
 * Fresnel rim light: a thin cool edge on every character so silhouettes read against dark,
 * foggy arenas (the standard readability trick in third-person action games).
 */
export function withRim<T extends MeshStandardMaterial>(material: T, color = 0xa8c4d4, strength = 0.42): T {
  const rim = new Color(color).multiplyScalar(strength);
  material.onBeforeCompile = shader => {
    shader.uniforms.amplifyRim = { value: rim };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 amplifyRim;")
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\n  float amplifyFres = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);\n  totalEmissiveRadiance += amplifyRim * amplifyFres;",
      );
  };
  material.customProgramCacheKey = () => `amplify-rim-${rim.getHexString()}`;
  return material;
}
function skinMaterial(color: number) {
  return withRim(new MeshStandardMaterial({ color, roughness: 0.62, metalness: 0 }));
}
function glow(color: number) {
  return new MeshStandardMaterial({ color: 0x000000, emissive: new Color(color), emissiveIntensity: 3, roughness: 1 });
}
function mesh(geometry: BufferGeometry, material: Material, parent: Object3D, position?: [number, number, number], scale?: [number, number, number]) {
  const m = new Mesh(geometry, material);
  m.castShadow = true;
  m.receiveShadow = true;
  if (position) m.position.set(...position);
  if (scale) m.scale.set(...scale);
  parent.add(m);
  return m;
}
/** Tapered limb hanging down from its pivot (top at y=0). */
function limb(length: number, top: number, bottom: number, material: Material, parent: Object3D) {
  const geometry = new CylinderGeometry(top, bottom, length, 10, 1);
  geometry.translate(0, -length / 2, 0);
  const m = mesh(geometry, material, parent);
  mesh(new SphereGeometry(bottom * 1.05, 10, 8), material, parent, [0, -length, 0]);
  return m;
}
function joint(parent: Object3D, position: [number, number, number]) {
  const g = new Group();
  g.position.set(...position);
  parent.add(g);
  return g;
}
function damp(current: number, target: number, rate: number, dt: number) {
  return target + (current - target) * Math.exp(-rate * dt);
}
const ease = (t: number) => t * t * (3 - 2 * t);

function collectMaterials(root: Object3D) {
  const list: MeshStandardMaterial[] = [];
  root.traverse(node => {
    const material = (node as Mesh).material as MeshStandardMaterial | undefined;
    if (material && "emissive" in material && !list.includes(material)) list.push(material);
  });
  return list;
}
/** Hit flash / burn tint for any character: `flash(0xffffff, 0.8)`, `flash(0, 0)` to clear. */
function flasher(root: Object3D) {
  const materials = collectMaterials(root);
  const original = materials.map(material => ({ color: material.emissive.getHex(), intensity: material.emissiveIntensity }));
  return (color: number, amount: number) => {
    materials.forEach((material, index) => {
      if (amount <= 0) {
        material.emissive.setHex(original[index].color);
        material.emissiveIntensity = original[index].intensity;
      } else if (original[index].intensity < 2) {
        material.emissive.setHex(color);
        material.emissiveIntensity = amount;
      }
    });
  };
}

// --- weapons ------------------------------------------------------------------------------------

export type WeaponKind = "axe" | "sword" | "club" | "spear" | "flaming-sword" | "none";
export function createWeapon(kind: WeaponKind, palette: CharacterPalette = {}, scale = 1) {
  const group = new Group();
  const wood = surface("wood", palette.leather ?? 0x5a3c24, 1);
  const iron = surface("metal", palette.metal ?? 0x8c9096, 1);
  if (kind === "none") return group;
  if (kind === "axe") {
    limb(0.78 * scale, 0.018 * scale, 0.022 * scale, wood, group).rotation.x = Math.PI;
    const shape = new Shape();
    shape.moveTo(0, 0);
    shape.quadraticCurveTo(0.1, 0.02, 0.17, 0.11);
    shape.quadraticCurveTo(0.2, 0, 0.17, -0.11);
    shape.quadraticCurveTo(0.1, -0.05, 0, -0.06);
    shape.lineTo(0, 0);
    const head = new ExtrudeGeometry(shape, { depth: 0.014 * scale, bevelEnabled: true, bevelSize: 0.006 * scale, bevelThickness: 0.006 * scale, bevelSegments: 1 });
    head.scale(scale, scale, 1);
    head.translate(0.01 * scale, 0, -0.007 * scale);
    mesh(head, iron, group, [0, 0.7 * scale, 0]);
  } else if (kind === "sword" || kind === "flaming-sword") {
    const blade = new BoxGeometry(0.05 * scale, 0.92 * scale, 0.01 * scale);
    blade.translate(0, 0.56 * scale, 0);
    mesh(blade, kind === "flaming-sword" ? glow(palette.accent ?? 0xff6a1a) : iron, group);
    mesh(new BoxGeometry(0.22 * scale, 0.03 * scale, 0.04 * scale), iron, group, [0, 0.1 * scale, 0]);
    limb(0.14 * scale, 0.02 * scale, 0.02 * scale, wood, group).position.y = 0.09 * scale;
  } else if (kind === "club") {
    const geometry = new CylinderGeometry(0.07 * scale, 0.025 * scale, 0.8 * scale, 8);
    geometry.translate(0, 0.4 * scale, 0);
    mesh(geometry, wood, group);
  } else if (kind === "spear") {
    limb(1.6 * scale, 0.016 * scale, 0.016 * scale, wood, group).rotation.x = Math.PI;
    mesh(new ConeGeometry(0.035 * scale, 0.22 * scale, 6), iron, group, [0, 1.7 * scale, 0]);
  }
  return group;
}

// --- humanoid -----------------------------------------------------------------------------------

export type HumanoidOptions = {
  /** Standing height in metres (1.8 human, 3–6 giants). */
  height?: number;
  build?: "lean" | "average" | "heavy";
  palette?: CharacterPalette;
  hood?: boolean;
  cloak?: boolean;
  /** "cap" = rounded iron cap with nose guard (no horns), "none" = bare head. */
  helmet?: "none" | "cap" | "full";
  beard?: boolean;
  /** Shoulder plates + chest plate. */
  armor?: boolean;
  weapon?: WeaponKind;
  /** Shield on the left arm. */
  shield?: boolean;
  /** Hunched, gaunt undead posture. */
  undead?: boolean;
};

export function createHumanoid(options: HumanoidOptions = {}) {
  const height = options.height ?? 1.8;
  const s = height / 1.8;
  const width = options.build === "heavy" ? 1.22 : options.build === "lean" ? 0.9 : 1;
  const p = { skin: 0xb98a6e, cloth: 0x3b4035, leather: 0x4a3222, metal: 0x7d8288, accent: 0xc9a24b, ...options.palette };
  const skin = options.undead ? surface("leather", 0x6f7468, 1) : skinMaterial(p.skin);
  const cloth = surface("fabric", p.cloth, 2);
  const leather = surface("leather", p.leather, 2);
  const metal = surface("metal", p.metal, 1);

  const root = new Group();
  root.name = "humanoid";
  const legLen = 0.86 * s;
  const hips = joint(root, [0, legLen + 0.04 * s, 0]);
  const spine = joint(hips, [0, 0.06 * s, 0]);
  const chest = joint(spine, [0, 0.24 * s, 0]);

  // Torso: lathe profile (waist → ribcage → shoulders), flattened front-to-back.
  const torsoProfile = [
    new Vector2(0.001, -0.3), new Vector2(0.15, -0.3), new Vector2(0.165, -0.18), new Vector2(0.145, -0.05),
    new Vector2(0.165, 0.08), new Vector2(0.19, 0.2), new Vector2(0.2, 0.3), new Vector2(0.15, 0.37), new Vector2(0.06, 0.4), new Vector2(0.001, 0.4),
  ].map(v => new Vector2(v.x * s * width, v.y * s));
  const torsoGeometry = new LatheGeometry(torsoProfile, 16);
  mesh(torsoGeometry, options.armor ? leather : cloth, chest, [0, 0, 0], [1, 1, 0.66]);
  // Belt and tunic skirt.
  mesh(new TorusGeometry(0.155 * s * width, 0.022 * s, 6, 18), leather, spine, [0, -0.02 * s, 0], [1, 0.66, 1]).rotation.x = Math.PI / 2;
  const skirt = new CylinderGeometry(0.16 * s * width, 0.21 * s * width, 0.3 * s, 14, 1, true);
  skirt.translate(0, -0.17 * s, 0);
  mesh(skirt, cloth, spine, [0, 0, 0], [1, 1, 0.75]).material = (() => { const m = withRim(cloth.clone()); m.side = DoubleSide; return m; })();
  if (options.armor) {
    mesh(new SphereGeometry(0.2 * s * width, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2.2), metal, chest, [0, 0.16 * s, 0.02 * s], [1, 0.9, 0.7]);
  }

  const neck = joint(chest, [0, 0.4 * s, 0]);
  mesh(new CylinderGeometry(0.05 * s, 0.06 * s, 0.1 * s, 8), skin, neck, [0, 0.04 * s, 0]);
  const head = joint(neck, [0, 0.1 * s, 0]);
  mesh(new SphereGeometry(0.105 * s, 18, 14), skin, head, [0, 0.1 * s, 0], [0.9, 1.1, 1]);
  mesh(new BoxGeometry(0.12 * s, 0.07 * s, 0.1 * s), skin, head, [0, 0.03 * s, 0.025 * s]); // jaw
  mesh(new ConeGeometry(0.018 * s, 0.05 * s, 4), skin, head, [0, 0.09 * s, 0.1 * s]).rotation.x = Math.PI / 2; // nose
  if (options.beard) mesh(new ConeGeometry(0.075 * s, 0.17 * s, 8), surface("fabric", 0x5b4a3a, 1), head, [0, -0.02 * s, 0.06 * s]).rotation.x = Math.PI;
  if (p.eyes !== undefined) {
    const eye = glow(p.eyes);
    mesh(new SphereGeometry(0.012 * s, 6, 6), eye, head, [-0.035 * s, 0.11 * s, 0.09 * s]);
    mesh(new SphereGeometry(0.012 * s, 6, 6), eye, head, [0.035 * s, 0.11 * s, 0.09 * s]);
  }
  if (options.helmet === "cap" || options.helmet === "full") {
    mesh(new SphereGeometry(0.118 * s, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), metal, head, [0, 0.11 * s, 0], [0.95, 1.05, 1.05]);
    mesh(new BoxGeometry(0.018 * s, 0.09 * s, 0.015 * s), metal, head, [0, 0.09 * s, 0.115 * s]); // nose guard
    if (options.helmet === "full") mesh(new CylinderGeometry(0.12 * s, 0.12 * s, 0.09 * s, 14, 1, true), metal, head, [0, 0.06 * s, 0]);
  }
  if (options.hood) {
    const hoodMaterial = withRim(cloth.clone());
    hoodMaterial.side = DoubleSide;
    const hood = mesh(new SphereGeometry(0.15 * s, 16, 12, Math.PI * 0.18, Math.PI * 1.64, 0, Math.PI * 0.62), hoodMaterial, head, [0, 0.1 * s, -0.01 * s], [1, 1.12, 1.15]);
    hood.rotation.y = Math.PI;
    mesh(new ConeGeometry(0.06 * s, 0.14 * s, 8), hoodMaterial, head, [0, 0.12 * s, -0.15 * s]).rotation.x = -Math.PI / 2.4;
  }

  // Arms.
  const shoulderX = 0.21 * s * width;
  const makeArm = (side: 1 | -1) => {
    const shoulder = joint(chest, [side * shoulderX, 0.33 * s, 0]);
    const upper = joint(shoulder, [0, 0, 0]);
    limb(0.29 * s, 0.055 * s * width, 0.045 * s * width, options.armor ? leather : cloth, upper);
    if (options.armor) mesh(new SphereGeometry(0.085 * s * width, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), metal, shoulder, [side * 0.015 * s, 0.01 * s, 0], [1.1, 0.8, 1]);
    const fore = joint(upper, [0, -0.29 * s, 0]);
    limb(0.26 * s, 0.043 * s * width, 0.034 * s, options.undead ? skin : leather, fore);
    const hand = joint(fore, [0, -0.28 * s, 0]);
    mesh(new BoxGeometry(0.07 * s, 0.09 * s, 0.035 * s), skin, hand, [0, -0.03 * s, 0]);
    return { shoulder, upper, fore, hand };
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);
  const weapon = createWeapon(options.weapon ?? "none", p, s);
  weapon.rotation.x = Math.PI / 2;
  weapon.position.set(0, -0.04 * s, 0);
  armR.hand.add(weapon);
  if (options.shield) {
    const shield = mesh(new CylinderGeometry(0.3 * s, 0.3 * s, 0.03 * s, 20), surface("wood", 0x6a4a2c, 1), armL.fore, [-0.06 * s, -0.16 * s, 0.03 * s]);
    shield.rotation.z = Math.PI / 2;
    mesh(new SphereGeometry(0.06 * s, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), metal, shield, [0, 0.02 * s, 0]);
  }

  // Legs.
  const makeLeg = (side: 1 | -1) => {
    const thigh = joint(hips, [side * 0.09 * s * width, 0, 0]);
    limb(0.43 * s, 0.075 * s * width, 0.055 * s * width, cloth, thigh);
    const shin = joint(thigh, [0, -0.43 * s, 0]);
    limb(0.4 * s, 0.055 * s * width, 0.04 * s, leather, shin);
    const foot = joint(shin, [0, -0.41 * s, 0]);
    mesh(new BoxGeometry(0.09 * s, 0.06 * s, 0.24 * s), leather, foot, [0, -0.02 * s, 0.05 * s]);
    return { thigh, shin, foot };
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  // Cloak hangs from the shoulders and trails with speed.
  let cloakPivot: Group | null = null;
  if (options.cloak) {
    cloakPivot = joint(chest, [0, 0.36 * s, -0.12 * s]);
    const cloakGeometry = new PlaneGeometry(0.5 * s * width, 1.05 * s, 6, 12);
    cloakGeometry.translate(0, -0.525 * s, 0);
    const pos = cloakGeometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      pos.setZ(i, -Math.abs(x) * 0.35 - (Math.sin((x / s) * 18) * 0.012 + y * -0.04) * s);
    }
    cloakGeometry.computeVertexNormals();
    const cloakMaterial = withRim(cloth.clone());
    cloakMaterial.side = DoubleSide;
    mesh(cloakGeometry, cloakMaterial, cloakPivot);
  }

  const restHips = hips.position.y;
  const posture = options.undead ? 0.28 : 0.04;
  let phase = 0;
  let time = 0;
  let deathT = 0;
  let amp = 0;
  const flash = flasher(root);

  function update(dt: number, state: CharacterState = {}) {
    time += dt;
    const speed = state.speed ?? 0;
    const cadence = Math.min(14, 2.2 + speed * 2.1) / Math.sqrt(s);
    if (speed > 0.05) phase += dt * cadence;
    amp = damp(amp, Math.min(1, speed / 5) * (state.airborne ? 0.3 : 1), 10, dt);
    const sw = Math.sin(phase);
    const run = Math.min(1, speed / 7);

    legL.thigh.rotation.x = -sw * 0.75 * amp - (state.airborne ? 0.5 : 0);
    legR.thigh.rotation.x = sw * 0.75 * amp - (state.airborne ? 0.2 : 0);
    legL.shin.rotation.x = Math.max(0, Math.sin(phase - Math.PI / 2)) * 1.25 * amp + (state.airborne ? 0.8 : 0.03);
    legR.shin.rotation.x = Math.max(0, Math.sin(phase + Math.PI / 2)) * 1.25 * amp + (state.airborne ? 0.4 : 0.03);
    hips.position.y = restHips - (1 - Math.abs(Math.cos(phase))) * 0.05 * s * amp + Math.sin(time * 1.6) * 0.004 * s;
    hips.rotation.y = sw * 0.12 * amp;
    spine.rotation.x = posture + run * 0.22 + Math.sin(time * 1.6) * 0.012;
    spine.rotation.y = -sw * 0.18 * amp;

    // Arms swing opposite the legs unless attacking.
    let rUpper = -sw * 0.6 * amp;
    let rFore = -0.25 - run * 0.9;
    let rSide = 0.08;
    let twist = 0;
    const attack = state.attack ?? -1;
    if (attack >= 0 && attack <= 1) {
      const heavy = state.attackKind === "heavy";
      const windup = heavy ? 0.42 : 0.3;
      if (attack < windup) {
        const t = ease(attack / windup);
        rUpper = -(heavy ? 2.8 : 2.1) * t;
        rFore = -0.3 - 0.9 * t;
        twist = (heavy ? 0 : 0.6) * t;
      } else if (attack < windup + 0.25) {
        const t = ease((attack - windup) / 0.25);
        rUpper = -(heavy ? 2.8 : 2.1) + (heavy ? 3.4 : 2.9) * t;
        rFore = -1.2 + 1.0 * t;
        twist = (heavy ? 0 : 0.6) - 1.1 * t;
        rSide = heavy ? 0.05 : 0.3 * t;
      } else {
        const t = ease((attack - windup - 0.25) / (1 - windup - 0.25));
        rUpper = (heavy ? 0.6 : 0.8) * (1 - t);
        rFore = -0.2 - 0.05 * t;
        twist = -0.5 * (1 - t);
      }
      if (heavy) {
        armL.upper.rotation.x = rUpper * 0.9;
        armL.fore.rotation.x = rFore;
      }
    }
    armR.upper.rotation.x = rUpper;
    armR.upper.rotation.z = rSide;
    armR.fore.rotation.x = rFore;
    if (!(attack >= 0 && state.attackKind === "heavy")) {
      armL.upper.rotation.x = sw * 0.6 * amp + (options.shield ? -0.5 : 0);
      armL.upper.rotation.z = -0.08;
      armL.fore.rotation.x = -0.25 - run * 0.9 - (options.shield ? 0.9 : 0);
    }
    chest.rotation.y = twist;
    if (options.undead) {
      armL.upper.rotation.x -= 0.5;
      armR.upper.rotation.x -= attack >= 0 ? 0 : 0.5;
      head.rotation.z = Math.sin(time * 0.9) * 0.12;
    }

    const hit = state.hit ?? 0;
    spine.rotation.x -= hit * 0.45;
    head.rotation.x = -hit * 0.3 + (options.undead ? 0.25 : 0);
    flash(0xffffff, hit > 0.6 ? (hit - 0.6) * 2.5 : 0);

    if (cloakPivot) cloakPivot.rotation.x = -(0.08 + run * 0.9 + (state.airborne ? 0.5 : 0)) + Math.sin(time * 3.1 + phase) * 0.05;

    const roll = state.roll ?? -1;
    root.rotation.x = roll >= 0 && roll <= 1 ? roll * Math.PI * 2 : 0;
    if (roll >= 0 && roll <= 1) hips.position.y = restHips * (0.55 + 0.45 * Math.abs(Math.cos(roll * Math.PI)));

    if (state.dead) {
      deathT = Math.min(1, deathT + dt * 1.6);
      root.rotation.x = -ease(deathT) * Math.PI * 0.5;
      root.position.y = -ease(deathT) * 0.1 * s;
    } else if (deathT > 0) {
      deathT = 0;
      root.position.y = 0;
    }
  }

  return {
    root,
    bones: { hips, spine, chest, neck, head, armL, armR, legL, legR },
    weapon,
    height,
    update,
    /** Emissive flash/tint (e.g. burning draugr: flash(0xff5a1a, 1.5)); flash(0, 0) clears. */
    flash,
  };
}
export type Humanoid = ReturnType<typeof createHumanoid>;

// --- quadruped ----------------------------------------------------------------------------------

export type QuadrupedOptions = {
  /** Body length in metres (1.2 wolf/hound, 2.5 bear, 0.8 robot dog). */
  length?: number;
  palette?: CharacterPalette;
  /** "fur" (wolves, hounds), "hide" (boars, bears) or "metal" (robot dogs). */
  coat?: "fur" | "hide" | "metal";
  /** Bony spines along the back (hel-hounds). */
  spines?: boolean;
};
export function createQuadruped(options: QuadrupedOptions = {}) {
  const L = options.length ?? 1.2;
  const p = { cloth: 0x2a2724, accent: 0xc9a24b, metal: 0x8a8f96, ...options.palette };
  const coat = options.coat === "metal" ? surface("metal", p.metal, 2) : surface(options.coat === "hide" ? "leather" : "fabric", p.cloth, 3);
  const bone = surface("stone", 0xd8d0bc, 1);
  const root = new Group();
  root.name = "quadruped";
  const legH = 0.42 * L;
  const body = joint(root, [0, legH + 0.12 * L, 0]);
  const torso = new LatheGeometry([
    new Vector2(0.001, -0.5), new Vector2(0.11, -0.46), new Vector2(0.15, -0.25), new Vector2(0.14, 0), new Vector2(0.19, 0.22), new Vector2(0.2, 0.36), new Vector2(0.12, 0.5), new Vector2(0.001, 0.52),
  ].map(v => new Vector2(v.x * L, v.y * L)), 14);
  torso.rotateX(Math.PI / 2);
  mesh(torso, coat, body, [0, 0, 0], [0.85, 1, 1]);
  const neck = joint(body, [0, 0.08 * L, 0.42 * L]);
  const neckGeometry = new CylinderGeometry(0.08 * L, 0.11 * L, 0.26 * L, 10);
  neckGeometry.rotateX(Math.PI / 3.2);
  mesh(neckGeometry, coat, neck, [0, 0.06 * L, 0.08 * L]);
  const head = joint(neck, [0, 0.16 * L, 0.2 * L]);
  mesh(new SphereGeometry(0.1 * L, 14, 10), coat, head, [0, 0, 0], [0.9, 0.85, 1.1]);
  const snout = new ConeGeometry(0.07 * L, 0.2 * L, 10);
  snout.rotateX(Math.PI / 2);
  mesh(snout, coat, head, [0, -0.025 * L, 0.15 * L], [1, 0.75, 1]);
  const jaw = joint(head, [0, -0.05 * L, 0.05 * L]);
  mesh(new BoxGeometry(0.08 * L, 0.025 * L, 0.17 * L), coat, jaw, [0, 0, 0.08 * L]);
  for (const side of [-1, 1]) {
    mesh(new ConeGeometry(0.03 * L, 0.09 * L, 5), coat, head, [side * 0.05 * L, 0.09 * L, -0.02 * L]).rotation.z = -side * 0.25;
    if (p.eyes !== undefined) mesh(new SphereGeometry(0.014 * L, 6, 6), glow(p.eyes), head, [side * 0.045 * L, 0.025 * L, 0.08 * L]);
  }
  if (options.spines) {
    for (let i = 0; i < 6; i++) mesh(new ConeGeometry(0.02 * L, 0.12 * L, 5), bone, body, [0, 0.17 * L - Math.abs(i - 2) * 0.01 * L, 0.3 * L - i * 0.12 * L]).rotation.x = -0.5;
  }
  const tail = joint(body, [0, 0.06 * L, -0.48 * L]);
  const tailGeometry = new CylinderGeometry(0.035 * L, 0.012 * L, 0.42 * L, 8);
  tailGeometry.translate(0, -0.21 * L, 0);
  mesh(tailGeometry, coat, tail);
  tail.rotation.x = -2.2;

  const legs = ([[-1, 1], [1, 1], [-1, -1], [1, -1]] as const).map(([side, front]) => {
    const hip = joint(body, [side * 0.1 * L, -0.04 * L, front * 0.3 * L]);
    limb(0.25 * L, 0.06 * L, 0.04 * L, coat, hip);
    const knee = joint(hip, [0, -0.25 * L, 0]);
    limb(0.24 * L, 0.035 * L, 0.025 * L, coat, knee);
    mesh(new BoxGeometry(0.06 * L, 0.03 * L, 0.08 * L), coat, knee, [0, -0.25 * L, 0.02 * L]);
    return { hip, knee, side, front };
  });
  const rest = body.position.y;
  let phase = 0;
  let time = 0;
  let amp = 0;
  let deathT = 0;
  const flash = flasher(root);
  function update(dt: number, state: CharacterState = {}) {
    time += dt;
    const speed = state.speed ?? 0;
    const gallop = speed > 6 * L;
    phase += dt * Math.min(16, 3 + speed * 2.4 / L);
    amp = damp(amp, Math.min(1, speed / (4 * L)), 8, dt);
    legs.forEach((leg, index) => {
      const offset = gallop ? (leg.front > 0 ? 0 : Math.PI) + (leg.side > 0 ? 0.35 : 0) : index === 0 || index === 3 ? 0 : Math.PI;
      const sw = Math.sin(phase + offset);
      leg.hip.rotation.x = state.airborne ? (leg.front > 0 ? -1 : 1) * 0.9 : sw * 0.6 * amp;
      leg.knee.rotation.x = state.airborne ? 0.2 : (leg.front > 0 ? -1 : 1) * Math.max(0, Math.sin(phase + offset + Math.PI / 2)) * 0.9 * amp;
    });
    body.position.y = rest + Math.abs(Math.sin(phase)) * 0.03 * L * amp + (gallop ? Math.sin(phase) * 0.03 * L : 0);
    body.rotation.x = gallop ? Math.sin(phase) * 0.08 : 0;
    neck.rotation.x = -0.1 + Math.sin(phase * 2) * 0.05 * amp - (state.attack !== undefined && state.attack >= 0 ? Math.sin(state.attack * Math.PI) * 0.5 : 0);
    jaw.rotation.x = state.attack !== undefined && state.attack >= 0 ? Math.sin(state.attack * Math.PI) * 0.7 : 0.05 + Math.sin(time * 3) * 0.03;
    tail.rotation.z = Math.sin(time * 4 + phase) * 0.25;
    const hit = state.hit ?? 0;
    flash(0xffffff, hit > 0.6 ? (hit - 0.6) * 2.5 : 0);
    if (state.dead) {
      deathT = Math.min(1, deathT + dt * 2);
      root.rotation.z = ease(deathT) * Math.PI * 0.5;
    } else deathT = 0;
  }
  return { root, bones: { body, neck, head, jaw, tail, legs }, update, flash };
}
export type Quadruped = ReturnType<typeof createQuadruped>;

// --- serpent / dragon ---------------------------------------------------------------------------

export type SerpentOptions = {
  /** Total length in metres. */
  length?: number;
  /** Max body radius in metres. */
  radius?: number;
  segments?: number;
  palette?: CharacterPalette;
  /** Swept-back bony crest on the skull (no helmets involved). */
  crest?: boolean;
};
export function createSerpent(options: SerpentOptions = {}) {
  const length = options.length ?? 14;
  const radius = options.radius ?? 0.7;
  const count = options.segments ?? 28;
  const p = { cloth: 0x24301f, leather: 0x8a7a54, accent: 0x7ac943, ...options.palette };
  const scales = surface("leather", p.cloth, 3);
  const belly = surface("leather", p.leather, 2);
  const bone = surface("stone", 0xcfc6ae, 1);
  const root = new Group();
  root.name = "serpent";
  const spacing = length / count;
  const segments: Mesh[] = [];
  const segmentGeometry = new SphereGeometry(1, 14, 10);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const r = radius * (t < 0.12 ? 0.75 + t * 2 : 1 - Math.pow((t - 0.12) / 0.88, 1.6) * 0.88);
    const segment = mesh(segmentGeometry, scales, root, [0, r, -i * spacing], [r, r * 0.85, spacing * 0.95]);
    // Children of a non-uniformly scaled segment: undo the parent scale so spines keep their shape.
    if (i % 2 === 0 && i > 1 && i < count - 3) mesh(new ConeGeometry(r * 0.25, r * 0.7, 5), bone, segment, [0, 0.95, 0], [1 / r, 1 / (r * 0.85), 1 / (spacing * 0.95)]);
    mesh(segmentGeometry, belly, segment, [0, -0.3, 0], [0.8, 0.6, 0.9]);
    segments.push(segment);
  }
  const head = new Group();
  root.add(head);
  mesh(new SphereGeometry(radius * 1.1, 16, 12), scales, head, [0, 0, 0], [1, 0.7, 1.5]);
  const upper = new ConeGeometry(radius * 0.75, radius * 2.2, 10);
  upper.rotateX(Math.PI / 2);
  mesh(upper, scales, head, [0, radius * 0.05, radius * 1.6], [1, 0.55, 1]);
  const jaw = joint(head, [0, -radius * 0.3, radius * 0.4]);
  const lower = new ConeGeometry(radius * 0.6, radius * 2, 10);
  lower.rotateX(Math.PI / 2);
  mesh(lower, belly, jaw, [0, 0, radius * 1.1], [1, 0.35, 1]);
  for (let k = 0; k < 6; k++) {
    for (const side of [-1, 1]) mesh(new ConeGeometry(radius * 0.05, radius * 0.25, 4), bone, jaw, [side * radius * 0.3, radius * 0.15, radius * (0.6 + k * 0.25)]);
  }
  for (const side of [-1, 1]) {
    mesh(new SphereGeometry(radius * 0.12, 8, 8), glow(p.eyes ?? 0xb8ff4a), head, [side * radius * 0.55, radius * 0.35, radius * 0.6]);
    if (options.crest !== false) mesh(new ConeGeometry(radius * 0.14, radius * 1.4, 6), bone, head, [side * radius * 0.45, radius * 0.6, -radius * 0.5]).rotation.x = -2.2;
  }
  let time = 0;
  let rearAmount = 0;
  let deathT = 0;
  const flash = flasher(root);
  /**
   * `rear` 0..1 lifts the front third (strike/breath pose), `jaw` 0..1 opens the mouth,
   * `burrow` 0..1 sinks the body below y=0 (pair with ground particles).
   */
  function update(dt: number, state: CharacterState & { rear?: number; jaw?: number; burrow?: number } = {}) {
    time += dt * (0.8 + Math.min(2, (state.speed ?? 0) / 4));
    rearAmount = damp(rearAmount, state.rear ?? 0, 5, dt);
    const sink = (state.burrow ?? 0) * radius * 3;
    const front = Math.floor(count * 0.33);
    segments.forEach((segment, i) => {
      const t = i / (count - 1);
      const wave = Math.sin(time * 2.2 - i * 0.45) * (0.4 + t * 1.6) * radius * 1.6;
      const lift = i < front ? Math.pow(1 - i / front, 2) * rearAmount * length * 0.28 : 0;
      segment.position.x = wave;
      segment.position.y = segment.scale.x + lift - sink;
      segment.position.z = -i * spacing * (1 - (i < front ? rearAmount * 0.35 * (1 - i / front) : 0));
      segment.rotation.y = Math.cos(time * 2.2 - i * 0.45) * 0.35;
    });
    const first = segments[0];
    head.position.set(first.position.x, first.position.y + radius * 0.2, first.position.z + radius * 1.3);
    head.rotation.set(-rearAmount * 0.5, first.rotation.y, 0);
    jaw.rotation.x = (state.jaw ?? 0) * 0.9 + Math.sin(time * 1.3) * 0.03;
    const hit = state.hit ?? 0;
    flash(0xffffff, hit > 0.6 ? (hit - 0.6) * 2.5 : 0);
    if (state.dead) {
      deathT = Math.min(1, deathT + dt * 0.8);
      root.rotation.z = ease(deathT) * Math.PI * 0.45;
    } else deathT = 0;
  }
  return { root, head, jaw, segments, update, flash, length, radius };
}
export type Serpent = ReturnType<typeof createSerpent>;

/** Simple capsule collider dimensions matching a humanoid of the given height. */
export function humanoidCollider(height = 1.8) {
  return { radius: 0.32 * (height / 1.8), height, geometry: new CapsuleGeometry(0.32 * (height / 1.8), height - 0.64 * (height / 1.8), 4, 8) };
}
