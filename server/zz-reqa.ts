import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { compileProject } from "./codegen/compile";
import { runGameQa } from "./gameQa";
(async () => {
  const dir = process.argv[2], tag = process.argv[3] ?? "x", review = process.argv[4] === "review";
  const files = readdirSync(dir).filter(f => f.startsWith("src__")).map(f => ({ path: f.replace(/__/g, "/"), content: readFileSync(`${dir}/${f}`, "utf8") }));
  const c = await compileProject(files as never);
  if (!c.ok) { console.log("COMPILE FAIL", JSON.stringify(c).slice(0, 800)); return; }
  const qa = await runGameQa({ bundle: c.bundle, css: c.css, brief: "bench re-QA", ownerOpenId: "bench", review });
  console.log("RESULT", JSON.stringify({ fps: qa.summary.fps ?? (qa.report as any).fps, score: qa.summary.score, hard: qa.summary.hard, issues: qa.summary.issues }).slice(0, 900));
  for (const s of qa.report.shots) writeFileSync(`/tmp/reqa-${tag}-${s.label}.jpg`, s.jpeg);
})();
