// Generates a 100% synthetic, non-confidential 5-slide corporate consulting benchmark.
// Uses JSZip from the caller-specified node_modules or local mirror workspace.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

function parseArgs(argv) {
  const args = { outDir: "", jszipFrom: "" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--out-dir" && argv[i + 1]) args.outDir = argv[++i];
    else if (argv[i] === "--jszip-from" && argv[i + 1]) args.jszipFrom = argv[++i];
  }
  if (!args.outDir) throw new Error("Missing required --out-dir <path>");
  return args;
}

async function loadJSZip(jszipFrom) {
  if (jszipFrom) {
    const req = createRequire(path.resolve(jszipFrom, "package.json"));
    return req("jszip");
  }
  try {
    const mod = await import("jszip");
    return mod.default ?? mod;
  } catch {
    const fallback = path.resolve(process.cwd(), ".ga-data/workspaces/ca-ts/package.json");
    const req = createRequire(fallback);
    return req("jszip");
  }
}

const EMU = 914400;
const emu = (inches) => Math.round(inches * EMU);
const W = emu(13.333);
const H = emu(7.5);

function escXml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function spXml({ id, name, x, y, w, h, text = "", fontSizePt = 14, bold = false, colorScheme = "dk1", fillScheme = null, fillHex = null, borderScheme = null, align = "l", phType = null, geometry = "rect" }) {
  const fill = fillScheme
    ? `<a:solidFill><a:schemeClr val="${fillScheme}"/></a:solidFill>`
    : fillHex
      ? `<a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill>`
      : `<a:noFill/>`;
  const ln = borderScheme
    ? `<a:ln w="12700"><a:solidFill><a:schemeClr val="${borderScheme}"/></a:solidFill></a:ln>`
    : `<a:ln><a:noFill/></a:ln>`;
  const ph = phType ? `<p:ph type="${phType}"/>` : "";
  const sz = Math.round(fontSizePt * 100);
  const bAttr = bold ? ' b="1"' : "";
  const txBody = `<p:txBody>
    <a:bodyPr wrap="square" lIns="91440" tIns="68580" rIns="91440" bIns="68580" anchor="t">
      <a:normAutofit/>
    </a:bodyPr>
    <a:lstStyle/>
    <a:p>
      <a:pPr algn="${align}"/>
      <a:r>
        <a:rPr lang="en-US" sz="${sz}"${bAttr}>
          <a:solidFill><a:schemeClr val="${colorScheme}"/></a:solidFill>
          <a:latin typeface="Calibri"/>
        </a:rPr>
        <a:t>${escXml(text)}</a:t>
      </a:r>
    </a:p>
  </p:txBody>`;
  return `<p:sp>
    <p:nvSpPr>
      <p:cNvPr id="${id}" name="${escXml(name)}"/>
      <p:cNvSpPr/>
      <p:nvPr>${ph}</p:nvPr>
    </p:nvSpPr>
    <p:spPr>
      <a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>
      <a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom>
      ${fill}
      ${ln}
    </p:spPr>
    ${txBody}
  </p:sp>`;
}

function lineXml({ id, name, x, y, w, h, colorScheme = "accent2" }) {
  return `<p:cxnSp>
    <p:nvCxnSpPr>
      <p:cNvPr id="${id}" name="${escXml(name)}"/>
      <p:cNvCxnSpPr/>
      <p:nvPr/>
    </p:nvCxnSpPr>
    <p:spPr>
      <a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm>
      <a:prstGeom prst="line"><a:avLst/></a:prstGeom>
      <a:ln w="19050"><a:solidFill><a:schemeClr val="${colorScheme}"/></a:solidFill><a:tailEnd type="triangle"/></a:ln>
    </p:spPr>
  </p:cxnSp>`;
}

