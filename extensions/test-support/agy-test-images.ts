// Image bytes for the #pi-21.13 tests. Nothing here is a real photo: a PNG is solid or random pixels, and a JPEG carries only the header a reader of its size needs.
import { createHash, randomFillSync } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

const chunk = (type: string, body: Buffer) => {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(body.length, 0);
	head.write(type, 4, "latin1");
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
	return Buffer.concat([head, body, crc]);
};
/** A decodable 8-bit RGB PNG. `random` fills the pixels with random bytes, so it does not compress: about 3 bytes a pixel, which is how a test makes an image of a chosen size. */
export function pngBytes(width: number, height: number, random = false): Buffer {
	const stride = width * 3 + 1, raw = Buffer.alloc(stride * height);
	if (random) { randomFillSync(raw); for (let y = 0; y < height; y++) raw[y * stride] = 0; }
	else raw.fill(0x7f);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: random ? 0 : 6 })), chunk("IEND", Buffer.alloc(0))]);
}
/** Only the start of a JPEG (SOI, one SOF0 frame header, EOI): enough for something that reads its width and height, not an image any decoder shows. */
export function jpegBytes(width: number, height: number): Buffer {
	return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
}
/** `bytes` bytes that decode from base64 to exactly that many, as a string a test can hand over as an image's `data`. */
export const base64Of = (bytes: number) => Buffer.alloc(bytes, 0x41).toString("base64");
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
