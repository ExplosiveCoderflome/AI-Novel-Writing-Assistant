import { verifyConfirmedExecutionContract } from "../../../../modules/director";
import { matchesStoryPlanProjection } from "../../../planner/plannerPersistence";
import { assertPageContractSynchronized } from "../../volume/pageContract";

export const hasConfirmedExecutionContract = verifyConfirmedExecutionContract.bind(null, matchesStoryPlanProjection,
  (db, novelId, chapterId, execution) => assertPageContractSynchronized(db, novelId, chapterId, undefined, execution));
