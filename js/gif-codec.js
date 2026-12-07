/**
 * Lightweight zero-dependency GIF89a Decoder & Encoder for browser Remix Studio.
 * Decodes pre-rendered transparent GIF frames and re-encodes customized loops
 * (captions, backdrop fill, speed multiplier) into real downloadable .gif files.
 */

function readSubBlocks(bytes, pos) {
  const chunks = [];
  let total = 0;
  while (pos < bytes.length) {
    const size = bytes[pos++];
    if (size === 0) break;
    chunks.push(bytes.subarray(pos, pos + size));
    total += size;
    pos += size;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return { data: out, nextPos: pos };
}

function lzwDecode(minCodeSize, data, pixelCount) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let codeMask = (1 << codeSize) - 1;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);

  for (let i = 0; i < clearCode; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }

  const out = new Uint8Array(pixelCount);
  let outPos = 0;
  let bitBuf = 0;
  let bitLen = 0;
  let bytePos = 0;
  let prevCode = -1;
  let firstChar = 0;

  const readCode = () => {
    while (bitLen < codeSize && bytePos < data.length) {
      bitBuf |= data[bytePos++] << bitLen;
      bitLen += 8;
    }
    if (bitLen < codeSize) return eoiCode;
    const code = bitBuf & codeMask;
    bitBuf >>= codeSize;
    bitLen -= codeSize;
    return code;
  };

  while (outPos < pixelCount) {
    const code = readCode();
    if (code === eoiCode) break;
    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      codeMask = (1 << codeSize) - 1;
      prevCode = -1;
      continue;
    }

    let cur = code;
    let stackTop = 0;
    if (cur >= nextCode) {
      stack[stackTop++] = firstChar;
      cur = prevCode;
    }
    while (cur >= clearCode && stackTop < 4096) {
      stack[stackTop++] = suffix[cur];
      cur = prefix[cur];
    }
    firstChar = suffix[cur];
    stack[stackTop++] = firstChar;

    while (stackTop > 0 && outPos < pixelCount) {
      out[outPos++] = stack[--stackTop];
    }

    if (prevCode !== -1 && nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode > codeMask && codeSize < 12) {
        codeSize++;
        codeMask = (1 << codeSize) - 1;
      }
    }
    prevCode = code;
  }
  return out;
}

export function decodeGifFrames(buffer) {
  const bytes = new Uint8Array(buffer);
  const sig = String.fromCharCode(...bytes.slice(0, 6));
  if (!sig.startsWith('GIF')) throw new Error('Invalid GIF file');

  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  const packed = bytes[10];
  const hasGCT = (packed & 0x80) !== 0;
  const gctSize = 1 << ((packed & 0x07) + 1);
  let pos = 13;

  let gct = null;
  if (hasGCT) {
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  let gce = { delayMs: 60, transparentIndex: -1, disposal: 0 };
  const frames = [];
  const canvasData = new Uint8ClampedArray(width * height * 4);

  while (pos < bytes.length) {
    const blockId = bytes[pos++];
    if (blockId === 0x3b) break; // Trailer
    if (blockId === 0x21) {
      const label = bytes[pos++];
      if (label === 0xf9) {
        // Graphic Control Extension
        const size = bytes[pos++];
        const flags = bytes[pos];
        const disposal = (flags >> 2) & 0x07;
        const hasTrans = (flags & 0x01) !== 0;
        const delayCs = bytes[pos + 1] | (bytes[pos + 2] << 8);
        const transIdx = bytes[pos + 3];
        gce = {
          delayMs: Math.max(20, delayCs * 10 || 60),
          transparentIndex: hasTrans ? transIdx : -1,
          disposal,
        };
        pos += size + 1; // skip block + terminator
      } else {
        const sub = readSubBlocks(bytes, pos);
        pos = sub.nextPos;
      }
    } else if (blockId === 0x2c) {
      // Image Descriptor
      const left = bytes[pos] | (bytes[pos + 1] << 8);
      const top = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const iw = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const ih = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const iPacked = bytes[pos + 8];
      pos += 9;

      let ct = gct;
      if ((iPacked & 0x80) !== 0) {
        const lctSize = 1 << ((iPacked & 0x07) + 1);
        ct = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      const minCodeSize = bytes[pos++];
      const lzw = readSubBlocks(bytes, pos);
      pos = lzw.nextPos;

      const indices = lzwDecode(minCodeSize, lzw.data, iw * ih);
      const backup = gce.disposal === 3 ? new Uint8ClampedArray(canvasData) : null;

      for (let y = 0; y < ih; y++) {
        const dy = top + y;
        if (dy >= height) continue;
        for (let x = 0; x < iw; x++) {
          const dx = left + x;
          if (dx >= width) continue;
          const ci = indices[y * iw + x];
          if (ci === gce.transparentIndex) continue;
          const di = (dy * width + dx) * 4;
          canvasData[di] = ct[ci * 3];
          canvasData[di + 1] = ct[ci * 3 + 1];
          canvasData[di + 2] = ct[ci * 3 + 2];
          canvasData[di + 3] = 255;
        }
      }

      frames.push({
        imageData: new ImageData(new Uint8ClampedArray(canvasData), width, height),
        delayMs: gce.delayMs,
      });

      if (gce.disposal === 2) {
        for (let y = 0; y < ih; y++) {
          const dy = top + y;
          if (dy >= height) continue;
          for (let x = 0; x < iw; x++) {
            const dx = left + x;
            if (dx >= width) continue;
            const di = (dy * width + dx) * 4;
            canvasData[di] = 0;
            canvasData[di + 1] = 0;
            canvasData[di + 2] = 0;
            canvasData[di + 3] = 0;
          }
        }
      } else if (gce.disposal === 3 && backup) {
        canvasData.set(backup);
      }

      gce = { delayMs: 60, transparentIndex: -1, disposal: 0 };
    } else {
      break;
    }
  }

  return { width, height, frames };
}

// ============================================================
// GIF89a Encoder (Global palette + LZW)
// ============================================================

function buildPalette(frames, allowTransparent) {
  const counts = new Map();
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      if (allowTransparent && d[i + 3] < 128) continue;
      // Quantize slightly to 5 bits per channel for compact palette clustering, keep exact RGB rep
      const key = ((d[i] & 0xf8) << 16) | ((d[i + 1] & 0xf8) << 8) | (d[i + 2] & 0xf8);
      const entry = counts.get(key);
      if (entry) {
        entry.count++;
      } else {
        counts.set(key, { r: d[i], g: d[i + 1], b: d[i + 2], count: 1 });
      }
    }
  }

  const sorted = Array.from(counts.values()).sort((a, b) => b.count - a.count);
  const maxColors = allowTransparent ? 255 : 256;
  const palette = [];
  if (allowTransparent) {
    palette.push([0, 0, 0]); // Index 0 = transparent
  }
  for (let i = 0; i < Math.min(maxColors, sorted.length); i++) {
    palette.push([sorted[i].r, sorted[i].g, sorted[i].b]);
  }
  while (palette.length < 256) {
    palette.push([0, 0, 0]);
  }
  return palette;
}

