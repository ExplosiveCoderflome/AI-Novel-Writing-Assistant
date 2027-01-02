import {
  learnedObservationSchema,
  type LearningDecision,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { prisma } from "../../../../db/prisma";
import { AppError } from "../../../../middleware/errorHandler";
import { confirmAuthorPreference } from "../AuthorPersonalizationService";
import { saveConfirmedPreferenceToPersonalMemory } from "../authorPreferenceManagement";
import { observationTrigger } from "./observations";

function changed(): never {
  throw new AppError("Observation already reviewed", 409, {
    uiMessage: { key: "serviceErrors:authorMemoryChanged" },
  });
}

export async function decideObservation(input: LearningDecision) {
  try {
    return await prisma.$transaction(async (db) => {
      const { id, novelId } = input;
      const where = { id, novelId, triggerType: observationTrigger, label: "pending" };
      const row = await db.novelSnapshot.findFirst({ where, select: { snapshotData: true } });
      if (!row) changed();
      const observation = learnedObservationSchema.parse(JSON.parse(row.snapshotData));
      const claim = await db.novelSnapshot.updateMany({
        where: { ...where, ...row },
        data: { label: input.action === "dismiss" ? "dismissed" : "confirmed", snapshotData: "{}" },
      });
      if (claim.count !== 1) changed();
      if (input.action === "dismiss") return { rule: null };

      const { dimension, memoryKind } = observation;
      const ruleStatement = input.statement ?? observation.ruleStatement;
      // A correction supersedes the original title as well as the body.
      const title = ruleStatement === observation.ruleStatement ? observation.title : ruleStatement.slice(0, 100);
      if (input.scope === "author_long_term") {
        const { rule } = await saveConfirmedPreferenceToPersonalMemory(novelId, {
          dimension, memoryKind, title, ruleStatement, source: "candidate_confirmed",
        }, { db, keepPolicy: !input.fromEditor });
        return { rule };
      }
      const rule = await confirmAuthorPreference({
        novelId, dimension, title, ruleStatement, scope: input.scope,
        characterId: input.scope === "character" ? input.characterId : undefined,
        sceneTag: input.scope === "scene" ? input.sceneTag : undefined,
        chapterOrder: input.scope === "once" ? input.chapterOrder : undefined,
      }, db);
      return { rule };
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (["P2002", "P2034"].includes((error as { code?: string })?.code ?? "")) changed();
    throw error;
  }
}
