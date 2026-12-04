import completion from "./completion.ts";
import journey from "./journey.ts";
import messages from "./messages.ts";
export default {...messages, completion, journey} as const;
