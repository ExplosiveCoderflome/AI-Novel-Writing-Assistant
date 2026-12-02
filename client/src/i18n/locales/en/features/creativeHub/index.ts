import completion from "./completion.ts";
import messages from "./messages.ts";
export default {...messages, display: completion} as const;
