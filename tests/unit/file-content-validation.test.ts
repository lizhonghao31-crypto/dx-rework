import sharp from "sharp";
import { appendKnownJpegTrailer, syntheticJpeg as jpeg } from "../fixtures/jpeg-known-trailer.js";
import { describe, expect, it } from "vitest";

import {
  InvalidStoredFileError,
  validateStoredFileContent,
} from "../../apps/api/src/tools/file-content-validation.js";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const webp = Buffer.from(
  "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoBAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=",
  "base64",
);

describe("stored file content validation", () => {
  it.each([
    ["JPEG", jpeg, "image/jpeg"],
    ["PNG", png, "image/png"],
    ["WebP", webp, "image/webp"],
    ["PDF", Buffer.from("%PDF-1.4\n%%EOF\n"), "application/pdf"],
  ])("accepts structurally valid %s bytes", async (_name, content, mimeType) => {
    await expect(validateStoredFileContent(content, mimeType)).resolves.toBeUndefined();
  });

  it.each([
    ["image/jpeg"],
    ["image/png"],
    ["image/webp"],
    ["application/pdf"],
  ])("rejects a text payload declared as %s", async (mimeType) => {
    await expect(validateStoredFileContent(
      Buffer.from("not the declared file type"),
      mimeType,
    )).rejects.toBeInstanceOf(InvalidStoredFileError);
  });

  it("rejects a PNG whose body no longer matches its chunk CRC", async () => {
    const corrupted = Buffer.from(png);
    corrupted[corrupted.length - 16] ^= 0xff;
    await expect(validateStoredFileContent(corrupted, "image/png"))
      .rejects.toBeInstanceOf(InvalidStoredFileError);
  });

  it("rejects content appended after a JPEG end marker", async () => {
    await expect(validateStoredFileContent(
      Buffer.concat([jpeg, Buffer.from("extra")]),
      "image/jpeg",
    )).rejects.toBeInstanceOf(InvalidStoredFileError);
  });
});

it("accepts a 48 MP phone JPEG but rejects oversized JPEG decoder surfaces", async () => {
  const photo = Buffer.from(jpeg); photo.writeUInt16BE(6000, 7); photo.writeUInt16BE(8000, 9);
  await expect(validateStoredFileContent(photo, "image/jpeg")).resolves.toBeUndefined();
  photo.writeUInt16BE(65535, 7); photo.writeUInt16BE(65535, 9);
  await expect(validateStoredFileContent(photo, "image/jpeg")).rejects.toBeInstanceOf(InvalidStoredFileError);
});
it("rejects oversized VP8, VP8L and VP8X dimensions before decoding", async () => {
  const oversized = Buffer.from(webp); oversized.writeUInt16LE(16383, 26); oversized.writeUInt16LE(16383, 28);
  await expect(validateStoredFileContent(oversized, "image/webp")).rejects.toBeInstanceOf(InvalidStoredFileError);
  const chunk = (type: string, data: Buffer) => { const header = Buffer.alloc(8); header.write(type); header.writeUInt32LE(data.length, 4); return Buffer.concat([header, data, ...(data.length % 2 ? [Buffer.from([0])] : [])]); };
  const riff = (chunks: Buffer[]) => { const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]); const header = Buffer.alloc(8); header.write("RIFF"); header.writeUInt32LE(body.length, 4); return Buffer.concat([header, body]); };
  const lossless = Buffer.alloc(5); lossless[0] = 0x2f; lossless.writeUInt32LE((16383 | (16383 << 14)) >>> 0, 1);
  await expect(validateStoredFileContent(riff([chunk("VP8L", lossless)]), "image/webp")).rejects.toBeInstanceOf(InvalidStoredFileError);
  const extended = Buffer.alloc(10); extended.writeUIntLE(65535, 4, 3); extended.writeUIntLE(65535, 7, 3);
  await expect(validateStoredFileContent(riff([chunk("VP8X", extended), webp.subarray(12)]), "image/webp")).rejects.toBeInstanceOf(InvalidStoredFileError);
});

describe("identified JPEG trailer", () => {
  it("accepts actual progressive and sequential JPEGs with another image's matching trailer", async () => {
    for (const progressive of [false, true]) {
      const photo = await sharp({ create: { width: 13, height: 11, channels: 3, background: "#c0ffee" } })
        .jpeg({ progressive }).toBuffer();
      await expect(validateStoredFileContent(appendKnownJpegTrailer(photo), "image/jpeg")).resolves.toBeUndefined();
    }
  });

  it("identifies segments by length and interprets stuffed bytes and restart markers in scan data", async () => {
    const app = Buffer.from([0xff, 0xe1, 0, 7, 0xe1, 0xff, 0xd9, 0xff, 0]);
    const entropy = Buffer.from([0xff, 0, 0xd9, 0xff, 0xd0, 0x19]);
    const image = Buffer.concat([jpeg.subarray(0, 2), app, jpeg.subarray(2, -2), entropy, jpeg.subarray(-2)]);
    await expect(validateStoredFileContent(appendKnownJpegTrailer(image), "image/jpeg")).resolves.toBeUndefined();
  });

  it("rejects incorrect header, size, digest and MIME", async () => {
    const withTrailer = appendKnownJpegTrailer(jpeg);
    const header = Buffer.from(withTrailer); header[jpeg.length] ^= 0xff;
    const md5 = Buffer.from(withTrailer); md5[md5.length - 1] ^= 0xff;
    for (const candidate of [header, md5, withTrailer.subarray(0, -1), Buffer.concat([withTrailer, Buffer.from([0])])]) {
      await expect(validateStoredFileContent(candidate, "image/jpeg")).rejects.toBeInstanceOf(InvalidStoredFileError);
    }
    await expect(validateStoredFileContent(withTrailer, "image/png")).rejects.toBeInstanceOf(InvalidStoredFileError);
  });

  it("rejects structural damage even if the footer has the correct digest", async () => {
    const fakeEoi = Buffer.concat([jpeg, Buffer.from([0, 0xff, 0xd9])]);
    const truncated = jpeg.subarray(0, -1);
    const oversized = Buffer.from(jpeg); oversized.writeUInt16BE(16384, 7); oversized.writeUInt16BE(16384, 9);
    const malformedSegment = Buffer.concat([jpeg.subarray(0, -2), Buffer.from([0xff, 0xe0, 0, 9, 0xff, 0xd9])]);
    const missingScanData = Buffer.concat([jpeg.subarray(0, -3), jpeg.subarray(-2)]);
    for (const bad of [fakeEoi, truncated, oversized, malformedSegment, missingScanData]) {
      await expect(validateStoredFileContent(appendKnownJpegTrailer(bad), "image/jpeg")).rejects.toBeInstanceOf(InvalidStoredFileError);
    }
  });
});
