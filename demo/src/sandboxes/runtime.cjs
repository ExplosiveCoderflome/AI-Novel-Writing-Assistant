"use strict";

const os = require("node:os");
const path = require("node:path");
const { fork } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { unavailable } = require("./files.cjs");

function childEnvironment(visitor, model, token) {
  const env = {};
  for (const key of ["SystemRoot", "WINDIR", "LANG", "LC_ALL", "TZ"]) {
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

function launch(config, visitor, model, accessToken, databaseBudget) {
  return fork(path.join(__dirname, "child.cjs"), [config.serverEntry], {
    cwd: visitor.directory, env: {...childEnvironment(visitor, model, accessToken), AI_NOVEL_DEMO_DATABASE_BYTES: String(databaseBudget)},
    execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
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

module.exports = { childEnvironment, launch, response, isIdle };
