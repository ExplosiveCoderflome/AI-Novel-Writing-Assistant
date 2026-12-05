import {isDemoSandbox} from "./config";

let pendingModelRequests = 0;

export function trackDemoModelRequest(): () => void {
  if (!isDemoSandbox()) return () => {};
  pendingModelRequests++;
  return () => { pendingModelRequests--; };
}

/** Only runnable or actively executing work keeps a visitor instance resident. */
export async function isDemoSandboxBusy(): Promise<boolean> {
  if (pendingModelRequests > 0) return true;
  const {prisma} = await import("../../../db/prisma.js");
  const rows = await Promise.all([
    prisma.directorNextRunControl.findFirst({where: {status: {in: ["queued", "running"]}}, select: {runId: true}}),
    prisma.directorRunCommand.findFirst({where: {status: {in: ["queued", "leased", "running"]}}, select: {id: true}}),
    prisma.novelWorkflowTask.findFirst({where: {pendingManualRecovery: false, status: {in: ["queued", "running"]}}, select: {id: true}}),
    prisma.generationJob.findFirst({where: {pendingManualRecovery: false, status: {in: ["queued", "running"]}}, select: {id: true}}),
    prisma.novelSideEffectJob.findFirst({where: {status: {in: ["pending", "queued", "processing", "running"]}}, select: {id: true}}),
    prisma.shortStoryRevisionJob.findFirst({where: {status: {in: ["queued", "running"]}}, select: {id: true}}),
  ]);
  return pendingModelRequests > 0 || rows.some(Boolean);
}
