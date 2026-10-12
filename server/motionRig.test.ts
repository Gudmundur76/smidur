import { describe, expect, it } from "vitest";
import { compileProject } from "./codegen/compile";
import { requiredGameSystems } from "./codegen/staged";
import { GAME_RUNTIME_ADDENDUM } from "../shared/games";
import { detectGenre } from "../shared/gameGenres";
import { createLocomotion, createSpring, createViewmodelRig, weatherCount } from "../shared/motionRig";

const run = (frames: number, fn: (dt: number) => void, dt = 1 / 60) => {
  for (let i = 0; i < frames; i += 1) fn(dt);
};

describe("Phase 68 — fjaðrir", () => {
  it("nær markmiði og helst stöðug við stórt dt", () => {
    const spring = createSpring(120, 14);
    spring.target = 1;
    run(120, dt => spring.update(dt));
    expect(spring.value).toBeCloseTo(1, 3);
    const wild = createSpring(400, 10);
    wild.kick(50);
    run(30, () => wild.update(0.5)); // clamped + sub-stepped: no explosion
    expect(Number.isFinite(wild.value)).toBe(true);
    expect(Math.abs(wild.value)).toBeLessThan(5);
  });
});

describe("Phase 68 — vopnarig í fyrstu persónu", () => {
  it("ADS blandar inn á ~0.2 s og þrengir FOV; sprettur kemur í veg fyrir mið", () => {
    const vm = createViewmodelRig({ hipFov: 72, aimFov: 52, aimTime: 0.18 });
    run(15, dt => vm.update(dt, { speed: 0, aiming: true }));
    expect(vm.pose.aim).toBeGreaterThan(0.9);
    expect(vm.pose.fov).toBeLessThan(54);
    run(30, dt => vm.update(dt, { speed: 1.6, aiming: true, sprinting: true }));
    expect(vm.pose.aim).toBeLessThan(0.05);
    expect(vm.pose.fov).toBeGreaterThan(71);
  });

  it("recoil sparkar og jafnar sig; mið minnkar kikk", () => {
    const hip = createViewmodelRig();
    hip.kick(1, () => 0.5);
    run(4, dt => hip.update(dt, { speed: 0 }));
    const hipPeak = hip.pose.pitch;
    expect(hipPeak).toBeGreaterThan(0.005);
    expect(hip.pose.cameraKick).toBeGreaterThan(0);
    run(90, dt => hip.update(dt, { speed: 0 }));
    expect(Math.abs(hip.pose.pitch)).toBeLessThan(0.002);
    const ads = createViewmodelRig();
    run(30, dt => ads.update(dt, { speed: 0, aiming: true }));
    ads.kick(1, () => 0.5);
    run(4, dt => ads.update(dt, { speed: 0, aiming: true }));
    expect(ads.pose.pitch).toBeLessThan(hipPeak);
  });

  it("göngubob er til staðar á hreyfingu, hverfur í kyrrstöðu og er dempað í miði", () => {
    const vm = createViewmodelRig();
    let range = 0;
    run(120, dt => {
      vm.update(dt, { speed: 1 });
      range = Math.max(range, Math.abs(vm.pose.y));
    });
    expect(range).toBeGreaterThan(0.005);
    run(120, dt => vm.update(dt, { speed: 0 }));
    expect(Math.abs(vm.pose.y)).toBeLessThan(0.002);
    const ads = createViewmodelRig();
    let adsRange = 0;
    run(120, dt => {
      ads.update(dt, { speed: 1, aiming: true });
      adsRange = Math.max(adsRange, Math.abs(ads.pose.x));
    });
    expect(adsRange).toBeLessThan(range);
  });

  it("lending eftir fall gefur dip sjálfkrafa", () => {
    const vm = createViewmodelRig();
    run(40, dt => vm.update(dt, { speed: 0, grounded: false }));
    vm.update(1 / 60, { speed: 0, grounded: true });
    run(3, dt => vm.update(dt, { speed: 0, grounded: true }));
    expect(vm.pose.y).toBeLessThan(-0.005);
  });
});

