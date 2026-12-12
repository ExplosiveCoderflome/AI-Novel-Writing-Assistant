import messages from "./messages.ts";
import presentation from "./presentation.ts";
import recovery from "./recovery.ts";
import historyAndCurve from "./historyAndCurve.ts";
export default {...messages, presentation, recovery, historyAndCurve} as const;
