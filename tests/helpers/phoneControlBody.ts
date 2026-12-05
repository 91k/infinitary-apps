import type { IncomingMessage } from "node:http";

/** A control request's small JSON body, or "" when it sent none. */
export async function controlBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) {
    body += chunk.toString();
    if (body.length > 1024) throw new Error("A control request is too large");
  }
  return body;
}
