import fs from "node:fs";
import path from "node:path";
import type { Express } from "express";
import express from "express";

function resolveClientDistDir(): string | null {
  const configured = process.env.AI_NOVEL_CLIENT_DIST_DIR?.trim();
  if (!configured) return null;
  const resolved = path.resolve(configured);
  const indexPath = path.join(resolved, "index.html");
  return fs.existsSync(indexPath) ? resolved : null;
}

/** Mounts the packaged Web UI when a desktop or self-hosted runtime opts in. */
export function mountWebClient(app: Express): boolean {
  const clientDistDir = resolveClientDistDir();
  if (!clientDistDir) return false;

  // Electron loads the same file locally and needs its relative URLs unchanged.
  const html = fs.readFileSync(path.join(clientDistDir, "index.html"), "utf8");
  const webIndex = /<base\s/i.test(html) ? html
    : html.replace(/<head(?:\s[^>]*)?>/i, (head) => head + '<base href="/">');
  app.use(express.static(clientDistDir, { index: false, fallthrough: true }));
  app.get(/^\/(?!(?:api|assets)(?:\/|$)).*/, (_req, res) => {
    res.set("Cache-Control", "no-cache").type("html").send(webIndex);
  });
  return true;
}

