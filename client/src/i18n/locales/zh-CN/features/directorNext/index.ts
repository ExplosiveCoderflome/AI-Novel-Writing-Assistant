import messages from "./messages.ts";
import presentation from "./presentation.ts";
import recovery from "./recovery.ts";
import reviewDraft from "./reviewDraft.ts";
export default {...messages, presentation, recovery, reviewDraft} as const;
