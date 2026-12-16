import messages from "./messages.ts";
import presentation from "./presentation.ts";
import recovery from "./recovery.ts";
import dialogueAndChanges from "./dialogueAndChanges.ts";
import historyAndCurve from "./historyAndCurve.ts";
import reviewDraft from "./reviewDraft.ts";
import editorSession from "./editorSession.ts";
import batchStageSummary from "./batchStageSummary.ts";
export default {...messages, presentation, recovery, dialogueAndChanges, historyAndCurve, reviewDraft, editorSession, batchStageSummary} as const;
