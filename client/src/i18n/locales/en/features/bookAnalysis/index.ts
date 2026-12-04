import completion from "./completion.ts";
import messages from "./messages.ts";
import presentation from "./presentation.ts";
export default {...messages, display: completion, presentation} as const;
