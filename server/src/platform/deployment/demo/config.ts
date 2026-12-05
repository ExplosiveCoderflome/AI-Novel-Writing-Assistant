import path from "node:path";

export function isDemoSandbox(): boolean {
  return process.env.AI_NOVEL_DEPLOYMENT === "demo-sandbox";
}

export function isDemoReadOnly(): boolean {
  return isDemoSandbox() && process.env.AI_NOVEL_DEMO_READ_ONLY === "true";
}

export function demoSandboxRoot(): string {
  const root = process.env.AI_NOVEL_DEMO_SANDBOX_DIR?.trim();
  if (!root || !path.isAbsolute(root) || path.resolve(root) === path.parse(path.resolve(root)).root) {
    throw new Error("Demo requires a private absolute sandbox directory.");
  }
  return path.resolve(root);
}

export function demoDatabaseUrl(): string {
  const file = process.env.DATABASE_URL?.trim().slice(5);
  const root = demoSandboxRoot();
  if (!process.env.DATABASE_URL?.trim().startsWith("file:") || !file || !path.isAbsolute(file) || /[?#\0]/.test(file)) {
    throw new Error("Demo requires an absolute SQLite file URL.");
  }
  const relative = path.relative(root, path.resolve(file));
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Demo database must reside inside its sandbox.");
  }
  return "file:" + path.resolve(file);
}

export function demoModel() {
  if (isDemoReadOnly()) throw new Error("使用 AI 创作前，请在当前标签页配置模型 API Key。");
  const model = process.env.AI_NOVEL_DEMO_MODEL?.trim();
  if (!model) throw new Error("Demo model is missing.");
  return {provider: "openai" as const, model};
}

/** The public profile describes the browser's chosen supplier. Physical requests always use the private proxy. */
export function demoPublicModelProfile() {
  const baseURL = new URL(process.env.AI_NOVEL_DEMO_PROFILE_BASE_URL ?? "");
  const contextWindow = Number(process.env.AI_NOVEL_DEMO_CONTEXT_WINDOW);
  if (baseURL.protocol !== "https:" || baseURL.username || baseURL.password || baseURL.search || baseURL.hash
    || !Number.isSafeInteger(contextWindow) || contextWindow < 1) {
    throw new Error("Demo requires a valid visitor model profile.");
  }
  return {...demoModel(), baseURL: baseURL.href.replace(/\/$/, ""), contextWindow};
}

export function demoModelConnection() {
  const selection = demoModel();
  const key = process.env.OPENAI_API_KEY?.trim();
  const baseURL = new URL(process.env.OPENAI_BASE_URL ?? "");
  if (!key || baseURL.protocol !== "http:" || baseURL.hostname !== "127.0.0.1" ||
    !baseURL.port || baseURL.username || baseURL.password || baseURL.search || baseURL.hash ||
    baseURL.pathname.replace(/\/$/, "") !== "/internal/model/v1") {
    throw new Error("Demo requires the private local model gateway.");
  }
  return {...selection, apiKey: key, baseURL: baseURL.href.replace(/\/$/, ""), authMode: "bearer" as const, requestProtocol: "openai_compatible" as const};
}

export function validateDemoEnvironment(): void {
  if (!isDemoSandbox()) return;
  if (!process.env.AI_NOVEL_ACCESS_TOKEN?.trim()) throw new Error("Demo requires an internal access token.");
  demoDatabaseUrl();
  if (isDemoReadOnly()) return;
  demoPublicModelProfile();
  demoModelConnection();
}

export function runtimeCapabilities() {
  const enabled = !isDemoSandbox();
  return {demo: !enabled, features: {rag: enabled, images: enabled, externalChannels: enabled,
    providerSettings: enabled, marketRadar: enabled, manuscript: enabled, drama: enabled, comic: enabled}};
}