describe("Phase 68 — hreyfiklippur", () => {
  it("velur idle/walk/run eftir hraða með hysteresis og stillir rate", () => {
    const loco = createLocomotion({ idle: "Idle", walk: "Walk", run: "Run", jump: "Jump" }, { walkSpeed: 3, runSpeed: 6 });
    expect(loco.update(0.016, { speed: 0 })).toBe("Idle");
    expect(loco.update(0.016, { speed: 2.5 })).toBe("Walk");
    expect(loco.rate).toBeCloseTo(2.5 / 3, 2);
    expect(loco.update(0.016, { speed: 5 })).toBe("Run");
    expect(loco.update(0.016, { speed: 4.2 })).toBe("Run"); // inside the hysteresis band
    expect(loco.update(0.016, { speed: 3.5 })).toBe("Walk");
    expect(loco.update(0.016, { speed: 0.3 })).toBe("Walk");
    expect(loco.update(0.016, { speed: 0.1 })).toBe("Idle");
  });

  it("stökk eftir smá tíma í lofti (engin flökt yfir litlum ójöfnum)", () => {
    const loco = createLocomotion({ idle: "Idle", walk: "Walk", jump: "Jump" });
    expect(loco.update(0.05, { speed: 0, grounded: false, verticalVelocity: 3 })).toBe("Idle");
    expect(loco.update(0.1, { speed: 0, grounded: false, verticalVelocity: 3 })).toBe("Jump");
    expect(loco.update(0.016, { speed: 0, grounded: true })).toBe("Idle");
  });
});

describe("Phase 68 — veður og leiðbeiningar", () => {
  it("agnafjárhagur fylgir gæðastigi", () => {
    expect(weatherCount("rain", "low")).toBeLessThan(weatherCount("rain", "medium"));
    expect(weatherCount("rain", "medium")).toBeLessThan(weatherCount("rain", "high"));
    expect(weatherCount("drizzle", "low", 0)).toBe(50);
  });

  it("leikur með vopnarig, veðri og pollum þýðist", async () => {
    const app = `import { Scene, PerspectiveCamera, Group } from "three";
import { createRenderKit, createViewmodelRig, applyViewmodel, createLocomotion, createWeather, createPuddles, createRedDotSight, createIronSights, aimOffsetFor } from "@amplify/game/render";
import { useEffect, useRef } from "react";
export default function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(70, 1, 0.1, 600);
    const kit = createRenderKit({ canvas: ref.current!, scene, camera, preset: "night" });
    const weapon = new Group(); camera.add(weapon); scene.add(camera);
    const vm = createViewmodelRig();
    vm.update(0.016, { speed: 1 });
    const sight = createRedDotSight(); weapon.add(sight.group); void createIronSights();
    applyViewmodel(weapon, vm.pose, { hip: { x: 0.2, y: -0.2, z: -0.4 }, aim: aimOffsetFor(sight, { x: 0, y: 0.03, z: 0 }) }, camera);
    const weather = createWeather(kit, { kind: "drizzle" });
    scene.add(createPuddles([{ x: 1, z: 1 }]));
    void createLocomotion({ idle: "Idle" });
    weather.update(0.016);
    kit.render();
    return () => { weather.dispose(); kit.dispose(); };
  }, []);
  return <canvas ref={ref} />;
}
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    expect(result.ok).toBe(true);
  });

  it("FPS/veður-lýsingar krefjast nýju kerfanna; viðauki og genre lýsa þeim", () => {
    const req = requiredGameSystems("Browser-based 3D FPS in a container terminal with drizzle and puddles");
    expect(req).toEqual(expect.arrayContaining(["createViewmodelRig", "createWeather", "createPuddles", "createRenderKit"]));
    expect(requiredGameSystems("3D kappakstur í sól")).not.toContain("createViewmodelRig");
    for (const token of ["createViewmodelRig", "applyViewmodel", "vm.kick", "createRedDotSight", "createIronSights", "aimOffsetFor", "createLocomotion", "createWeather", "createPuddles"]) {
      expect(GAME_RUNTIME_ADDENDUM).toContain(token);
    }
    const fps = detectGenre("first-person shooter");
    expect(fps?.guidance).toContain("createViewmodelRig");
    expect(fps?.guidance).not.toContain("ekki reyna raunsæ arms");
    expect(fps?.guidance).toContain("aimOffsetFor");
  });
});
