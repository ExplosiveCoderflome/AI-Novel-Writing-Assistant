"use strict";

const os = require("node:os");
const path = require("node:path");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { unavailable } = require("./files.cjs");

function childEnvironment(visitor, model, token) {
  const env = {};
  for (const key of ["SystemRoot", "WINDIR", "LANG", "LC_ALL", "TZ", "SENTRY_DSN", "SENTRY_ENVIRONMENT", "SENTRY_RELEASE", "SENTRY_TRACES_SAMPLE_RATE"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const tmp = path.join(visitor.directory, "tmp");
  return Object.assign(env, {
    NODE_ENV: "production", PORT: "0", HOST: "127.0.0.1", ALLOW_LAN: "false",
    AI_NOVEL_DEPLOYMENT: "demo-sandbox", AI_NOVEL_DEMO_SANDBOX_DIR: visitor.directory,
    AI_NOVEL_DATABASE_MODE: "sqlite", AI_NOVEL_RUNTIME: "web", DATABASE_URL: "file:" + visitor.databasePath,
    AI_NOVEL_ACCESS_TOKEN: token,
    ...(model ? {
      AI_NOVEL_DEMO_PROVIDER: "openai", AI_NOVEL_DEMO_MODEL: model.model,
      AI_NOVEL_DEMO_PROFILE_BASE_URL: model.profileBaseURL, AI_NOVEL_DEMO_CONTEXT_WINDOW: String(model.contextWindow),
      OPENAI_MODEL: model.model, OPENAI_API_KEY: model.key, OPENAI_BASE_URL: model.baseURL,
      PRODUCTION_KERNEL_MODEL_WINDOWS: JSON.stringify([{ provider: "openai", model: model.model, contextWindow: model.contextWindow }]),
    } : { AI_NOVEL_DEMO_READ_ONLY: "true" }),
    RAG_ENABLED: "false", LLM_DEBUG_FILE_LOG: "false", DOTENV_CONFIG_PATH: os.devNull,
    TEMP: tmp, TMP: tmp, TMPDIR: tmp,
  });
}

const LOG_LINE_BYTES = 1000;
const LOG_TOTAL_BYTES = 64 * 1024;

function redactChildLog(line) {
  return line.replace(/\r/g, "")
    .replace(/\b(Bearer)\s+[^\s,;]+/gi, "$1 [redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/((?:api[-_]?key|access[-_]?token|secret|password|authorization|cookie|set-cookie|x-demo-visitor)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[redacted]")
    .replace(/https?:\/\/[^\s"'`<>]+/gi, value => {
      try { return new URL(value).origin + "/…"; } catch { return "[url]"; }
    });
}

/** Forward child stderr without secrets, request headers, full upstream URLs or unbounded log growth. */
function createChildStderrForwarder(visitor, write = message => console.warn(message)) {
  const id = visitor?.id ?? "unknown";
  let buffer = "";
  let remaining = LOG_TOTAL_BYTES;
  let closed = false;
  const emit = line => {
    if (remaining <= 0) return;
    const safe = redactChildLog(line).slice(0, LOG_LINE_BYTES);
    if (!safe.trim()) return;
    remaining -= Buffer.byteLength(safe);
    write("[demo] sandbox " + id + " stderr: " + safe);
    if (remaining <= 0) write("[demo] sandbox " + id + " stderr: 后续输出已截断。");
  };
  return {
    push(chunk) {
      if (closed) return;
      buffer += chunk.toString("utf8");
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        emit(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
      }
      if (buffer.length > LOG_LINE_BYTES) { emit(buffer); buffer = ""; }
    },
    close() {
      if (closed) return;
      closed = true;
      if (buffer) emit(buffer);
      buffer = "";
    },
  };
}

function launch(config, visitor, model, accessToken, databaseBudget) {
  const child = fork(path.join(__dirname, "child.cjs"), [config.serverEntry], {
    cwd: visitor.directory, env: {...childEnvironment(visitor, model, accessToken), AI_NOVEL_DEMO_DATABASE_BYTES: String(databaseBudget)},
    execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  const stderr = createChildStderrForwarder(visitor);
  child.stderr?.on("data", chunk => stderr.push(chunk));
  child.once("exit", () => stderr.close());
  child.once("close", () => stderr.close());
  return child;
}

function response(child, accept, timeoutMs, request) {
  return new Promise((resolve, reject) => {
    function finish(error, value) {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("error", onFailure);
      child.off("exit", onFailure);
      child.off("disconnect", onFailure);
      if (error) reject(error); else resolve(value);
    }
    const onFailure = () => finish(unavailable("体验运行时连接已中断。"));
    const onMessage = message => {
      if (message?.type === "startup-error") finish(unavailable("体验工作区启动失败。"));
      else if (accept(message)) finish(null, message);
    };
    const timer = setTimeout(() => finish(unavailable("体验工作区响应超时。")), timeoutMs);
    child.on("message", onMessage);
    child.once("error", onFailure);
    child.once("exit", onFailure);
    child.once("disconnect", onFailure);
    if (!child.connected) { onFailure(); return; }
    if (request) child.send(request, error => { if (error) onFailure(); });
  });
}

async function isIdle(child, timeoutMs) {
  const requestId = randomUUID();
  try {
    const reply = await response(child, m => m?.type === "idle" && m.requestId === requestId,
      timeoutMs, { type: "idle", requestId });
    return reply.idle === true;
  } catch {
    return false;
  }
}

module.exports = { childEnvironment, launch, response, isIdle, redactChildLog, createChildStderrForwarder };
