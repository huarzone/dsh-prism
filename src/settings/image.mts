/** 服务端壁纸校验：检查容器边界、图片帧与尺寸；像素解码由浏览器在上传前完成。 */
import { crc32 } from 'node:zlib';

import { LIMITS, sniffImage, validDimensions, type ImageType } from './model.cjs';

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tag = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));

function png(bytes: Uint8Array) {
  const data = view(bytes);
  let compressed = 0;
  let palette = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = data.getUint32(offset);
    const name = tag(bytes, offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== data.getUint32(end)) return false;
    if (offset === 8) {
      if (name !== 'IHDR' || size !== 13 || !validDimensions(data.getUint32(start), data.getUint32(start + 4))) return false;
      const depth = bytes[start + 8];
      const color = bytes[start + 9];
      const depths = color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] : [8, 16];
      if (![0, 2, 3, 4, 6].includes(color) || !depths.includes(depth) || data.getUint16(start + 10) || bytes[start + 12] > 1) return false;
    } else if (name === 'PLTE') {
      if (palette || compressed || !size || size % 3 || size > 768) return false;
      palette = true;
    } else if (name === 'IDAT') {
      if (bytes[25] === 3 && !palette) return false;
      compressed += size;
    } else if (name === 'IEND') {
      return compressed > 6 && size === 0 && end + 4 === bytes.length;
    } else if (!(bytes[offset + 4] & 32)) return false; // 未知关键块或重复 IHDR。
    offset = end + 4;
  }
  return false;
}

function jpeg(bytes: Uint8Array) {
  const data = view(bytes);
  let frame = false;
  let scanned = false;
  for (let i = 2; i < bytes.length;) {
    if (bytes[i++] !== 0xff) return false;
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xd9) return scanned && i === bytes.length;
    if (!marker || marker === 0xd8 || i + 2 > bytes.length) return false;
    const size = data.getUint16(i);
    if (size < 2 || i + size > bytes.length) return false;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size < 11 || size !== 8 + 3 * bytes[i + 7] || !validDimensions(data.getUint16(i + 5), data.getUint16(i + 3))) return false;
      frame = true;
    }
    if (marker !== 0xda) {
      i += size;
      continue;
    }
    if (!frame || size < 8 || size !== 6 + 2 * bytes[i + 2]) return false;
    i += size;
    // 扫描数据中的 FF00 是转义字节，FFD0…FFD7 是重启标记，并非下一段的开头。
    const start = i;
    while (i < bytes.length) {
      if (bytes[i] !== 0xff) i++;
      else if (!bytes[i + 1] || (bytes[i + 1] >= 0xd0 && bytes[i + 1] <= 0xd7)) i += 2;
      else break;
    }
    if (i === start) return false;
    scanned = true;
  }
  return false;
}

const little24 = (bytes: Uint8Array, i: number) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16);

function webpChunks(bytes: Uint8Array, width?: number, height?: number) {
  const data = view(bytes);
  const frame = width !== undefined;
  let image = false;
  let animated = false;
  let animationHeader = false;
  for (let i = 0; i < bytes.length;) {
    if (i + 8 > bytes.length) return false;
    const name = tag(bytes, i);
    const size = data.getUint32(i + 4, true);
    const start = i + 8;
    const end = start + size;
    if (end + size % 2 > bytes.length) return false;
    if (name === 'VP8X') {
      if (frame || i || size !== 10) return false;
      width = little24(bytes, start + 4) + 1;
      height = little24(bytes, start + 7) + 1;
      if (!validDimensions(width, height)) return false;
      animated = Boolean(bytes[start] & 2);
    } else if (name === 'ANIM') {
      if (!animated || animationHeader || size !== 6) return false;
      animationHeader = true;
    } else if (name === 'ANMF') {
      if (!animationHeader || !width || !height || size <= 16) return false;
      const w = little24(bytes, start + 6) + 1;
      const h = little24(bytes, start + 9) + 1;
      if (2 * little24(bytes, start) + w > width || 2 * little24(bytes, start + 3) + h > height) return false;
      if (!webpChunks(bytes.subarray(start + 16, end), w, h)) return false;
      image = true;
    } else if (name === 'VP8 ' || name === 'VP8L') {
      if (image || animated) return false;
      let w, h;
      if (name === 'VP8L') {
        if (size <= 5 || bytes[start] !== 0x2f || bytes[start + 4] >> 5) return false;
        const bits = data.getUint32(start + 1, true);
        w = (bits & 0x3fff) + 1;
        h = ((bits >> 14) & 0x3fff) + 1;
      } else {
        if (size <= 10 || bytes[start] & 1 || little24(bytes, start + 3) !== 0x2a019d || (little24(bytes, start) >> 5) > size - 10) return false;
        w = data.getUint16(start + 6, true) & 0x3fff;
        h = data.getUint16(start + 8, true) & 0x3fff;
      }
      if (!validDimensions(w, h) || (width !== undefined && (w !== width || h !== height))) return false;
      image = true;
    }
    i = end + size % 2;
  }
  return image;
}

export function checkedImage(bytes: Uint8Array, declared: string): ImageType | undefined {
  const type = sniffImage(bytes);
  if (!type || type !== declared || bytes.length > LIMITS.backgroundBytes) return;
  if (type === 'image/png') return png(bytes) ? type : undefined;
  if (type === 'image/jpeg') return jpeg(bytes) ? type : undefined;
  return view(bytes).getUint32(4, true) === bytes.length - 8 && webpChunks(bytes.subarray(12)) ? type : undefined;
}
