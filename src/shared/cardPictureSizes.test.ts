import { describe, expect, it } from "vitest";
import { withPictureSizes } from "./cardPictureSizes";
import { cardPictureUrl } from "./cardPictures";

// INF-7602: a picture without a declared size drew as an empty line until its
// bytes came over a joined window's connection, then grew the body.
const shot = { id: `t1-${"a".repeat(32)}`, width: 2560, height: 1600 };
const other = { id: `t1-${"b".repeat(32)}`, width: 1206, height: 2622 };
const src = (id: string) => cardPictureUrl(id, "png");

describe("a body's verified pictures with their sizes", () => {
  it("gives each verified picture the size the host read from its file", () => {
    const body = `<p>Before</p><figure class="inf-pictures"><img src="${src(shot.id)}" alt="A"><IMG alt="B" src="${src(other.id)}"></figure>`;
    expect(withPictureSizes(body, [shot, other])).toBe(
      `<p>Before</p><figure class="inf-pictures"><img width="2560" height="1600" src="${src(shot.id)}" alt="A"><IMG width="1206" height="2622" alt="B" src="${src(other.id)}"></figure>`,
    );
  });

  it("keeps a size the author gave, and leaves pictures the host did not verify as they are", () => {
    const body = [
      `<img src="${src(shot.id)}" alt="A" width="300">`,
      `<img src="${src(other.id)}" alt="B">`,
      `<img src="data:image/png;base64,iVBORw0KGgo=" alt="C">`,
    ].join("");
    expect(withPictureSizes(body, [shot])).toBe(body);
    expect(withPictureSizes(body, undefined)).toBe(body);
  });
});
