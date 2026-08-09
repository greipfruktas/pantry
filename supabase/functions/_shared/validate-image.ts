import { decode as decodePng } from 'fast-png';
import { decode as decodeJpeg } from 'jpeg-js';

import type { VisionImageMimeType } from './providers/vision.ts';

const MAX_IMAGE_DIMENSION = 4_096;
const MAX_IMAGE_PIXELS = 8_000_000;
const MAX_JPEG_MEMORY_MB = 64;
const MAX_PNG_CHUNKS = 1_024;
const MAX_PNG_INFLATED_BYTES = 32 * 1_024 * 1_024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_REJECTED_CHUNKS = new Set(['acTL', 'fcTL', 'fdAT', 'iCCP', 'iTXt', 'zTXt']);
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

export interface DecodedImageDimensions {
  height: number;
  width: number;
}

export class InvalidImageContentError extends Error {
  constructor() {
    super('Image content is invalid or exceeds decode limits');
    this.name = 'InvalidImageContentError';
  }
}

function fail(): never {
  throw new InvalidImageContentError();
}

function readUint16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.byteLength) fail();
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUint32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.byteLength) fail();
  return (
    bytes[offset] * 0x1_00_00_00 +
    bytes[offset + 1] * 0x1_00_00 +
    bytes[offset + 2] * 0x1_00 +
    bytes[offset + 3]
  );
}

function validateDimensions(width: number, height: number): DecodedImageDimensions {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    fail();
  }
  return { height, width };
}

function jpegDimensions(bytes: Uint8Array): DecodedImageDimensions {
  if (
    bytes.byteLength < 4 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8
  ) {
    fail();
  }

  let offset = 2;
  let dimensions: DecodedImageDimensions | undefined;
  let entropyEncoded = false;
  while (offset < bytes.byteLength) {
    if (entropyEncoded) {
      let foundMarker = false;
      while (offset < bytes.byteLength) {
        if (bytes[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const markerOffset = offset;
        while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
        if (offset >= bytes.byteLength) fail();
        const marker = bytes[offset];
        if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 1;
          continue;
        }
        offset = markerOffset;
        foundMarker = true;
        break;
      }
      if (!foundMarker) fail();
      entropyEncoded = false;
    }

    if (bytes[offset] !== 0xff) fail();
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.byteLength) fail();
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0x00) fail();
    if (marker === 0xd9) {
      if (!dimensions || offset !== bytes.byteLength) fail();
      return dimensions;
    }
    if (marker === 0xd8) fail();
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    const segmentLength = readUint16(bytes, offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) fail();
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 8 || dimensions) fail();
      dimensions = validateDimensions(
        readUint16(bytes, offset + 5),
        readUint16(bytes, offset + 3),
      );
    }
    offset += segmentLength;
    if (marker === 0xda) entropyEncoded = true;
  }
  return fail();
}

interface PngPreflight extends DecodedImageDimensions {
  expectedInflatedBytes: number;
  idatChunks: Uint8Array[];
}

function pngChannels(bitDepth: number, colorType: number): number {
  const validDepths: Record<number, readonly number[]> = {
    0: [1, 2, 4, 8, 16],
    2: [8, 16],
    3: [1, 2, 4, 8],
    4: [8, 16],
    6: [8, 16],
  };
  if (!validDepths[colorType]?.includes(bitDepth)) fail();
  if (colorType === 2) return 3;
  if (colorType === 4) return 2;
  if (colorType === 6) return 4;
  return 1;
}

function passSize(size: number, start: number, step: number): number {
  return size <= start ? 0 : Math.ceil((size - start) / step);
}

function filteredBytes(width: number, height: number, bitsPerPixel: number): number {
  if (width === 0 || height === 0) return 0;
  return height * (1 + Math.ceil(width * bitsPerPixel / 8));
}

function expectedPngInflatedBytes(
  width: number,
  height: number,
  bitsPerPixel: number,
  interlace: number,
): number {
  if (interlace === 0) return filteredBytes(width, height, bitsPerPixel);
  const passes = [
    [0, 0, 8, 8],
    [4, 0, 8, 8],
    [0, 4, 4, 8],
    [2, 0, 4, 4],
    [0, 2, 2, 4],
    [1, 0, 2, 2],
    [0, 1, 1, 2],
  ] as const;
  return passes.reduce((size, [startX, startY, stepX, stepY]) => size + filteredBytes(
    passSize(width, startX, stepX),
    passSize(height, startY, stepY),
    bitsPerPixel,
  ), 0);
}

function pngChunkType(bytes: Uint8Array, offset: number): string {
  const typeBytes = bytes.subarray(offset, offset + 4);
  if (
    typeBytes.byteLength !== 4 ||
    !typeBytes.every((value) => (
      (value >= 0x41 && value <= 0x5a) || (value >= 0x61 && value <= 0x7a)
    )) ||
    (typeBytes[2] & 0x20) !== 0
  ) {
    fail();
  }
  return String.fromCharCode(...typeBytes);
}