function footerXml(pageNum, startId = 90) {
  return [
    spXml({ id: startId, name: "Footer Placeholder", x: 0.6, y: 7.05, w: 6.0, h: 0.3, text: "Northstar Cloud Platform Modernization (Synthetic)", fontSizePt: 9, colorScheme: "dk2", phType: "ftr" }),
    spXml({ id: startId + 1, name: "Date Placeholder", x: 7.2, y: 7.05, w: 3.5, h: 0.3, text: "2026-12-27", fontSizePt: 9, colorScheme: "dk2", align: "r", phType: "dt" }),
    spXml({ id: startId + 2, name: "Slide Number Placeholder", x: 11.4, y: 7.05, w: 1.3, h: 0.3, text: String(pageNum), fontSizePt: 9, colorScheme: "dk2", align: "r", phType: "sldNum" }),
  ].join("\n");
}

function tableXml({ id, name, x, y, colWidths, rowHeights, rows }) {
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  const totalH = rowHeights.reduce((a, b) => a + b, 0);
  const gridCols = colWidths.map((cw) => `<a:gridCol w="${emu(cw)}"/>`).join("");
  const trs = rows
    .map((cells, ri) => {
      const isHeader = ri === 0;
      const fill = isHeader
        ? `<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>`
        : ri % 2 === 1
          ? `<a:solidFill><a:srgbClr val="F4F7FB"/></a:solidFill>`
          : `<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>`;
      const textClr = isHeader ? "lt1" : "dk1";
      const sz = isHeader ? 1200 : 1100;
      const bold = isHeader ? ' b="1"' : "";
      const tcs = cells
        .map(
          (val) => `<a:tc>
          <a:txBody>
            <a:bodyPr wrap="square"/>
            <a:lstStyle/>
            <a:p><a:pPr algn="l"/><a:r><a:rPr lang="en-US" sz="${sz}"${bold}><a:solidFill><a:schemeClr val="${textClr}"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escXml(val)}</a:t></a:r></a:p>
          </a:txBody>
          <a:tcPr marL="91440" marR="91440" marT="54864" marB="54864" anchor="ctr">
            <a:lnL w="6350"><a:solidFill><a:srgbClr val="D0D7E2"/></a:solidFill></a:lnL>
            <a:lnR w="6350"><a:solidFill><a:srgbClr val="D0D7E2"/></a:solidFill></a:lnR>
            <a:lnT w="6350"><a:solidFill><a:srgbClr val="D0D7E2"/></a:solidFill></a:lnT>
            <a:lnB w="6350"><a:solidFill><a:srgbClr val="D0D7E2"/></a:solidFill></a:lnB>
            ${fill}
          </a:tcPr>
        </a:tc>`,
        )
        .join("");
      return `<a:tr h="${emu(rowHeights[ri])}">${tcs}</a:tr>`;
    })
    .join("");
  return `<p:graphicFrame>
    <p:nvGraphicFramePr>
      <p:cNvPr id="${id}" name="${escXml(name)}"/>
      <p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>
      <p:nvPr/>
    </p:nvGraphicFramePr>
    <p:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(totalW)}" cy="${emu(totalH)}"/></p:xfrm>
    <a:graphic>
      <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
        <a:tbl>
          <a:tblPr firstRow="1" bandRow="1"/>
          <a:tblGrid>${gridCols}</a:tblGrid>
          ${trs}
        </a:tbl>
      </a:graphicData>
    </a:graphic>
  </p:graphicFrame>`;
}

function wrapSlide(inner) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${inner}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

function slideRels() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;
}

function buildThemeXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="NorthstarCorp">
  <a:themeElements>
    <a:clrScheme name="Northstar">
      <a:dk1><a:srgbClr val="161616"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="393939"/></a:dk2>
      <a:lt2><a:srgbClr val="F4F4F4"/></a:lt2>
      <a:accent1><a:srgbClr val="0F62FE"/></a:accent1>
      <a:accent2><a:srgbClr val="0043CE"/></a:accent2>
      <a:accent3><a:srgbClr val="198038"/></a:accent3>
      <a:accent4><a:srgbClr val="8A3FFC"/></a:accent4>
      <a:accent5><a:srgbClr val="009D9A"/></a:accent5>
      <a:accent6><a:srgbClr val="FA4D56"/></a:accent6>
      <a:hlink><a:srgbClr val="0F62FE"/></a:hlink>
      <a:folHlink><a:srgbClr val="6929C4"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="NorthstarFonts">
      <a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="NorthstarFmt">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`;
}

function buildSlideMasterXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;
}

function buildSlideLayoutXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Northstar Blank">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;
}

function buildSlide1() {
  return wrapSlide([
    spXml({ id: 2, name: "Cover Banner", x: 0, y: 0, w: 13.333, h: 7.5, text: "", fillScheme: "dk1" }),
    spXml({ id: 3, name: "Cover Accent Stripe", x: 0, y: 0, w: 0.25, h: 7.5, text: "", fillScheme: "accent1" }),
    spXml({ id: 4, name: "Cover Title", x: 0.9, y: 2.0, w: 10.8, h: 1.5, text: "TEMPLATE_PLACEHOLDER_COVER_TITLE", fontSizePt: 36, bold: true, colorScheme: "lt1" }),
    spXml({ id: 5, name: "Cover Subtitle", x: 0.9, y: 3.7, w: 9.8, h: 1.0, text: "TEMPLATE_PLACEHOLDER_COVER_SUBTITLE", fontSizePt: 18, colorScheme: "lt2" }),
    spXml({ id: 6, name: "Date Placeholder", x: 0.9, y: 6.4, w: 4.5, h: 0.4, text: "December 2026 | Executive Briefing", fontSizePt: 12, colorScheme: "lt2", phType: "dt" }),
  ].join("\n"));
}

function buildSlide2() {
  return wrapSlide([
    spXml({ id: 2, name: "Top Accent Line", x: 0.6, y: 0.35, w: 12.1, h: 0.05, text: "", fillScheme: "accent1" }),
    spXml({ id: 3, name: "Slide Title", x: 0.6, y: 0.5, w: 12.1, h: 0.7, text: "Executive Summary: TEMPLATE_PLACEHOLDER_SUMMARY_TITLE", fontSizePt: 24, bold: true, colorScheme: "dk1" }),
    spXml({ id: 4, name: "KPI Card 1", x: 0.6, y: 1.5, w: 3.8, h: 1.4, text: "TEMPLATE_PLACEHOLDER_KPI_1", fontSizePt: 16, bold: true, colorScheme: "lt1", fillScheme: "accent1", align: "ctr" }),
    spXml({ id: 5, name: "KPI Card 2", x: 4.75, y: 1.5, w: 3.8, h: 1.4, text: "TEMPLATE_PLACEHOLDER_KPI_2", fontSizePt: 16, bold: true, colorScheme: "lt1", fillScheme: "accent2", align: "ctr" }),
    spXml({ id: 6, name: "KPI Card 3", x: 8.9, y: 1.5, w: 3.8, h: 1.4, text: "TEMPLATE_PLACEHOLDER_KPI_3", fontSizePt: 16, bold: true, colorScheme: "lt1", fillScheme: "accent3", align: "ctr" }),
    spXml({ id: 7, name: "Synthesis Left", x: 0.6, y: 3.25, w: 5.85, h: 2.35, text: "TEMPLATE_PLACEHOLDER_SYNTHESIS_BUSINESS", fontSizePt: 13, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent1" }),
    spXml({ id: 8, name: "Synthesis Right", x: 6.85, y: 3.25, w: 5.85, h: 2.35, text: "TEMPLATE_PLACEHOLDER_SYNTHESIS_TECH", fontSizePt: 13, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent2" }),
    spXml({ id: 9, name: "Key Takeaway", x: 0.6, y: 5.9, w: 12.1, h: 0.85, text: "TEMPLATE_PLACEHOLDER_TAKEAWAY", fontSizePt: 13, bold: true, colorScheme: "dk1", fillHex: "E8F1FF", borderScheme: "accent1" }),
    footerXml(2),
  ].join("\n"));
}

function buildSlide3() {
  return wrapSlide([
    spXml({ id: 2, name: "Top Accent Line", x: 0.6, y: 0.35, w: 12.1, h: 0.05, text: "", fillScheme: "accent1" }),
    spXml({ id: 3, name: "Slide Title", x: 0.6, y: 0.5, w: 12.1, h: 0.7, text: "Target Architecture Matrix: TEMPLATE_PLACEHOLDER_ARCH_TITLE", fontSizePt: 24, bold: true, colorScheme: "dk1" }),
    tableXml({
      id: 4,
      name: "Architecture Matrix Table",
      x: 0.6,
      y: 1.5,
      colWidths: [2.0, 2.3, 2.3, 1.9],
      rowHeights: [0.6, 0.9, 0.9, 0.9, 0.9],
      rows: [
        ["Domain", "Current State", "Target State", "Key KPI"],
        ["Ingestion", "TEMPLATE_PLACEHOLDER_T_R1C1", "TEMPLATE_PLACEHOLDER_T_R1C2", "TEMPLATE_PLACEHOLDER_T_R1C3"],
        ["Compute", "TEMPLATE_PLACEHOLDER_T_R2C1", "TEMPLATE_PLACEHOLDER_T_R2C2", "TEMPLATE_PLACEHOLDER_T_R2C3"],
        ["Storage", "TEMPLATE_PLACEHOLDER_T_R3C1", "TEMPLATE_PLACEHOLDER_T_R3C2", "TEMPLATE_PLACEHOLDER_T_R3C3"],
        ["Observability", "TEMPLATE_PLACEHOLDER_T_R4C1", "TEMPLATE_PLACEHOLDER_T_R4C2", "TEMPLATE_PLACEHOLDER_T_R4C3"],
      ],
    }),
    spXml({ id: 5, name: "Architecture Insight", x: 9.4, y: 1.5, w: 3.3, h: 4.2, text: "TEMPLATE_PLACEHOLDER_ARCH_INSIGHT", fontSizePt: 13, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent2" }),
    spXml({ id: 6, name: "Architecture Caption", x: 0.6, y: 6.0, w: 12.1, h: 0.7, text: "TEMPLATE_PLACEHOLDER_ARCH_CAPTION", fontSizePt: 12, colorScheme: "dk2" }),
    footerXml(3),
  ].join("\n"));
}

function buildSlide4() {
  return wrapSlide([
    spXml({ id: 2, name: "Top Accent Line", x: 0.6, y: 0.35, w: 12.1, h: 0.05, text: "", fillScheme: "accent1" }),
    spXml({ id: 3, name: "Slide Title", x: 0.6, y: 0.5, w: 12.1, h: 0.7, text: "Implementation Roadmap: TEMPLATE_PLACEHOLDER_ROADMAP_TITLE", fontSizePt: 24, bold: true, colorScheme: "dk1" }),
    spXml({ id: 4, name: "Phase 1 Bar", x: 0.6, y: 1.6, w: 3.8, h: 0.8, text: "TEMPLATE_PLACEHOLDER_PHASE_1", fontSizePt: 14, bold: true, colorScheme: "lt1", fillScheme: "accent1", align: "ctr" }),
    spXml({ id: 5, name: "Phase 2 Bar", x: 4.75, y: 1.6, w: 3.8, h: 0.8, text: "TEMPLATE_PLACEHOLDER_PHASE_2", fontSizePt: 14, bold: true, colorScheme: "lt1", fillScheme: "accent2", align: "ctr" }),
    spXml({ id: 6, name: "Phase 3 Bar", x: 8.9, y: 1.6, w: 3.8, h: 0.8, text: "TEMPLATE_PLACEHOLDER_PHASE_3", fontSizePt: 14, bold: true, colorScheme: "lt1", fillScheme: "accent3", align: "ctr" }),
    spXml({ id: 7, name: "Milestone 1", x: 0.6, y: 2.65, w: 3.8, h: 2.3, text: "TEMPLATE_PLACEHOLDER_MILE_1", fontSizePt: 12, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent1" }),
    spXml({ id: 8, name: "Milestone 2", x: 4.75, y: 2.65, w: 3.8, h: 2.3, text: "TEMPLATE_PLACEHOLDER_MILE_2", fontSizePt: 12, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent2" }),
    spXml({ id: 9, name: "Milestone 3", x: 8.9, y: 2.65, w: 3.8, h: 2.3, text: "TEMPLATE_PLACEHOLDER_MILE_3", fontSizePt: 12, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent3" }),
    spXml({ id: 10, name: "Risk Mitigation Box", x: 0.6, y: 5.25, w: 12.1, h: 1.3, text: "TEMPLATE_PLACEHOLDER_RISK_MITIGATION", fontSizePt: 12, colorScheme: "dk1", fillHex: "FFF4E5", borderScheme: "accent6" }),
    footerXml(4),
  ].join("\n"));
}

function buildSlide5() {
  const grp = `<p:grpSp>
    <p:nvGrpSpPr>
      <p:cNvPr id="20" name="Governance Layers"/>
      <p:cNvGrpSpPr/>
      <p:nvPr/>
    </p:nvGrpSpPr>
    <p:grpSpPr>
      <a:xfrm><a:off x="${emu(0.6)}" y="${emu(1.55)}"/><a:ext cx="${emu(7.2)}" cy="${emu(4.6)}"/><a:chOff x="${emu(0.6)}" y="${emu(1.55)}"/><a:chExt cx="${emu(7.2)}" cy="${emu(4.6)}"/></a:xfrm>
    </p:grpSpPr>
    ${spXml({ id: 21, name: "Layer Ingestion", x: 0.6, y: 1.55, w: 7.2, h: 1.1, text: "TEMPLATE_PLACEHOLDER_LAYER_INGEST", fontSizePt: 13, bold: true, colorScheme: "lt1", fillScheme: "accent1" })}
    ${spXml({ id: 22, name: "Layer Policy", x: 0.6, y: 3.25, w: 7.2, h: 1.1, text: "TEMPLATE_PLACEHOLDER_LAYER_POLICY", fontSizePt: 13, bold: true, colorScheme: "lt1", fillScheme: "accent2" })}
    ${spXml({ id: 23, name: "Layer Telemetry", x: 0.6, y: 4.95, w: 7.2, h: 1.1, text: "TEMPLATE_PLACEHOLDER_LAYER_TELEMETRY", fontSizePt: 13, bold: true, colorScheme: "lt1", fillScheme: "accent3" })}
  </p:grpSp>`;
  return wrapSlide([
    spXml({ id: 2, name: "Top Accent Line", x: 0.6, y: 0.35, w: 12.1, h: 0.05, text: "", fillScheme: "accent1" }),
    spXml({ id: 3, name: "Slide Title", x: 0.6, y: 0.5, w: 12.1, h: 0.7, text: "Data Governance & Telemetry: TEMPLATE_PLACEHOLDER_GOV_TITLE", fontSizePt: 24, bold: true, colorScheme: "dk1" }),
    grp,
    lineXml({ id: 30, name: "Connector 1", x: 4.2, y: 2.68, w: 0, h: 0.52 }),
    lineXml({ id: 31, name: "Connector 2", x: 4.2, y: 4.38, w: 0, h: 0.52 }),
    spXml({ id: 32, name: "Governance Controls", x: 8.2, y: 1.55, w: 4.5, h: 4.5, text: "TEMPLATE_PLACEHOLDER_GOV_CONTROLS", fontSizePt: 13, colorScheme: "dk1", fillScheme: "lt2", borderScheme: "accent1" }),
    footerXml(5),
  ].join("\n"));
}

async function buildTemplatePptx(outPath, JSZip) {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${[1, 2, 3, 4, 5].map((i) => `<Override PartName="/ppt/slides/slide${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("\n  ")}
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
  );
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>
    ${[1, 2, 3, 4, 5].map((i) => `<p:sldId id="${255 + i}" r:id="rId${i + 1}"/>`).join("\n    ")}
  </p:sldIdLst>
  <p:sldSz cx="${W}" cy="${H}"/>
  <p:notesSz cx="${H}" cy="${W}"/>
