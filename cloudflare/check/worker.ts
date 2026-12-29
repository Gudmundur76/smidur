/** Only for the automatic checks: gives the server's own tests real Durable Objects, one for each path, to keep data in. */
import { Database } from "../src/database";

export { Database };

export default {
  fetch: (request, env) => env.DATABASE.getByName(new URL(request.url).pathname).fetch(request),
} satisfies ExportedHandler<{ DATABASE: DurableObjectNamespace<Database> }>;
