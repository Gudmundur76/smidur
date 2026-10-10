/**
 * Phase 42 — "Leikur/3D" (game mode) for generated apps.
 *
 * Detection is keyword-based (the design plan stamps `designSystem.game` on the spec so the
 * choice persists through edits), and the prompt layer swaps the website requirements for a
 * playable-game contract: state machine, game loop, keyboard + touch controls, WebAudio sfx.
 */

/**
 * True when the idea asks for a playable game or 3D experience. Word boundaries keep words like
 * „leikskóli“, „leikstjóri“, „leikfimi“ and „leikrit“ from matching — only the standalone noun
 * forms of „leikur“ (and explicit game vocabulary) trigger game mode.
 */
const GAME_PATTERN = /\b(tölvuleik\w*|spilun|games?|gaming|3d|3-d|þrívídd\w*|arkad[ií]\w*|platform\w*|snake|pong|flappy|tetris|endless|leikur|leik|leiki|leikins|leiknum|leikinn)\b/iu;

export function wantsGame(text: string | null | undefined) {
  return GAME_PATTERN.test(text ?? "");
}

/**
 * Runtime-contract addendum appended to the codegen system prompt in game mode: the extra
 * packages and the exact @amplify/game API the model may use.
 */
export const GAME_RUNTIME_ADDENDUM = `
LEIKJA-VIÐBÓT VIÐ KEYRSLUUMHVERFIÐ (á við ÞETTA verkefni):
- Aukaleyfðir pakkar: "three" (3D-senan; notaðu NEFNDAN innflutning til að halda bundle litlu: \`import { Scene, PerspectiveCamera, WebGLRenderer, Mesh, BoxGeometry, MeshStandardMaterial, AmbientLight, DirectionalLight, Group, Color, Vector3, MathUtils } from "three"\`) og "@amplify/game" (leikjalykkja, inntak og hljóð).
- 2D leikir mega líka nota <canvas> með CanvasRenderingContext2D beint án three.
- "@amplify/game" veitir:
    import { useGameLoop, useKeys, usePointer, sfx, useBestScore } from "@amplify/game";
    useGameLoop((dt, t) => { /* dt = sekúndur síðan síðasti rammi (klemd ≤ 0.05) */ }, running);
    const keys = useKeys();       // keys.current er live Set af niðurhelddum tökkum ("ArrowLeft", "Space", "KeyW"…) — lesið inni í lykkjunni, kallar EKKI á re-render
    const pointer = usePointer(); // pointer.current = { x, y, down } í viewport-pixlum (mús + snertidrög)
    sfx.unlock();                 // kallaðu úr Byrja-hnappnum (vafri leyfir hljóð fyrst eftir inntak)
    sfx.play("jump" | "coin" | "hit" | "score" | "lose" | "click");  // smíðuð WebAudio-ahljóð, engar hljóðskrár
    const [best, saveBest] = useBestScore();  // besta útkoma lotunnar (ramminn geymir ekki neitt varanlega)
- Það má EKKI hlaða 3D-módelum, textúrum eða hljóðskrám af netinu — byggðu úr three.js primitives (Box, Sphere, Cylinder, Cone, Torus, Plane), litum, ljósum og skyggnum.
`;

/** Quality rules for playable games, added to the create/edit user prompt in game mode. */
export const GAME_RULES = `
LEIKJAREGLUR (þetta er spilandi leikur, EKKI vefsíða með síðum):
- Byggðu EINN fullspilæanlegan leik — ekki margar síður. Valmynd, leiðbeiningar og stiga töflur eru hlutir inni í leiknum, ekki aðrar slóðir.
- Stöðuvél með useState: "menu" | "playing" | "over". Menu-skjár: titill leiksins, einar línur leiðbeiningar og „Byrja“-hnappur (sem kallar sfx.unlock()). Game-over-skjár: stig, besta útkoma og „Spila aftur“-hnappur sem endurstillir allt.
- Öll leikjastaða (staðsetningar, hraði, stig, árekstrar) býr í useRef og er uppfærð í useGameLoop — ALDREI setState fyrir hvern ramma. React state er bara fyrir menu/HUD (stig, líf, best).
- Stýring: lyklaborð (örvar/Space eða WASD) OG snerti/mús. Sýndu on-screen stýringu (t.d. „Ýttu til að hoppa“ svæði eða vinstri/hægri takkar) á farsímum. Leikurinn verður að vera spilæanlegur án lyklaborðs.
- Afköst: stilltu renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); endurnýttu geometriur/efni (engin new í lykkjunni); hafðu fáar senur/teninga í gangi; hreinsaðu upp (dispose) þegar component unmount-ar.
- three.js: búðu til Scene/Camera/Renderer einu sinni í useEffect með canvas-ref; hlustðu á resize; notaðu litaspil og ljós úr HÖNNUNARSKILLI fyrir heildarútlit. 2D leikir mega nota eitt <canvas> með 2D-context í staðinn.
- Hljóð: sfx.play() við atburði (stökk, stig, árekstur, tap) — en aldrei fyrr en notandinn hefur ýtt.
- Allur UI-texti á marktungumálinu sem tilgreint er í MARKTUNGUMÁL OG MARKAÐUR.
`;

/** Create-prompt directive replacing the multi-page website requirement in game mode. */
export const GAME_CREATE_DIRECTIVE =
  "Byggðu leikinn sem EINA spilæanlega heild: menu → playing → game over → spila aftur. Leikurinn á að vera skemmtilegur strax: skýr markmið, hækkandi erfiðleikar, stig og hljóðviðbrögð. Gættu þess að hann sé alveg klár — engin TODO, engin staðgögn í stað leikjaferils.";

/** Size guidance for games (the hard limits in files.ts still apply: 30 files, 250 KB total). */
export const GAME_SIZE_GUIDANCE =
  "STÆRÐARMÖRK: allt úttakið undir 120 KB, um 2.500 línur og í mesta lagi 20 skrár. Haltu leiknum í 3–8 componentum/skrám (t.d. App.tsx, game/Game.tsx, game/scene.ts, game/ui.tsx). Of langt úttak er skorið af og smíðin mistekst.";
