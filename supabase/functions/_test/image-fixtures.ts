import { zlibSync } from 'fflate';

function bytesFromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type FixtureBytes = Uint8Array<ArrayBufferLike>;

function concatBytes(parts: readonly FixtureBytes[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function uint32(value: number): Uint8Array {
  return new Uint8Array([
    value >>> 24,
    value >>> 16,
    value >>> 8,
    value,
  ]);
}

function crc32(bytes: FixtureBytes): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb8_8320 : 0);
    }
  }
  return (crc ^ 0xffff_ffff) >>> 0;
}

function pngChunk(type: string, data: FixtureBytes = new Uint8Array()): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const content = concatBytes([typeBytes, data]);
  return concatBytes([uint32(data.byteLength), content, uint32(crc32(content))]);
}

function testPng(idat: FixtureBytes, ancillary: readonly FixtureBytes[] = []): Uint8Array {
  const ihdr = new Uint8Array([
    0, 0, 0, 1,
    0, 0, 0, 1,
    8,
    6,
    0,
    0,
    0,
  ]);
  return concatBytes([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    ...ancillary,
    pngChunk('IDAT', idat),
    pngChunk('IEND'),
  ]);
}

// Independently encoded, fully decodable 1x1 fixtures. They are literals so decoder
// tests cannot accidentally validate bytes produced by the decoder under test.
export const VALID_JPEG_BYTES = bytesFromBase64(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
);

export const VALID_PNG_BYTES = bytesFromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQYV2NgAAIAAAUAAarVyFEAAAAASUVORK5CYII=',
);

const DECOMPRESSION_BOMB_SOURCE = new Uint8Array(131_072);

// The IHDR declares one RGBA pixel (five filtered bytes), while IDAT expands to 128 KiB.
export const PNG_IDAT_BOMB_BYTES = testPng(zlibSync(DECOMPRESSION_BOMB_SOURCE));

// fast-png inflates iCCP profiles independently of image dimensions; the validator must reject it.
export const PNG_ICCP_BOMB_BYTES = testPng(
  zlibSync(new Uint8Array([0, 0, 0, 0, 0])),
  [pngChunk('iCCP', concatBytes([
    new TextEncoder().encode('fixture-profile'),
    new Uint8Array([0, 0]),
    zlibSync(DECOMPRESSION_BOMB_SOURCE),
  ]))],
);

export function jpegWithDimensions(width: number, height: number): Uint8Array {
  const bytes = VALID_JPEG_BYTES.slice();
  const marker = bytes.findIndex((value, index) => value === 0xff && bytes[index + 1] === 0xc0);
  if (marker < 0) throw new Error('Fixture has no baseline SOF marker');
  bytes[marker + 5] = height >>> 8;
  bytes[marker + 6] = height & 0xff;
  bytes[marker + 7] = width >>> 8;
  bytes[marker + 8] = width & 0xff;
  return bytes;
}
