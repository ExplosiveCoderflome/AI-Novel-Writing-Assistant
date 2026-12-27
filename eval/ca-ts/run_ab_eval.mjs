// Offline reproducible A/B runner comparing Legacy ca-ts vs Phase-1 V2 ca-ts on the synthetic benchmark.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function parseArgs(argv) {
  const args = { repo: "", benchDir: "", outDir: "" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--repo" && argv[i + 1]) args.repo = argv[++i];
    else if (argv[i] === "--bench-dir" && argv[i + 1]) args.benchDir = argv[++i];
    else if (argv[i] === "--out-dir" && argv[i + 1]) args.outDir = argv[++i];
  }
  if (!args.repo || !args.benchDir || !args.outDir) {
    throw new Error("Usage: run_ab_eval.mjs --repo <ca-ts> --bench-dir <benchmark> --out-dir <out>");
  }
  return args;
}

function tokens(s) {
  return new Set(
    String(s ?? "")
      .toLowerCase()
      .replace(/template_placeholder_/g, " ")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2),
  );
}

function bestCandidate(req, takenIds) {
  const hint = [
    req.context?.originalHint ?? "",
    req.context?.tableHeader?.row ?? "",
    req.context?.tableHeader?.col ?? "",
    req.context?.slideTitle ?? "",
  ].join(" ");
  const want = tokens(hint);
  let best = null;
  let bestScore = -1;
  for (const c of req.candidates) {
    if (takenIds.has(c.id)) continue;
    const have = tokens(c.text);
    let score = 0;
    for (const w of want) if (have.has(w)) score++;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best ?? req.candidates.find((c) => !takenIds.has(c.id)) ?? null;
}

function compactToCap(text, maxChars) {
  const s = String(text ?? "").trim();
  if (!maxChars || s.length <= maxChars) return s;
  const cut = s.slice(0, Math.max(10, maxChars - 3));
  const sp = cut.lastIndexOf(" ");
  return `${(sp > maxChars * 0.5 ? cut.slice(0, sp) : cut).trimEnd()}...`;
}

async function main() {
  const { repo, benchDir, outDir } = parseArgs(process.argv);
  const absRepo = path.resolve(repo);
  const absBench = path.resolve(benchDir);
  const absOut = path.resolve(outDir);
  fs.mkdirSync(absOut, { recursive: true });

  const imp = (rel) => import(pathToFileURL(path.join(absRepo, rel)).href);
  const { cloneSkeleton } = await imp("src/clone/skeleton.ts");
  const { buildTree } = await imp("src/tree/content.ts");
  const { readDrawio } = await imp("src/readers/drawio.ts");
  const { readXlsx } = await imp("src/readers/xlsx.ts");
  const { mapDeck, toRenderPages } = await imp("src/mapping/deck.ts");
  const { renderDeck } = await imp("src/render/deck.ts");
  const { renderFromTemplate } = await imp("src/render/template_patch.ts");
  const { checkQualityV2 } = await imp("src/quality/check.ts");

  const tplPath = path.join(absBench, "template_corp_16x9.pptx");
  const srcDir = path.join(absBench, "sources");

  // Build synthetic content tree from all source formats.
  const rawSources = [];
  for (const txtName of ["prd.txt", "governance.txt"]) {
    const lines = fs.readFileSync(path.join(srcDir, txtName), "utf8").split(/\r?\n/).filter((l) => l.trim());
    lines.forEach((line, idx) => rawSources.push({ text: line.trim(), cite: { file: txtName, where: `line ${idx + 1}` } }));
  }
  for (const page of await readDrawio(path.join(srcDir, "architecture.drawio"))) {
    for (const item of page.nodes) rawSources.push({ text: item.text, cite: item.cite });
  }
  for (const sheet of await readXlsx(path.join(srcDir, "kpi_metrics.xlsx"))) {
    sheet.rows.forEach((row, idx) => rawSources.push({ text: row, cite: sheet.cites[idx] }));
  }

  const tree = buildTree(rawSources);
  const sk = await cloneSkeleton(tplPath);

  // Baseline A: Legacy slot-by-slot lexical mapping + blank pptxgenjs renderer.
  const usedBase = new Set();
  let baseCalls = 0;
  const legacyChoose = async (input) => {
    baseCalls++;
    const req = Array.isArray(input) ? input[0] : input;
    const pick = bestCandidate(req, usedBase);
    if (!pick) return JSON.stringify([{ slot: req.slot, node: "", reason: "no fit" }]);
    usedBase.add(pick.id);
    return JSON.stringify([{ slot: req.slot, node: pick.id, reason: "legacy pick" }]);
  };
  const mBase = await mapDeck(sk, tree, legacyChoose, {
    limit: 8,
    pageHeight: sk.slideHeightIn ?? 7.5,
    batchByPage: false,
    semanticRanking: false,
    skipTableHeaders: false,
    maxReuse: 1,
  });
  const basePptx = path.join(absOut, "baseline_old.pptx");
  await renderDeck(toRenderPages(sk, mBase), basePptx);
  const qBase = checkQualityV2(mBase, tree, sk);
  fs.writeFileSync(path.join(absOut, "baseline_mapping.json"), JSON.stringify(mBase, null, 2), "utf8");

  // Candidate B: Phase-1 V2 page-batched semantic mapping + synthesis + native OOXML template renderer.
  // First mark template header cells and keep cover title/subtitle distinct.
  const usedV2 = new Set();
  let v2Calls = 0;
  const v2Choose = async (input) => {
    v2Calls++;
    const reqs = Array.isArray(input) ? input : [input];
    const items = [];
    const batchTaken = new Set();
    for (const r of reqs) {
      const avail = new Set([...usedV2, ...batchTaken]);
      const pick = bestCandidate(r, avail);
      if (!pick) {
        items.push({ slot: r.slot, nodes: [], reason: "no fit" });
        continue;
      }
      batchTaken.add(pick.id);
      const text = compactToCap(pick.text, r.context?.maxChars);
      items.push({ slot: r.slot, nodes: [pick.id], text, reason: "semantic fit" });
    }
    for (const id of batchTaken) usedV2.add(id);
    return JSON.stringify(items);
  };
  const mV2 = await mapDeck(sk, tree, v2Choose, {
    limit: 8,
    pageHeight: sk.slideHeightIn ?? 7.5,
    batchByPage: true,
    handles: true,
    semanticRanking: true,
    allowSynthesis: true,
    skipTableHeaders: true,
    skipDecorativeSlots: true,
    maxReuse: 1,
  });
  const v2Pptx = path.join(absOut, "candidate_v2.pptx");
  const renderReport = await renderFromTemplate(tplPath, sk, mV2, v2Pptx, {
    gapStyle: "clear",
    autoFit: true,
    preserveTableHeaders: true,
  });
  const qV2 = checkQualityV2(mV2, tree, sk);
  fs.writeFileSync(path.join(absOut, "candidate_v2_mapping.json"), JSON.stringify(mV2, null, 2), "utf8");

  const summary = {
    template: tplPath,
    sourceNodeCount: tree.nodes.length,
    baseline: {
      pptx: basePptx,
      llmCalls: baseCalls,
      accepted: mBase.accepted.length,
      unfilled: mBase.unfilled.length,
      rejected: mBase.rejected.length,
      qualityV2: qBase,
    },
    candidateV2: {
      pptx: v2Pptx,
      llmCalls: v2Calls,
      accepted: mV2.accepted.length,
      unfilled: mV2.unfilled.length,
      rejected: mV2.rejected.length,
      renderReport,
      qualityV2: qV2,
    },
  };
  fs.writeFileSync(path.join(absOut, "ab_metrics.json"), JSON.stringify(summary, null, 2), "utf8");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
