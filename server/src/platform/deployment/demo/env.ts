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
