import type { RechallengeRun } from "@ai-novel/shared/types/novel/modelRechallenge";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";

function key(novelId: string) {
  return { id: "audition-rechallenge-" + novelId, novelId, triggerType: "model_audition_rechallenge" };
}

export function busy(): never {
  throw new AppError("Rechallenge already started", 409, undefined, {
    uiMessage: { key: "serviceErrors:rechallengeBusy" },
  });
}

export function finish(run: RechallengeRun, status: RechallengeRun["status"]) {
  run.status = status;
  for (const item of run.items) {
    if (item.state === "waiting") item.state = "skipped";
    if (item.state === "running") item.state = status === "cancelled" ? "cancelled" : "interrupted";
  }
  return run;
}

/** Only a progress projection. Drafts and adoption receipts remain in their own trial rows. */
export async function readProgress(novelId: string) {
  const where = key(novelId);
  const stored = await prisma.novelSnapshot.findFirst({ where, select: { snapshotData: true, label: true } });
  const latest: RechallengeRun | undefined = stored ? JSON.parse(stored.snapshotData) : undefined;
  if (latest?.status === "running" && Number(stored?.label) <= Date.now()) finish(latest, "interrupted");
  let previous = stored;
  return {
    latest,
    async write(run: RechallengeRun) {
      const data = {
        snapshotData: JSON.stringify(run),
        label: run.status === "running" ? String(Date.now() + 130_000) : null,
      };
      if (previous) {
        const result = await prisma.novelSnapshot.updateMany({ where: { ...where, ...previous }, data });
        if (result.count !== 1) busy();
      } else {
        try {
          await prisma.novelSnapshot.create({ data: { ...where, ...data } });
        } catch (error) {
          if (error && typeof error === "object" && "code" in error && error.code === "P2002") busy();
          throw error;
        }
      }
      previous = data;
    },
  };
}

export async function latestRechallenge(novelId: string) {
  return (await readProgress(novelId)).latest ?? null;
}
