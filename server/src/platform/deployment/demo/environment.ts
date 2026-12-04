import {isDemoSandbox, validateDemoEnvironment} from "./config";

// Sandboxes receive a complete environment from their supervisor before the first database import.
if (isDemoSandbox()) validateDemoEnvironment();
else require("dotenv/config");
