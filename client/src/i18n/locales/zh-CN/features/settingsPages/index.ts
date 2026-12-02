import modelManagement from "./modelManagement.ts";
import completion from "./completion.ts";
import messages from "./messages.ts";
export default {...messages, completion, modelManagement} as const;
