import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const lenBytes = Buffer.alloc(4);
  lenBytes.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBytes, typeBytes, data, crcBytes]);
}

export function createValidPngBuffer({ width = 32, height = 32, rgba = [248, 250, 252, 255] } = {}) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const rowStride = 1 + width * 4;
  const raw = Buffer.alloc(rowStride * height);
  const [r, g, b, a] = rgba;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5,242,880 bytes

export function createSizedPngBuffer(targetBytes) {
  const base = createValidPngBuffer({ width: 16, height: 16, rgba: [209, 122, 95, 255] });
  if (targetBytes <= base.length) return base;
  // Insert valid PNG ancillary tEXt chunk before IEND so the entire buffer is a valid PNG of exact size.
  const iendLen = 12; // 4 len + 4 'IEND' + 4 crc
  const prefix = base.subarray(0, base.length - iendLen);
  const iend = base.subarray(base.length - iendLen);
  const neededChunkTotal = targetBytes - base.length;
  if (neededChunkTotal < 12) {
    throw new Error(`Cannot pad PNG by ${neededChunkTotal} bytes (< 12-byte chunk overhead)`);
  }
  const dataLen = neededChunkTotal - 12;
  const textPayload = Buffer.alloc(dataLen, 0x41);
  if (dataLen >= 4) {
    textPayload.write("pad\0", 0, "ascii");
  }
  return Buffer.concat([prefix, makeChunk("tEXt", textPayload), iend]);
}

export function createOversizedPngBuffer() {
  return createSizedPngBuffer(MAX_IMAGE_BYTES + 1); // 5,242,881 bytes
}

export function createBoundaryValidPngBuffer() {
  return createSizedPngBuffer(MAX_IMAGE_BYTES); // 5,242,880 bytes
}

export function createFakeExePngBuffer() {
  return Buffer.concat([
    Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
    Buffer.from("PE_SPOOFED_AS_PNG_PAYLOAD", "ascii"),
  ]);
}

export function createPayloadExeBuffer() {
  return Buffer.concat([
    Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
    Buffer.from("This program cannot be run in DOS mode.", "ascii"),
  ]);
}

export function createMaliciousSvgBuffer() {
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" onload="window.__xss=1"><script>alert(1)</script><rect width="120" height="120" fill="#d17a5f"/></svg>',
    "utf8",
  );
}

export function ensureStandardPngAssets() {
  const dir = dirname(fileURLToPath(import.meta.url));
  const brightPath = join(dir, "bright-bg.png");
  const darkPath = join(dir, "dark-bg.png");
  writeFileSync(brightPath, createValidPngBuffer({ width: 64, height: 64, rgba: [248, 250, 252, 255] }));
  writeFileSync(darkPath, createValidPngBuffer({ width: 64, height: 64, rgba: [18, 20, 23, 255] }));
  return { brightPath, darkPath };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = ensureStandardPngAssets();
  console.log(JSON.stringify(paths));
}