function mapFrameToPalette(imageData, palette, allowTransparent) {
  const d = imageData.data;
  const n = imageData.width * imageData.height;
  const out = new Uint8Array(n);
  const cache = new Map();
  const startIdx = allowTransparent ? 1 : 0;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (allowTransparent && d[p + 3] < 128) {
      out[i] = 0;
      continue;
    }
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (best === undefined) {
      let bestDist = Infinity;
      best = startIdx;
      for (let c = startIdx; c < palette.length; c++) {
        const dr = r - palette[c][0];
        const dg = g - palette[c][1];
        const db = b - palette[c][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
          if (dist === 0) break;
        }
      }
      cache.set(key, best);
    }
    out[i] = best;
  }
  return out;
}

function lzwEncode(indices, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let maxCode = 1 << codeSize;

  let dict = new Map();
  const resetDict = () => {
    dict = new Map();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
    maxCode = 1 << codeSize;
  };

  const out = [];
  let bitBuf = 0;
  let bitLen = 0;

  const emit = (code) => {
    bitBuf |= code << bitLen;
    bitLen += codeSize;
    while (bitLen >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitLen -= 8;
    }
  };

  emit(clearCode);
  let prefix = indices[0];

  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 12) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
    } else {
      emit(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode > maxCode && codeSize < 12) {
          codeSize++;
          maxCode = 1 << codeSize;
        }
      } else {
        emit(clearCode);
        resetDict();
      }
      prefix = k;
    }
  }
  emit(prefix);
  emit(eoiCode);
  if (bitLen > 0) out.push(bitBuf & 0xff);

  // Split into <=255 byte sub-blocks
  const blocks = [];
  for (let i = 0; i < out.length; i += 255) {
    const end = Math.min(i + 255, out.length);
    blocks.push(end - i);
    for (let j = i; j < end; j++) blocks.push(out[j]);
  }
  blocks.push(0); // block terminator
  return blocks;
}

export function encodeGifFrames(frames, width, height, { transparent = true } = {}) {
  const palette = buildPalette(
    frames.map((f) => f.imageData),
    transparent
  );

  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const pushU16 = (v) => {
    bytes.push(v & 0xff, (v >> 8) & 0xff);
  };

  // Header + Logical Screen Descriptor (256 colors -> 0xF7)
  pushStr('GIF89a');
  pushU16(width);
  pushU16(height);
  bytes.push(0xf7, 0x00, 0x00);

  // Global Color Table (256 * 3)
  for (let i = 0; i < 256; i++) {
    bytes.push(palette[i][0], palette[i][1], palette[i][2]);
  }

  // Netscape 2.0 Application Extension for infinite loop
  bytes.push(0x21, 0xff, 0x0b);
  pushStr('NETSCAPE2.0');
  bytes.push(0x03, 0x01, 0x00, 0x00, 0x00);

  for (const frame of frames) {
    const delayCs = Math.max(2, Math.round(frame.delayMs / 10));
    // Graphic Control Extension: disposal = 2 (restore to bg) if transparent
    bytes.push(0x21, 0xf9, 0x04);
    bytes.push(transparent ? 0x09 : 0x05);
    pushU16(delayCs);
    bytes.push(transparent ? 0x00 : 0x00);
    bytes.push(0x00);

    // Image Descriptor
    bytes.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(width);
    pushU16(height);
    bytes.push(0x00);

    // LZW Image Data
    bytes.push(8); // minCodeSize = 8
    const mapped = mapFrameToPalette(frame.imageData, palette, transparent);
    const lzwBlocks = lzwEncode(mapped, 8);
    for (let i = 0; i < lzwBlocks.length; i++) bytes.push(lzwBlocks[i]);
  }

  bytes.push(0x3b); // Trailer
  return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
}
