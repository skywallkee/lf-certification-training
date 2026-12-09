// Budget for the browser JavaScript of the web app's production build (run after `pnpm --filter @lfct/web build`).
// Catches a dependency or import that suddenly ships a lot more code to every learner. Sizes are gzipped, as sent.
// Raise a budget on purpose, in the same PR as the change that needs it.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import process from "node:process";
import console from "node:console";

const BUDGET = {
  /** All JavaScript under .next/static (about 510 KB on 2026-12-09). */
  totalKb: 650,
  /** The largest single chunk (about 80 KB on 2026-12-09). */
  largestChunkKb: 130,
};

const dir = path.resolve(import.meta.dirname, "../platform/apps/web/.next/static");
if (!fs.existsSync(dir)) {
  console.error(`No build at ${dir}. Run: pnpm --filter @lfct/web build`);
  process.exit(2);
}
const files = [];
(function walk(d) {
  for (const name of fs.readdirSync(d)) {
    const p = path.join(d, name);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".js")) files.push({ file: path.relative(dir, p), kb: zlib.gzipSync(fs.readFileSync(p)).length / 1024 });
  }
})(dir);
files.sort((a, b) => b.kb - a.kb);
const total = files.reduce((n, f) => n + f.kb, 0);
console.log(`Browser JavaScript: ${total.toFixed(0)} KB gzipped in ${files.length} files (budget ${BUDGET.totalKb} KB)`);
for (const f of files.slice(0, 5)) console.log(`  ${f.kb.toFixed(1).padStart(6)} KB  ${f.file}`);
const problems = [];
if (total > BUDGET.totalKb) problems.push(`total ${total.toFixed(0)} KB is over the ${BUDGET.totalKb} KB budget`);
if (files[0] && files[0].kb > BUDGET.largestChunkKb) problems.push(`${files[0].file} is ${files[0].kb.toFixed(0)} KB, over the ${BUDGET.largestChunkKb} KB budget for one chunk`);
for (const p of problems) console.error(`::error::${p}`);
process.exit(problems.length ? 1 : 0);
