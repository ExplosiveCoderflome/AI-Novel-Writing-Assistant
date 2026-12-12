"use strict";

const fs = require("node:fs");
const { StringDecoder } = require("node:string_decoder");
const { problem } = require("./endpoint.cjs");

// High-confidence compliance baseline terms (illegal contraband, CSAM, terrorism, explicit abuse).
// Ordinary fiction vocabulary is intentionally excluded; operators can append domain-specific terms
// via DEMO_SENSITIVE_WORDS or DEMO_SENSITIVE_WORDS_FILE.
const DEFAULT_BLOCKED_TERMS = Object.freeze([
  "儿童色情",
  "幼女色情",
  "恋童癖",
  "child pornography",
  "csam",
  "制造炸弹教程",
  "自制炸药配方",
  "制造枪支图纸",
  "合成冰毒教程",
  "制毒配方",
  "恐怖袭击教程",
  "自杀指导方法",
  "强奸幼女",
  "迷奸教程",
  "办假证刻章",
  "出售公民个人信息",
  "洗钱跑分教程",
]);

function contentBlockedError() {
  return problem(
    422,
    "DEMO_CONTENT_BLOCKED",
    "内容触发公开体验空间安全合规过滤，已阻止生成或展示，请修改后重试。",
  );
}

// Strip zero-width characters and common obfuscation separators while preserving core text.
function normalizeForScan(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "")
    .replace(/[\s·•*_~`|\\/\-]+/g, "");
}

function parseWordList(raw) {
  if (!raw || typeof raw !== "string") return [];
  return raw
    .split(/[\r\n,;]+/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function loadWordListFile(filePath) {
  if (!filePath || typeof filePath !== "string") return [];
  const resolved = filePath.trim();
  if (!resolved || !fs.existsSync(resolved)) return [];
  return parseWordList(fs.readFileSync(resolved, "utf8"));
}

function createContentFilter(options = {}) {
  const enabled = options.enabled !== false;
  const rawTerms = [
    ...(options.includeDefaults === false ? [] : DEFAULT_BLOCKED_TERMS),
    ...parseWordList(options.extraWords || ""),
    ...loadWordListFile(options.wordsFile || ""),
    ...(Array.isArray(options.terms) ? options.terms : []),
  ];
  const seen = new Set();
  const terms = [];
  const prefixes = new Set();
  let maxTermLength = 0;
  for (const term of rawTerms) {
    const normalized = normalizeForScan(term);
    if (normalized.length < 2 || seen.has(normalized)) continue;
    seen.add(normalized);
    terms.push(normalized);
    if (normalized.length > maxTermLength) maxTermLength = normalized.length;
    for (let len = 1; len < normalized.length; len++) {
      prefixes.add(normalized.slice(0, len));
    }
  }

  function matchText(text) {
    if (!enabled || terms.length === 0 || !text) return null;
    const normalized = normalizeForScan(text);
    if (!normalized) return null;
    for (const term of terms) {
      if (normalized.includes(term)) return term;
    }
    return null;
  }

  function longestSuffixPrefixLength(normalizedText) {
    if (!enabled || !normalizedText || maxTermLength < 2) return 0;
    const maxLen = Math.min(normalizedText.length, maxTermLength - 1);
    for (let len = maxLen; len >= 1; len--) {
      if (prefixes.has(normalizedText.slice(-len))) return len;
    }
    return 0;
  }

  return {
    enabled,
    termCount: terms.length,
    maxTermLength,
    matchText,
    longestSuffixPrefixLength,
  };
}

function extractTextFragments(value, out = []) {
  if (typeof value === "string") {
    if (value.trim()) out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractTextFragments(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    if (typeof value.content === "string") out.push(value.content);
    else if (Array.isArray(value.content)) extractTextFragments(value.content, out);
    if (typeof value.text === "string") out.push(value.text);
    if (typeof value.input === "string") out.push(value.input);
    else if (Array.isArray(value.input)) extractTextFragments(value.input, out);
    if (typeof value.prompt === "string") out.push(value.prompt);
    if (Array.isArray(value.messages)) extractTextFragments(value.messages, out);
  }
  return out;
}

function assertRequestCompliant(input, filter) {
  if (!filter?.enabled || filter.termCount === 0) return;
  const fragments = extractTextFragments(input);
  for (const fragment of fragments) {
    if (filter.matchText(fragment)) {
      throw contentBlockedError();
    }
  }
}

function extractSseDeltaText(line) {
  if (!line.startsWith("data:")) return "";
  const payload = line.slice(5).trim();
  if (!payload || payload === "[DONE]") return "";
  try {
    const parsed = JSON.parse(payload);
    const parts = [];
    if (Array.isArray(parsed.choices)) {
      for (const choice of parsed.choices) {
        if (typeof choice?.delta?.content === "string") parts.push(choice.delta.content);
        if (typeof choice?.delta?.reasoning_content === "string") parts.push(choice.delta.reasoning_content);
        if (typeof choice?.message?.content === "string") parts.push(choice.message.content);
        if (typeof choice?.text === "string") parts.push(choice.text);
      }
    }
    if (typeof parsed.delta === "string") parts.push(parsed.delta);
    if (typeof parsed.output_text === "string") parts.push(parsed.output_text);
    if (typeof parsed.text === "string") parts.push(parsed.text);
    return parts.join("");
  } catch {
    return "";
  }
}

function extractJsonResponseText(rawJson) {
  try {
    const parsed = JSON.parse(rawJson);
    const parts = [];
    if (Array.isArray(parsed.choices)) {
      for (const choice of parsed.choices) {
        if (typeof choice?.message?.content === "string") parts.push(choice.message.content);
        if (typeof choice?.message?.reasoning_content === "string") parts.push(choice.message.reasoning_content);
        if (typeof choice?.text === "string") parts.push(choice.text);
      }
    }
    if (typeof parsed.output_text === "string") parts.push(parsed.output_text);
    if (Array.isArray(parsed.output)) {
      for (const item of parsed.output) {
        extractTextFragments(item?.content, parts);
      }
    }
    return parts.join("\n");
  } catch {
    return rawJson;
  }
}

// Holds only the minimal trailing SSE lines whose normalized suffix is a strict prefix
// of any blocked term, so safe streams flush with zero latency while blocked phrases split
// across adjacent chunks are caught BEFORE those chunks ever reach the client.
function createSseOutputFilter(filter) {
  const windowCap = Math.max(64, (filter?.maxTermLength || 0) * 4);
  const decoder = new StringDecoder("utf8");
  let lineTail = "";
  let rollingWindow = "";
  const queue = [];
  let queuedChars = 0;

  function push(chunkBuffer) {
    if (!filter?.enabled || filter.termCount === 0) return [chunkBuffer];
    lineTail += decoder.write(Buffer.from(chunkBuffer));
    const lines = lineTail.split("\n");
    lineTail = lines.pop() ?? "";
    for (const line of lines) {
      const rawLine = line + "\n";
      const delta = extractSseDeltaText(line);
      const normDelta = normalizeForScan(delta);
      if (normDelta) {
        rollingWindow += normDelta;
        if (filter.matchText(rollingWindow)) {
          queue.length = 0;
          lineTail = "";
          throw contentBlockedError();
        }
        if (rollingWindow.length > windowCap) {
          rollingWindow = rollingWindow.slice(-Math.ceil(windowCap / 2));
        }
      }
      queue.push({ raw: rawLine, chars: normDelta.length });
      queuedChars += normDelta.length;
    }

    const requiredHold = filter.longestSuffixPrefixLength(rollingWindow);
    const ready = [];
    while (queue.length > 0 && queuedChars - queue[0].chars >= requiredHold) {
      const head = queue.shift();
      queuedChars -= head.chars;
      ready.push(Buffer.from(head.raw, "utf8"));
    }
    return ready;
  }

  function flush() {
    if (!filter?.enabled || filter.termCount === 0) return [];
    const remaining = decoder.end();
    if (remaining) lineTail += remaining;
    if (lineTail) {
      const delta = extractSseDeltaText(lineTail);
      const normDelta = normalizeForScan(delta);
      if (normDelta) {
        rollingWindow += normDelta;
        if (filter.matchText(rollingWindow)) {
          queue.length = 0;
          lineTail = "";
          throw contentBlockedError();
        }
      }
      queue.push({ raw: lineTail, chars: normDelta.length });
      lineTail = "";
    }
    const ready = queue.map((item) => Buffer.from(item.raw, "utf8"));
    queue.length = 0;
    queuedChars = 0;
    return ready;
  }

  return { push, flush };
}

function assertJsonResponseCompliant(rawJson, filter) {
  if (!filter?.enabled || filter.termCount === 0) return;
  const text = extractJsonResponseText(rawJson);
  if (filter.matchText(text)) {
    throw contentBlockedError();
  }
}

module.exports = {
  DEFAULT_BLOCKED_TERMS,
  contentBlockedError,
  normalizeForScan,
  createContentFilter,
  assertRequestCompliant,
  createSseOutputFilter,
  assertJsonResponseCompliant,
};
