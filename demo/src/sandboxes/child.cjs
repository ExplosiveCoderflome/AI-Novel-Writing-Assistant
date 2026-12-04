"use strict";

const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hasDurableWork } = require("./activity.cjs");

let runtime;
let prisma;
let platformBusy;
let processLease;
let requests = 0;
let closing;

function send(message) {
  if (process.connected) process.send(message, () => {});
}

function close() {
  if (!closing) closing = (async () => {
    try { await runtime?.close(); }
    finally {
      try { await prisma?.$disconnect(); }
      finally { processLease?.close(); }
    }
  })().then(() => process.exit(0), () => process.exit(1));
  return closing;
}

async function initialize() {
  const entry = process.argv[2];
  if (!path.isAbsolute(entry) || !process.env.DATABASE_URL?.startsWith("file:") || !process.send) {
    throw new Error("Invalid demo runtime parameters");
  }
  // An abruptly replaced gateway may overlap its previous child. Keep workers single-owner until OS exit.
  processLease = new DatabaseSync(path.join(process.cwd(), ".runtime-lease.sqlite"));
  processLease.exec("PRAGMA busy_timeout=1000; BEGIN IMMEDIATE;");
  const serverDirectory = path.dirname(entry);
  platformBusy = require(path.join(serverDirectory, "platform", "deployment", "demo")).isDemoSandboxBusy;
  if (typeof platformBusy !== "function") throw new Error("Demo runtime workload probe unavailable");
  const api = require(entry);
  prisma = require(path.join(serverDirectory, "db", "prisma")).prisma;
  runtime = await api.startServer({ host: "127.0.0.1", port: 0, allowLan: false });
  runtime.server.prependListener("request", (_req, res) => {
    requests++;
    res.once("close", () => { requests--; });
  });
  const address = runtime.server.address();
  if (!address || address.address !== "127.0.0.1" || !address.port) throw new Error("Invalid runtime binding");
  send({ type: "ready", port: address.port });
}

process.on("message", async message => {
  if (message?.type === "shutdown") { await close(); return; }
  if (message?.type !== "idle" || !runtime || closing) return;
  let idle = false;
  try {
    // Read-only children never run saved work. A historical job must not pin a reader or block later configuration.
    idle = requests === 0 && (process.env.AI_NOVEL_DEMO_READ_ONLY === "true"
      || (await platformBusy() === false && !hasDurableWork(process.env.DATABASE_URL.slice(5)))) && requests === 0;
  } catch { /* Unrecognized or locked workload state keeps the process resident. */ }
  send({ type: "idle", requestId: message.requestId, idle });
});
process.once("disconnect", () => { void close(); });
initialize().catch(error => {
  // The gateway forwards and redacts stderr; keep the startup reason diagnosable.
  console.error("[demo-child] startup failed:", error);
  send({ type: "startup-error" });
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
