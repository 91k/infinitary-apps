import { ElementType, parseDocument } from "htmlparser2";
import { CARD_PICTURE_HOST, parseCardPictureFileName } from "./cardPictures";
import type { CardPicture } from "./cards";
import { APP_FRAME_SCHEME } from "./csp";

const PICTURE_PREFIX = `${APP_FRAME_SCHEME}://${CARD_PICTURE_HOST}/`;

type Node = {
  type: string;
  name?: string;
  attribs?: Record<string, string>;
  startIndex?: number | null;
  children?: Node[];
};

/**
 * A body whose verified pictures each declare the size the host read from
 * the file (INF-7602). The frame then keeps each picture's box from its
 * first drawing, so a picture that arrives late over a joined window's
 * connection fills its box instead of growing the body. An `<img>` the
 * author already sized keeps the author's size. Only attributes are added:
 * the rest of the body stays byte for byte as it was.
 */
export function withPictureSizes(
  body: string,
  pictures: readonly Pick<CardPicture, "id" | "width" | "height">[] | undefined,
): string {
  if (!pictures?.length || !body.includes(PICTURE_PREFIX)) return body;
  const sizes = new Map(pictures.map((picture) => [picture.id, picture]));
  const at: { index: number; size: { width: number; height: number } }[] = [];
  const walk = (nodes: Node[]): void => {
    for (const node of nodes) {
      if (node.type !== ElementType.Tag) continue;
      const attribs = node.attribs ?? {};
      const src = attribs.src;
      if (
        node.name?.toLowerCase() === "img" &&
        typeof node.startIndex === "number" &&
        attribs.width === undefined &&
        attribs.height === undefined &&
        src?.startsWith(PICTURE_PREFIX)
      ) {
        const name = src.slice(PICTURE_PREFIX.length);
        const size = parseCardPictureFileName(name) && sizes.get(name.replace(/\.[a-z]+$/, ""));
        if (size) at.push({ index: node.startIndex + "<img".length, size });
      }
      walk(node.children ?? []);
    }
  };
  walk(parseDocument(body, { withStartIndices: true }).children as unknown as Node[]);
  let sized = body;
  for (const { index, size } of at.reverse()) {
    // i18n-exempt: HTML attributes, never words a person reads
    sized = `${sized.slice(0, index)} width="${size.width}" height="${size.height}"${sized.slice(index)}`;
  }
  return sized;
}
