import { describe, expect, it } from "vitest";
import { wholePartsShown } from "./SaidParts";

// INF-8181's plan, "Whole parts only": widths are the header's 11 px mono,
// 6.6 px a character, as measured with the app's own font; the dot is one
// character and 4 px each side. Room is 142 px at a 300 px rail and 226 px
// at a 384 px rail.
const CHAR = 6.6;
const DOT = CHAR + 8;
const part = (text: string, onRest?: boolean) => ({ width: text.length * CHAR, onRest });

describe("which parts a collapsed header draws whole", () => {
  const zero = part("0 waiting", true);
  const failed = part("1 could not start");
  const working = part("14 working");

  it("draws a start that failed alone at 300 px and with the working count at 384 px", () => {
    expect(wholePartsShown([zero, failed, working], DOT, 142)).toEqual([false, true, false]);
    expect(wholePartsShown([zero, failed, working], DOT, 226)).toEqual([false, true, true]);
  });

  it("fits waiting and working whole at 300 px with the narrower dot", () => {
    expect(wholePartsShown([part("0 waiting"), working], DOT, 142)).toEqual([true, true]);
  });

  it("leaves out every part after the first that does not fit", () => {
    const waiting = part("2 waiting");
    expect(wholePartsShown([waiting, failed, working], DOT, 142)).toEqual([true, false, false]);
    expect(wholePartsShown([waiting, failed, working], DOT, 226)).toEqual([true, true, false]);
    // A shorter part after one left out is left out too: the order holds.
    expect(wholePartsShown([waiting, failed, part("1 new")], DOT, 142)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("draws a lone first part even when it does not fit, for the header to cut", () => {
    expect(wholePartsShown([part("no se pudieron iniciar: 1")], DOT, 142)).toEqual([true]);
  });
});