</p:presentation>`,
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${[1, 2, 3, 4, 5].map((i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i}.xml"/>`).join("\n  ")}
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`,
  );
  zip.file("ppt/theme/theme1.xml", buildThemeXml());
  zip.file("ppt/slideMasters/slideMaster1.xml", buildSlideMasterXml());
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`,
  );
  zip.file("ppt/slideLayouts/slideLayout1.xml", buildSlideLayoutXml());
  zip.file(
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`,
  );
  const slides = [buildSlide1(), buildSlide2(), buildSlide3(), buildSlide4(), buildSlide5()];
  slides.forEach((xml, i) => {
    zip.file(`ppt/slides/slide${i + 1}.xml`, xml);
    zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, slideRels());
  });
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  fs.writeFileSync(outPath, buf);
}

async function buildSources(sourcesDir, JSZip) {
  fs.mkdirSync(sourcesDir, { recursive: true });
  fs.writeFileSync(
    path.join(sourcesDir, "prd.txt"),
    [
      "Northstar Cloud Platform Modernization Blueprint",
      "Executive Architecture Briefing for Unified Enterprise Data & Compute",
      "Modernizing core platform cuts runtime cost by 38% and raises SLA to 99.95%.",
      "KPI 1: 38% Lower Infra Cost ($4.2M annual run-rate savings achieved in Q4).",
      "KPI 2: 99.95% Platform SLA (zero Sev-1 outages across 120 production services).",
      "KPI 3: 4.5x Faster Deploys (lead time reduced from 14 days to 3 days).",
      "Business synthesis: Consolidating 14 fragmented regional clusters onto one governed Kubernetes fabric eliminates duplicate licensing and accelerates product launches across 3 business units.",
      "Technical synthesis: Event-driven Kafka ingestion feeds stateless Rust/Go compute pools backed by tiered lakehouse storage with automated OpenTelemetry tracing.",
      "Executive takeaway: Approve $1.8M Phase 1 modernization tranche to unlock $4.2M annualized savings inside 11 months.",
      "Phase 1 Foundation (Q1-Q2): Stand up landing zones, IAM federation, and pilot Kafka ingestion pipelines.",
      "Phase 2 Migration (Q3-Q4): Cut over 60% of tier-1 workloads using blue-green routing and automated canary gates.",
      "Phase 3 Optimization (Y2 Q1): Decommission legacy monoliths, enable FinOps autoscaling, and certify continuous compliance.",
      "Milestone 1: Complete security baseline, Terraform modules, and 3 pilot services migrated with zero data loss.",
      "Milestone 2: Achieve 60% workload cutover, automated rollback drill under 5 minutes, and unified SLO dashboards.",
      "Milestone 3: Retire legacy hardware, reach 38% cost savings target, and hand over self-service golden paths.",
      "Risk mitigation: Mitigate dual-run cost spike via capped 90-day migration waves and automated drift detection; retain legacy read replicas until 30-day stability gate passes.",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(sourcesDir, "governance.txt"),
    [
      "Zero-Trust Governance Controls & Immutable Telemetry Architecture",
      "Layer 1 Ingestion: TLS 1.3 gateway enforces schema validation, PII tokenization, and deterministic dead-letter quarantine before broker commit.",
      "Layer 2 Policy: Attribute-based access control (ABAC) evaluates tenant tags on every query with fail-closed denial and append-only audit logs.",
      "Layer 3 Telemetry: OpenTelemetry collector correlates traces, metrics, and cost tags into cold encrypted object storage with 7-year retention.",
      "Governance controls: Quarterly automated policy regression tests, break-glass approval workflow with 4-hour expiry, SHA-256 hash-chained audit ledger, and weekly FinOps anomaly alerts.",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(sourcesDir, "architecture.drawio"),
    `<mxfile host="synthetic">
  <diagram name="TargetArchitecture">
    <mxGraphModel>
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="2" value="Architecture Matrix: Legacy silos replaced by cloud-native platform tiers" vertex="1" parent="1"/>
        <mxCell id="3" value="Ingestion Current: 9 batch FTP scripts with 6-hour lag" vertex="1" parent="1"/>
        <mxCell id="4" value="Ingestion Target: Event-driven Kafka streaming with schema registry" vertex="1" parent="1"/>
        <mxCell id="5" value="Ingestion KPI: Under 500ms p95 latency" vertex="1" parent="1"/>
        <mxCell id="6" value="Compute Current: Static VMs at 19% average utilization" vertex="1" parent="1"/>
        <mxCell id="7" value="Compute Target: Autoscaled Kubernetes pools with spot mix" vertex="1" parent="1"/>
        <mxCell id="8" value="Compute KPI: 62% average CPU utilization" vertex="1" parent="1"/>
        <mxCell id="9" value="Storage Current: Unpartitioned Oracle clones (420 TB)" vertex="1" parent="1"/>
        <mxCell id="10" value="Storage Target: Tiered Iceberg lakehouse with Zstd" vertex="1" parent="1"/>
        <mxCell id="11" value="Storage KPI: 48% storage footprint reduction" vertex="1" parent="1"/>
        <mxCell id="12" value="Observability Current: Siloed text logs across 14 hosts" vertex="1" parent="1"/>
        <mxCell id="13" value="Observability Target: Unified OpenTelemetry traces and SLOs" vertex="1" parent="1"/>
        <mxCell id="14" value="Observability KPI: 18 min mean time to detect" vertex="1" parent="1"/>
        <mxCell id="15" value="Architecture Insight: Decoupling ingestion from compute prevents cascading outages and allows independent scaling per tenant tier." vertex="1" parent="1"/>
        <mxCell id="16" value="Architecture Caption: All 4 platform domains converge on a single governed control plane with zero single points of failure." vertex="1" parent="1"/>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`,
    "utf8",
  );

  // Minimal valid .xlsx for KPI metrics
  const xlsx = new JSZip();
  xlsx.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
  );
  xlsx.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
  );
  xlsx.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="KPIs" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
  );
  xlsx.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`,
  );
  const rows = [
    ["Metric", "Baseline", "Target"],
    ["Annual Infra Savings", "$0M", "$4.2M (38%)"],
    ["Platform Availability SLA", "99.10%", "99.95%"],
    ["Deploy Lead Time", "14 days", "3 days (4.5x)"],
    ["Mean Time To Detect", "95 min", "18 min"],
  ];
  const rowXml = rows
    .map(
      (r, idx) =>
        `<row r="${idx + 1}">${r
          .map((val, ci) => `<c r="${String.fromCharCode(65 + ci)}${idx + 1}" t="inlineStr"><is><t>${escXml(val)}</t></is></c>`)
          .join("")}</row>`,
    )
    .join("");
  xlsx.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`,
  );
  fs.writeFileSync(path.join(sourcesDir, "kpi_metrics.xlsx"), await xlsx.generateAsync({ type: "nodebuffer" }));
}

async function main() {
  const args = parseArgs(process.argv);
  const JSZip = await loadJSZip(args.jszipFrom);
  fs.mkdirSync(args.outDir, { recursive: true });
  const tplPath = path.join(args.outDir, "template_corp_16x9.pptx");
  const sourcesDir = path.join(args.outDir, "sources");
  await buildTemplatePptx(tplPath, JSZip);
  await buildSources(sourcesDir, JSZip);
  console.log(JSON.stringify({ ok: true, template: tplPath, sourcesDir }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
