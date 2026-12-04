import {i18n, createUiMessageError} from "@/i18n";
import {ManuscriptPartitionError} from "./partitionModel";

const roleKeys = {body: "roleBody", toc: "roleContents", front_matter: "rolePreface", back_matter: "roleAfterword", other_reviewed: "roleOther"} as const;
const errorKeys = {invalid_boundary: "partitionInvalidBoundary", invalid_split: "partitionInvalidSplit", no_previous: "partitionNoPrevious"} as const;

export function presentManuscriptRole(role: string): string {
  return Object.hasOwn(roleKeys, role) ? i18n.t(roleKeys[role as keyof typeof roleKeys], {ns: "manuscript"}) : role;
}

export function manuscriptPartitionError(error: unknown): Error {
  if (error instanceof ManuscriptPartitionError) return createUiMessageError({key: "manuscript:" + errorKeys[error.code], fallback: error.message});
  if (error instanceof Error) return error;
  return createUiMessageError({key: "manuscript:partitionAdjustmentFailed", fallback: "无法调整分章边界。"});
}
