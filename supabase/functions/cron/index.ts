import { runtime } from "../_shared/runtime.ts";
import { handleCron } from "./handler.ts";

Deno.serve((req) => handleCron(runtime(), req));
