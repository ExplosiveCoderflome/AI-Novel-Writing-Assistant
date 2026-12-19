import fs from "node:fs";
import path from "node:path";
import type { Express, Request, Response, NextFunction } from "express";
import express from "express";

function resolveClientDistDir(): string | null {
  const configured = process.env.AI_NOVEL_CLIENT_DIST_DIR?.trim();
  if (!configured) return null;
  const resolved = path.resolve(configured);
  const indexPath = path.join(resolved, "index.html");
  return fs.existsSync(indexPath) ? resolved : null;
}

function sendClientIndex(indexPath: string, _req: Request, res: Response, next: NextFunction): void {
  res.sendFile(indexPath, (error) => {
    if (error) next(error);
  });
}

/** Mounts the packaged Web UI when a desktop or self-hosted runtime opts in. */
export function mountWebClient(app: Express): boolean {
  const clientDistDir = resolveClientDistDir();
  if (!clientDistDir) return false;

  const indexPath = path.join(clientDistDir, "index.html");
  app.use(express.static(clientDistDir, { index: false, fallthrough: true }));
  app.get(/^\/(?!api(?:\/|$)).*/, (req, res, next) => sendClientIndex(indexPath, req, res, next));
  return true;
}

