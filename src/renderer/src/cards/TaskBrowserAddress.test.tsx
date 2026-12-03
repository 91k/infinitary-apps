// The task browser's address field (docs/task-browser.md, "Typing an
// address"), from the captain's approved address bar: the host in mono with
// the rest quieter, what the crewmate did after it, read-only with its reason
// while the crewmate drives, and open to typing while the captain holds the page.
import { ElementType, parseDocument } from "htmlparser2";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { addressRest, TaskBrowserAddress } from "./TaskBrowserAddress";

type Node = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
};

function all(html: string, match: (node: Node) => boolean): Node[] {
  const found: Node[] = [];
  const walk = (node: Node) => {
    if (node.type === ElementType.Tag && match(node)) found.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(parseDocument(html) as unknown as Node);
  return found;
}
function textOf(node: Node | undefined): string {
  if (!node) return "";
  if (node.type === ElementType.Text) return node.data ?? "";
  return (node.children ?? []).map(textOf).join("");
}

const URL_SHOWN = "https://mail.example.com/inbox/42?view=all";

function field(props: { typable: boolean; readOnlyWhy?: string; did?: string }) {
  const html = renderToStaticMarkup(
    <TaskBrowserAddress
      taskId="t1"
      url={URL_SHOWN}
      site="mail.example.com"
      page={() => null}
      onRefusal={() => {}}
      {...props}
    />,
  );
  const wrapper = all(html, (node) => node.attribs?.["data-browser-address"] !== undefined)[0];
  const input = all(html, (node) => node.name === "input")[0];
  const site = all(html, (node) => node.attribs?.["data-browser-site"] !== undefined)[0];
  const did = all(html, (node) => node.attribs?.["data-browser-did"] !== undefined)[0];
  return { html, wrapper, input, site, did };
}

describe("the task browser's address field", () => {
  it("draws the host alone, then the rest of the address, then what the crewmate did", () => {
    const { site, did, wrapper } = field({ typable: false, did: "clicked Sign in" });
    expect(textOf(site)).toBe("mail.example.com");
    expect(textOf(wrapper)).toBe("mail.example.com/inbox/42?view=all· clicked Sign in");
    expect(textOf(did)).toBe("· clicked Sign in");
  });

  it("is read-only with its reason while the crewmate drives", () => {
    const { input, wrapper } = field({ typable: false, readOnlyWhy: "the crewmate is driving" });
    expect(wrapper?.attribs?.["data-browser-address-state"]).toBe("read-only");
    expect(input?.attribs).toHaveProperty("readonly");
    expect(input?.attribs?.["aria-label"]).toBe("Address");
    expect(input?.attribs?.["aria-description"]).toBe("the crewmate is driving");
    expect(input?.attribs?.value).toBe(URL_SHOWN);
  });

  // Review: what the crewmate did sits in a drawing screen readers skip, so the field says it too.
  it("tells a screen reader what the crewmate did, then why the field is read-only", () => {
    const { input } = field({
      typable: false,
      did: "clicked Sign in",
      readOnlyWhy: "the crewmate is driving",
    });
    expect(input?.attribs?.["aria-description"]).toBe("clicked Sign in. the crewmate is driving");
    expect(field({ typable: true })?.input?.attribs).not.toHaveProperty("aria-description");
  });

  it("takes typing while the captain holds the page", () => {
    const { input, wrapper } = field({ typable: true });
    expect(wrapper?.attribs?.["data-browser-address-state"]).toBe("yours");
    expect(input?.attribs).not.toHaveProperty("readonly");
    expect(input?.attribs?.value).toBe(URL_SHOWN);
  });

  it("draws nothing after the host for a site's root or an address that is not the web's", () => {
    expect(addressRest("https://example.com/")).toBe("");
    expect(addressRest("https://example.com/a/b?c=d#e")).toBe("/a/b?c=d#e");
    expect(addressRest("about:blank")).toBe("");
    expect(addressRest("not an address")).toBe("");
  });
});
