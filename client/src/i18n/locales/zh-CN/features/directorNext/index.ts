import messages from "./messages.ts";
import presentation from "./presentation.ts";
import recovery from "./recovery.ts";
import dialogueAndChanges from "./dialogueAndChanges.ts";
export default {...messages, presentation, recovery, dialogueAndChanges} as const;
