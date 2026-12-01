import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Http } from "./release-announce.ts";
import { exchangeXGrant, saveXGrant, X_ACCOUNT, X_API, X_SCOPES, type XClient } from "./x-announcement-auth.ts";

const LOOPBACK = "127.0.0.1";
const PORT = 8765;

export async function connectX(client: XClient, deps: {
  http: Http;
  showConsent: (url: string) => void;
  save: (refresh: string) => boolean;
}, port = PORT): Promise<void> {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  let redirect = "";
  let accepted = false;
  const server = createServer();
  try {
    await new Promise<void>((ready, fail) => {
      server.once("error", fail);
      server.listen(port, LOOPBACK, ready);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Could not start the X callback listener.");
    redirect = `http://${LOOPBACK}:${address.port}/callback`;
    const authorize = new URL("https://x.com/i/oauth2/authorize");
    authorize.search = new URLSearchParams({ response_type: "code", client_id: client.id, redirect_uri: redirect,
      scope: X_SCOPES, state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((done, fail) => {
        deadline = setTimeout(() => fail(new Error("No X consent callback arrived within five minutes.")), 5 * 60_000);
        server.on("request", async (req, res) => {
          const send = (status: number, text: string) => {
            res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
            res.end(text);
          };
          const url = new URL(`http://${LOOPBACK}:${address.port}${req.url?.startsWith("/") ? req.url : "/"}`);
          const supplied = Buffer.from(url.searchParams.get("state") ?? "");
          if (accepted || req.method !== "GET" || req.headers.host !== `${LOOPBACK}:${address.port}` ||
            url.pathname !== "/callback" || supplied.length !== state.length || !timingSafeEqual(supplied, Buffer.from(state))) {
            send(400, "This is not the pending X consent callback.");
            return;
          }
          accepted = true;
          clearTimeout(deadline);
          try {
            const code = url.searchParams.get("code");
            if (!code) throw new Error("X consent did not return a code.");
            const grant = await exchangeXGrant(deps.http, client, {
              grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier,
            });
            if (!grant) throw new Error("X did not exchange the consent code. Start again; the code can only be used once.");
            const me = await deps.http(`${X_API}/2/users/me`, {
              headers: { authorization: `Bearer ${grant.access_token}` }, redirect: "error", signal: AbortSignal.timeout(20_000),
            }).catch(() => null);
            const profile = (me?.ok ? await me.json().catch(() => null) : null) as { data?: { username?: unknown } } | null;
            const username = profile?.data?.username;
            if (typeof username !== "string" || username.toLowerCase() !== X_ACCOUNT)
              throw new Error(`X did not confirm @${X_ACCOUNT}. No grant was saved.`);
            if (!deps.save(grant.refresh_token)) throw new Error("The X grant could not be saved. Check the GitHub environment writer and reconnect.");
            send(200, `Connected @${X_ACCOUNT}. You can close this tab. Nothing posted.`);
            done();
          } catch (error) {
            send(502, "X connection did not finish. See the helper's terminal. Nothing posted.");
            fail(error);
          }
        });
        deps.showConsent(authorize.href);
      });
    } finally {
      clearTimeout(deadline);
    }
  } finally {
    server.close();
    server.closeIdleConnections();
  }
}

async function main(): Promise<void> {
  const { INFINITARY_X_CLIENT_ID: id, INFINITARY_X_CLIENT_SECRET: secret, INFINITARY_X_GRANT_WRITER: writer } = process.env;
  if (!id || !secret || !writer) throw new Error("Provide INFINITARY_X_CLIENT_ID, INFINITARY_X_CLIENT_SECRET and INFINITARY_X_GRANT_WRITER in the helper's environment.");
  const source = JSON.parse(readFileSync(new URL("../packaging/release-source.json", import.meta.url), "utf8")) as { repository: string };
  await connectX({ id, secret }, {
    http: fetch,
    showConsent: (url) => console.log(`Open this URL on this computer and sign in as @${X_ACCOUNT}:\n${url}`),
    save: (refresh) => saveXGrant(source.repository, writer, refresh),
  });
  console.log(`Connected @${X_ACCOUNT} and saved its refresh token. Nothing posted.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "The X connection did not finish.");
    process.exitCode = 1;
  }
}
