import { execFileSync } from "node:child_process";
import type { Http } from "./release-announce.ts";

export const X_API = "https://api.x.com";
export const X_ACCOUNT = "getinfinitary";
export const X_SCOPES = "tweet.read tweet.write users.read media.write offline.access";
export const RECONNECT = "node scripts/x-connect.ts";
const TOKEN_NAME = "INFINITARY_X_REFRESH_TOKEN";

export type XClient = { id: string; secret: string };
export type XGrant = { access_token: string; refresh_token: string };

export async function exchangeXGrant(http: Http, client: XClient, params: Record<string, string>): Promise<XGrant | null> {
  try {
    const answer = await http(`${X_API}/2/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(params),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!answer.ok) return null;
    const grant = (await answer.json()) as Partial<XGrant>;
    return typeof grant.access_token === "string" && grant.access_token &&
      typeof grant.refresh_token === "string" && grant.refresh_token
      ? { access_token: grant.access_token, refresh_token: grant.refresh_token }
      : null;
  } catch {
    // A lost refresh response may have consumed the old grant; only reconnect can recover it.
    return null;
  }
}

export function saveXGrant(repository: string, writer: string, refresh: string): boolean {
  try {
    execFileSync("gh", ["secret", "set", TOKEN_NAME, "--repo", `github.com/${repository}`, "--env", "release-announcement"], {
      input: refresh,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GH_TOKEN: writer,
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
      },
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 25_000,
    });
    return true;
  } catch {
    return false;
  }
}
