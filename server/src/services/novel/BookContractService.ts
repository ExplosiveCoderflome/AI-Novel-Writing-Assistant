import type { Prisma } from "@prisma/client";
import {
  parseScopedRedLines,
  serializeScopedRedLinesForStorage,
} from "@ai-novel/shared/types/bookContractRedLines";
import type { BookContract, BookContractDraft } from "@ai-novel/shared/types/novelWorkflow";
import { prisma } from "../../db/prisma";
import { novelEventBus } from "../../events/publisher";
import { hasBookContractPayoffChanges } from "../payoff/sources/bookContractPayoffSources";

function mapRowToBookContract(row: {
  id: string;
  novelId: string;
  readingPromise: string;
  protagonistFantasy: string;
  coreSellingPoint: string;
  chapter3Payoff: string;
  chapter10Payoff: string;
  chapter30Payoff: string;
  escalationLadder: string;
  relationshipMainline: string;
  absoluteRedLinesJson: string;
  createdAt: Date;
  updatedAt: Date;
}): BookContract {
  const scopedAbsoluteRedLines = parseScopedRedLines(row.absoluteRedLinesJson, 20);
  const absoluteRedLines = scopedAbsoluteRedLines.map((item) => item.text);

  return {
    id: row.id,
    novelId: row.novelId,
    readingPromise: row.readingPromise,
    protagonistFantasy: row.protagonistFantasy,
    coreSellingPoint: row.coreSellingPoint,
    chapter3Payoff: row.chapter3Payoff,
    chapter10Payoff: row.chapter10Payoff,
    chapter30Payoff: row.chapter30Payoff,
    escalationLadder: row.escalationLadder,
    relationshipMainline: row.relationshipMainline,
    absoluteRedLines,
    scopedAbsoluteRedLines,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type BookContractStore = Pick<Prisma.TransactionClient, "bookContract">;

export class BookContractService {
  async getByNovelId(novelId: string, db: BookContractStore = prisma): Promise<BookContract | null> {
    const row = await db.bookContract.findUnique({
      where: { novelId },
    });
    return row ? mapRowToBookContract(row) : null;
  }

  async upsert(novelId: string, draft: BookContractDraft): Promise<BookContract> {
    const saved = await this.write(novelId, draft, prisma);
    this.notifyUpdated(saved);
    return saved.contract;
  }

  async write(novelId: string, draft: BookContractDraft, db: BookContractStore) {
    const normalizedDraft = {
      readingPromise: draft.readingPromise.trim(),
      protagonistFantasy: draft.protagonistFantasy.trim(),
      coreSellingPoint: draft.coreSellingPoint.trim(),
      chapter3Payoff: draft.chapter3Payoff.trim(),
      chapter10Payoff: draft.chapter10Payoff.trim(),
      chapter30Payoff: draft.chapter30Payoff.trim(),
      escalationLadder: draft.escalationLadder.trim(),
      relationshipMainline: draft.relationshipMainline.trim(),
      absoluteRedLinesJson: serializeScopedRedLinesForStorage(
        draft.scopedAbsoluteRedLines ?? draft.absoluteRedLines,
        12,
      ),
    };
    const previousPayoffs = await db.bookContract.findUnique({
      where: { novelId },
      select: {
        chapter3Payoff: true,
        chapter10Payoff: true,
        chapter30Payoff: true,
      },
    });
    const payoffChanged = hasBookContractPayoffChanges(previousPayoffs, normalizedDraft);
    const row = await db.bookContract.upsert({
      where: { novelId },
      create: {
        novelId,
        ...normalizedDraft,
      },
      update: normalizedDraft,
    });
    return { contract: mapRowToBookContract(row), payoffChanged };
  }

  notifyUpdated({ contract, payoffChanged }: { contract: BookContract; payoffChanged: boolean }): void {
    void novelEventBus.emit({
      type: "book-contract:updated",
      payload: {
        novelId: contract.novelId,
        payoffChanged,
        contractUpdatedAt: contract.updatedAt,
      },
    }).catch(() => {});
  }
}
