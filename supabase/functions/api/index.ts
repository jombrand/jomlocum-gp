import { runtime } from "../_shared/runtime.ts";
import { handleApi } from "./handler.ts";

Deno.serve((req) => handleApi(runtime(), req));