function pngPreflight(bytes: Uint8Array): PngPreflight {
  if (
    bytes.byteLength < 45 ||
    !PNG_SIGNATURE.every((value, index) => bytes[index] === value)
  ) {
    fail();
  }

  let chunkCount = 0;
  let dimensions: DecodedImageDimensions | undefined;
  let expectedInflatedBytes: number | undefined;
  let idatEnded = false;
  const idatChunks: Uint8Array[] = [];
  let offset = PNG_SIGNATURE.length;

  while (offset < bytes.byteLength) {
    chunkCount += 1;
    if (chunkCount > MAX_PNG_CHUNKS || offset + 12 > bytes.byteLength) fail();
    const length = readUint32(bytes, offset);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    if (length > bytes.byteLength - dataOffset - 4) fail();
    const chunkEnd = dataOffset + length + 4;
    const type = pngChunkType(bytes, typeOffset);

    if (chunkCount === 1) {
      if (type !== 'IHDR' || length !== 13) fail();
      dimensions = validateDimensions(
        readUint32(bytes, dataOffset),
        readUint32(bytes, dataOffset + 4),
      );
      const bitDepth = bytes[dataOffset + 8];
      const colorType = bytes[dataOffset + 9];
      const channels = pngChannels(bitDepth, colorType);
      const compression = bytes[dataOffset + 10];
      const filter = bytes[dataOffset + 11];
      const interlace = bytes[dataOffset + 12];
      if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) fail();
      expectedInflatedBytes = expectedPngInflatedBytes(
        dimensions.width,
        dimensions.height,
        bitDepth * channels,
        interlace,
      );
      if (
        expectedInflatedBytes <= 0 ||
        expectedInflatedBytes > MAX_PNG_INFLATED_BYTES
      ) {
        fail();
      }
    } else if (type === 'IHDR') {
      fail();
    }

    if (PNG_REJECTED_CHUNKS.has(type)) fail();
    if (type === 'PLTE' && (length === 0 || length > 768 || length % 3 !== 0)) fail();
    if (type === 'IDAT') {
      if (!dimensions || idatEnded) fail();
      idatChunks.push(bytes.subarray(dataOffset, dataOffset + length));
    } else if (idatChunks.length > 0 && type !== 'IEND') {
      idatEnded = true;
    }

    const knownCritical = type === 'IHDR' || type === 'PLTE' || type === 'IDAT' || type === 'IEND';
    if ((bytes[typeOffset] & 0x20) === 0 && !knownCritical) fail();
    if (type === 'IEND') {
      if (
        length !== 0 ||
        chunkEnd !== bytes.byteLength ||
        !dimensions ||
        expectedInflatedBytes === undefined ||
        idatChunks.length === 0
      ) {
        fail();
      }
      return { ...dimensions, expectedInflatedBytes, idatChunks };
    }
    offset = chunkEnd;
  }
  return fail();
}

function abortError(): DOMException {
  return new DOMException('Image validation aborted', 'AbortError');
}

async function validatePngInflation(
  chunks: readonly Uint8Array[],
  expectedBytes: number,
  signal?: AbortSignal,
): Promise<void> {
  let chunkIndex = 0;
  const compressed = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[chunkIndex];
      if (!chunk) {
        controller.close();
        return;
      }
      chunkIndex += 1;
      controller.enqueue(chunk);
    },
  });
  const decompressor = new DecompressionStream('deflate') as unknown as {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
  };
  const reader = compressed
    .pipeThrough(decompressor)
    .getReader();
  const stop = () => void reader.cancel(abortError()).catch(() => undefined);
  let inflatedBytes = 0;
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (signal?.aborted) throw abortError();
    while (true) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw abortError();
      if (done) break;
      inflatedBytes += value.byteLength;
      if (inflatedBytes > expectedBytes) {
        await reader.cancel(new InvalidImageContentError());
        fail();
      }
    }
  } catch (error) {
    if (error instanceof InvalidImageContentError) throw error;
    if (signal?.aborted) throw abortError();
    fail();
  } finally {
    signal?.removeEventListener('abort', stop);
    reader.releaseLock();
  }
  if (inflatedBytes !== expectedBytes) fail();
}

function validateJpeg(bytes: Uint8Array): DecodedImageDimensions {
  const dimensions = jpegDimensions(bytes);
  try {
    const decoded = decodeJpeg(bytes, {
      formatAsRGBA: false,
      maxMemoryUsageInMB: MAX_JPEG_MEMORY_MB,
      maxResolutionInMP: MAX_IMAGE_PIXELS / 1_000_000,
      tolerantDecoding: false,
      useTArray: true,
    });
    if (
      decoded.width !== dimensions.width ||
      decoded.height !== dimensions.height ||
      decoded.data.byteLength === 0
    ) {
      fail();
    }
    return dimensions;
  } catch (error) {
    if (error instanceof InvalidImageContentError) throw error;
    return fail();
  }
}

async function validatePng(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<DecodedImageDimensions> {
  const preflight = pngPreflight(bytes);
  await validatePngInflation(preflight.idatChunks, preflight.expectedInflatedBytes, signal);
  if (signal?.aborted) throw abortError();
  try {
    const decoded = decodePng(bytes, { checkCrc: true });
    if (
      decoded.width !== preflight.width ||
      decoded.height !== preflight.height ||
      decoded.data.byteLength === 0
    ) {
      fail();
    }
    return { height: preflight.height, width: preflight.width };
  } catch (error) {
    if (error instanceof InvalidImageContentError) throw error;
    return fail();
  }
}

export async function validateDecodedImage(
  bytes: Uint8Array,
  mimeType: VisionImageMimeType,
  signal?: AbortSignal,
): Promise<DecodedImageDimensions> {
  return mimeType === 'image/jpeg' ? validateJpeg(bytes) : await validatePng(bytes, signal);
}
