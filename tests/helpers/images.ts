import { crc32, deflateSync } from "node:zlib";

/** Real picture bytes, so a test passes the content check the app makes on every picture it keeps. */
export const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
export const JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

export const pngImage = { mimeType: "image/png" as const, data: PNG_BASE64 };
export const jpegImage = { mimeType: "image/jpeg" as const, data: JPEG_BASE64 };

/**
 * A lossy WebP's container and key-frame header stating `width` by
 * `height`, padded to at least `bytes` long: what the app's header reader
 * checks (src/core/pictureFormat.ts), with no pixels to decode. For tests
 * that read a picture's size, never for one that draws it.
 */
export function webpBytes(width: number, height: number, bytes = 0): Buffer {
  const frame = Buffer.from([0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a, 0, 0, 0, 0]);
  frame.writeUInt16LE(width, 6);
  frame.writeUInt16LE(height, 8);
  const data = Buffer.concat([frame, Buffer.alloc(Math.max(0, bytes - 30))]);
  const padded = data.length % 2 ? Buffer.concat([data, Buffer.alloc(1)]) : data;
  const head = Buffer.alloc(20);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(12 + padded.length, 4);
  head.write("WEBP", 8, "ascii");
  head.write("VP8 ", 12, "ascii");
  head.writeUInt32LE(data.length, 16);
  return Buffer.concat([head, padded]);
}

/**
 * A real one-pixel PNG of one colour: each colour is a different picture
 * with its own digest, for tests that count a set of pictures the app keeps
 * once each by digest.
 */
export function solidPng(red: number, green: number, blue: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  // Width 1, height 1, 8-bit depth, truecolour, no interlace.
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, red, green, blue]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return { mimeType: "image/png" as const, data: png.toString("base64") };
}
