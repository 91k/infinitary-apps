import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignInStep } from "./SignInStep";

// INF-8661's plan, part 5: the home's sign-in step loses nothing it showed.
// Claude's own sign-in here sends its page and a box for the code that page
// shows in one go; the page's link is the only way back to a closed tab.

const noop = () => {};

describe("this computer's sign-in that sends a page and a paste box together", () => {
  it("keeps the provider's words, Open the sign-in page and Claude's own-subscription line above the box", () => {
    const html = renderToStaticMarkup(
      <SignInStep
        flow={{
          key: "claude:p1",
          providerId: "anthropic-claude",
          notice: {
            providerId: "anthropic-claude",
            kind: "auth_url",
            message: "Open this page in your browser to sign in to Claude.",
            url: "https://claude.ai/oauth/authorize?code=true",
          },
          prompt: {
            promptId: "p1",
            providerId: "anthropic-claude",
            kind: "manual_code",
            message: "Paste the code the page shows",
          },
        }}
        providerName="Claude"
        onAnswer={noop}
        onCancel={noop}
      />,
    );
    const words = html.indexOf("Open this page in your browser to sign in to Claude.");
    const box = html.indexOf("Paste the code the page shows");
    expect(words).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(words);
    expect(html).toContain("Open the sign-in page");
    expect(html).toContain("Each Claude account must be your own subscription.");
  });
});
