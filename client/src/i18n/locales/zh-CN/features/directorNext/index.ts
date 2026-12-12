import messages from "./messages.ts";
import presentation from "./presentation.ts";
import recovery from "./recovery.ts";
import dialogueAndChanges from "./dialogueAndChanges.ts";
import historyAndCurve from "./historyAndCurve.ts";
export default {...messages, presentation, recovery, dialogueAndChanges, historyAndCurve} as const;
