#!/usr/bin/env node
/**
 * Procedural 2D SDF + Die-Cut Sticker Animator -> Real Transparent Animated GIFs via FFmpeg.
 * Generates 12 original looping meme animal GIFs into ./gifs/<id>.gif
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'gifs');

const SIZE = 320;
const INK = [24, 24, 27]; // #18181B
const WHITE = [255, 255, 255];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

class Canvas2D {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.buf = new Float32Array(w * h * 4);
  }

  clear() {
    this.buf.fill(0);
  }

  blendPixel(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0.001) return;
    const idx = (y * this.w + x) * 4;
    const srcA = clamp(a, 0, 1);
    const dstA = this.buf[idx + 3];
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0.0001) return;
    this.buf[idx] = (r * srcA + this.buf[idx] * dstA * (1 - srcA)) / outA;
    this.buf[idx + 1] = (g * srcA + this.buf[idx + 1] * dstA * (1 - srcA)) / outA;
    this.buf[idx + 2] = (b * srcA + this.buf[idx + 2] * dstA * (1 - srcA)) / outA;
    this.buf[idx + 3] = outA;
  }

  paintSDF(minX, minY, maxX, maxY, sdfFn, fillCol, strokeCol = null, strokeW = 0) {
    const x0 = Math.max(0, Math.floor(minX - strokeW - 3));
    const y0 = Math.max(0, Math.floor(minY - strokeW - 3));
    const x1 = Math.min(this.w - 1, Math.ceil(maxX + strokeW + 3));
    const y1 = Math.min(this.h - 1, Math.ceil(maxY + strokeW + 3));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = sdfFn(x + 0.5, y + 0.5);
        if (fillCol) {
          const cov = 1 - smoothstep(-0.7, 0.7, d);
          if (cov > 0.002) {
            const fa = fillCol.length > 3 ? fillCol[3] : 1;
            this.blendPixel(x, y, fillCol[0], fillCol[1], fillCol[2], cov * fa);
          }
        }
        if (strokeCol && strokeW > 0) {
          const halfW = strokeW * 0.5;
          const sd = Math.abs(d) - halfW;
          const cov = 1 - smoothstep(-0.7, 0.7, sd);
          if (cov > 0.002) {
            const sa = strokeCol.length > 3 ? strokeCol[3] : 1;
            this.blendPixel(x, y, strokeCol[0], strokeCol[1], strokeCol[2], cov * sa);
          }
        }
      }
    }
  }

  circle(cx, cy, r, fill, stroke = null, strokeW = 0) {
    this.paintSDF(
      cx - r,
      cy - r,
      cx + r,
      cy + r,
      (x, y) => Math.hypot(x - cx, y - cy) - r,
      fill,
      stroke,
      strokeW
    );
  }

  ellipse(cx, cy, rx, ry, angle, fill, stroke = null, strokeW = 0) {
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const bound = Math.max(rx, ry) + 4;
    this.paintSDF(
      cx - bound,
      cy - bound,
      cx + bound,
      cy + bound,
      (x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        const k0 = Math.hypot(lx / rx, ly / ry);
        if (k0 < 1e-6) return -Math.min(rx, ry);
        const k1 = Math.hypot(lx / (rx * rx), ly / (ry * ry));
        return (k0 * (k0 - 1)) / k1;
      },
      fill,
      stroke,
      strokeW
    );
  }

  capsule(x1, y1, x2, y2, r, fill, stroke = null, strokeW = 0) {
    const minX = Math.min(x1, x2) - r;
    const minY = Math.min(y1, y2) - r;
    const maxX = Math.max(x1, x2) + r;
    const maxY = Math.max(y1, y2) + r;
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1e-6;
    this.paintSDF(
      minX,
      minY,
      maxX,
      maxY,
      (x, y) => {
        const wx = x - x1;
        const wy = y - y1;
        const t = clamp((wx * vx + wy * vy) / len2, 0, 1);
        return Math.hypot(wx - vx * t, wy - vy * t) - r;
      },
      fill,
      stroke,
      strokeW
    );
  }

  roundRect(cx, cy, w, h, rad, angle, fill, stroke = null, strokeW = 0) {
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const bx = w * 0.5 - rad;
    const by = h * 0.5 - rad;
    const bound = Math.hypot(w * 0.5, h * 0.5) + 4;
    this.paintSDF(
      cx - bound,
      cy - bound,
      cx + bound,
      cy + bound,
      (x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        const lx = Math.abs(dx * cos - dy * sin) - bx;
        const ly = Math.abs(dx * sin + dy * cos) - by;
        return Math.hypot(Math.max(lx, 0), Math.max(ly, 0)) + Math.min(Math.max(lx, ly), 0) - rad;
      },
      fill,
      stroke,
      strokeW
    );
  }

  triangle(x1, y1, x2, y2, x3, y3, roundR, fill, stroke = null, strokeW = 0) {
    const minX = Math.min(x1, x2, x3) - roundR;
    const minY = Math.min(y1, y2, y3) - roundR;
    const maxX = Math.max(x1, x2, x3) + roundR;
    const maxY = Math.max(y1, y2, y3) + roundR;
    const e0x = x2 - x1, e0y = y2 - y1;
    const e1x = x3 - x2, e1y = y3 - y2;
    const e2x = x1 - x3, e2y = y1 - y3;
    const areaSign = Math.sign(e0x * (y3 - y1) - e0y * (x3 - x1)) || 1;
    this.paintSDF(
      minX,
      minY,
      maxX,
      maxY,
      (x, y) => {
        const p0x = x - x1, p0y = y - y1;
        const p1x = x - x2, p1y = y - y2;
        const p2x = x - x3, p2y = y - y3;
        const t0 = clamp((p0x * e0x + p0y * e0y) / (e0x * e0x + e0y * e0y), 0, 1);
        const t1 = clamp((p1x * e1x + p1y * e1y) / (e1x * e1x + e1y * e1y), 0, 1);
        const t2 = clamp((p2x * e2x + p2y * e2y) / (e2x * e2x + e2y * e2y), 0, 1);
        const d0 = (p0x - e0x * t0) ** 2 + (p0y - e0y * t0) ** 2;
        const d1 = (p1x - e1x * t1) ** 2 + (p1y - e1y * t1) ** 2;
        const d2 = (p2x - e2x * t2) ** 2 + (p2y - e2y * t2) ** 2;
        const s0 = areaSign * (e0x * p0y - e0y * p0x);
        const s1 = areaSign * (e1x * p1y - e1y * p1x);
        const s2 = areaSign * (e2x * p2y - e2y * p2x);
        const inside = s0 >= 0 && s1 >= 0 && s2 >= 0;
        const dist = Math.sqrt(Math.min(d0, d1, d2));
        return (inside ? -dist : dist) - roundR;
      },
      fill,
      stroke,
      strokeW
    );
  }

  arc(cx, cy, r, startA, endA, thickness, color) {
    const steps = Math.max(8, Math.ceil((Math.abs(endA - startA) * r) / 4));
    let px = cx + Math.cos(startA) * r;
    let py = cy + Math.sin(startA) * r;
    for (let i = 1; i <= steps; i++) {
      const a = startA + ((endA - startA) * i) / steps;
      const nx = cx + Math.cos(a) * r;
      const ny = cy + Math.sin(a) * r;
      this.capsule(px, py, nx, ny, thickness * 0.5, color);
      px = nx;
      py = ny;
    }
  }

  heart(cx, cy, s, angle, fill, stroke = INK, strokeW = 3.5) {
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const b = s * 1.4;
    this.paintSDF(
      cx - b,
      cy - b,
      cx + b,
      cy + b,
      (x, y) => {
        const dx = (x - cx) / s;
        const dy = -(y - cy) / s;
        const lx = Math.abs(dx * cos - dy * sin);
        const ly = dx * sin + dy * cos + 0.55;
        let d;
        if (lx + ly > 1) {
          d = Math.hypot(lx - 0.25, ly - 0.75) - Math.SQRT2 / 4;
        } else {
          const d1 = Math.hypot(lx, ly - 1);
          const m = Math.max(lx + ly, 0) * 0.5;
          const d2 = Math.hypot(lx - m, ly - m);
          d = Math.min(d1, d2) * Math.sign(lx - ly);
        }
        return d * s;
      },
      fill,
      stroke,
      strokeW
    );
  }

  star(cx, cy, rOuter, rInner, pts, angle, fill, stroke = INK, strokeW = 3) {
    const coords = [];
    for (let i = 0; i < pts * 2; i++) {
      const r = i % 2 === 0 ? rOuter : rInner;
      const a = angle + (i * Math.PI) / pts;
      coords.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    for (let i = 0; i < coords.length; i++) {
      const [ax, ay] = coords[i];
      const [bx, by] = coords[(i + 1) % coords.length];
      this.triangle(cx, cy, ax, ay, bx, by, 1.5, fill);
    }
    if (stroke && strokeW > 0) {
      for (let i = 0; i < coords.length; i++) {
        const [ax, ay] = coords[i];
        const [bx, by] = coords[(i + 1) % coords.length];
        this.capsule(ax, ay, bx, by, strokeW * 0.45, stroke);
      }
      for (let i = 0; i < coords.length; i++) {
        const [ax, ay] = coords[i];
        const [bx, by] = coords[(i + 1) % coords.length];
        this.triangle(cx, cy, ax, ay, bx, by, 0.5, fill);
      }
    }
  }

  musicNote(cx, cy, s, angle, color) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rot = (x, y) => [cx + x * cos - y * sin, cy + x * sin + y * cos];
    const [hx, hy] = rot(-s * 0.2, s * 0.45);
    const [sx1, sy1] = rot(s * 0.08, s * 0.42);
    const [sx2, sy2] = rot(s * 0.08, -s * 0.55);
    const [fx, fy] = rot(s * 0.55, -s * 0.3);
    this.ellipse(hx, hy, s * 0.32, s * 0.24, angle - 0.35, color, INK, 2.5);
    this.capsule(sx1, sy1, sx2, sy2, 3, INK);
    this.capsule(sx2, sy2, fx, fy, 3.5, color, INK, 2.2);
  }

  /**
   * Adds a die-cut white sticker border around opaque pixels & outputs Uint8Array RGBA
   */
  toStickerRGBA(borderRadius = 6) {
    const w = this.w;
    const h = this.h;
    const out = Buffer.alloc(w * h * 4);
    const alphaMask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      alphaMask[i] = this.buf[i * 4 + 3] > 0.35 ? 1 : 0;
    }

    const r2 = borderRadius * borderRadius;
    const offsets = [];
    for (let dy = -borderRadius; dy <= borderRadius; dy++) {
      for (let dx = -borderRadius; dx <= borderRadius; dx++) {
        if (dx * dx + dy * dy <= r2) offsets.push([dx, dy]);
      }
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const a = this.buf[idx * 4 + 3];
        if (a > 0.05) {
          // Composite character over solid white sticker base if near edge
          const r = this.buf[idx * 4];
          const g = this.buf[idx * 4 + 1];
          const b = this.buf[idx * 4 + 2];
          out[idx * 4] = clamp(Math.round(r * a + 255 * (1 - a)), 0, 255);
          out[idx * 4 + 1] = clamp(Math.round(g * a + 255 * (1 - a)), 0, 255);
          out[idx * 4 + 2] = clamp(Math.round(b * a + 255 * (1 - a)), 0, 255);
          out[idx * 4 + 3] = 255;
        } else {
          let near = false;
          for (let k = 0; k < offsets.length; k++) {
            const nx = x + offsets[k][0];
            const ny = y + offsets[k][1];
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && alphaMask[ny * w + nx]) {
              near = true;
              break;
            }
          }
          if (near) {
            out[idx * 4] = 255;
            out[idx * 4 + 1] = 255;
            out[idx * 4 + 2] = 255;
            out[idx * 4 + 3] = 255;
          }
        }
      }
    }
    return out;
  }
}

// Helper character components
function drawCatEars(c, cx, cy, spread, tilt, fur, innerCol) {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const p = (x, y) => [cx + x * cos - y * sin, cy + x * sin + y * cos];

  // Left ear
  const [l1x, l1y] = p(-spread - 26, -10);
  const [l2x, l2y] = p(-spread - 6, -58);
  const [l3x, l3y] = p(-spread + 20, -18);
  c.triangle(l1x, l1y, l2x, l2y, l3x, l3y, 6, fur, INK, 5);
  const [li1x, li1y] = p(-spread - 15, -16);
  const [li2x, li2y] = p(-spread - 5, -42);
  const [li3x, li3y] = p(-spread + 9, -20);
  c.triangle(li1x, li1y, li2x, li2y, li3x, li3y, 3, innerCol);

  // Right ear
  const [r1x, r1y] = p(spread - 20, -18);
  const [r2x, r2y] = p(spread + 6, -58);
  const [r3x, r3y] = p(spread + 26, -10);
  c.triangle(r1x, r1y, r2x, r2y, r3x, r3y, 6, fur, INK, 5);
  const [ri1x, ri1y] = p(spread - 9, -20);
  const [ri2x, ri2y] = p(spread + 5, -42);
  const [ri3x, ri3y] = p(spread + 15, -16);
  c.triangle(ri1x, ri1y, ri2x, ri2y, ri3x, ri3y, 3, innerCol);
}

function drawBlushAndWhiskers(c, cx, cy, tilt, blushCol = [255, 138, 175, 0.7]) {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const p = (x, y) => [cx + x * cos - y * sin, cy + x * sin + y * cos];
  const [blx, bly] = p(-36, 12);
  const [brx, bry] = p(36, 12);
  c.ellipse(blx, bly, 11, 6.5, tilt, blushCol);
  c.ellipse(brx, bry, 11, 6.5, tilt, blushCol);

  const [w1a, w1b] = [p(-44, 4), p(-68, -2)];
  const [w2a, w2b] = [p(-45, 14), p(-70, 17)];
  const [w3a, w3b] = [p(44, 4), p(68, -2)];
  const [w4a, w4b] = [p(45, 14), p(70, 17)];
  c.capsule(w1a[0], w1a[1], w1b[0], w1b[1], 1.8, INK);
  c.capsule(w2a[0], w2a[1], w2b[0], w2b[1], 1.8, INK);
  c.capsule(w3a[0], w3a[1], w3b[0], w3b[1], 1.8, INK);
  c.capsule(w4a[0], w4a[1], w4b[0], w4b[1], 1.8, INK);
}

function drawCatMouth(c, cx, cy, tilt, open = 0) {
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const p = (x, y) => [cx + x * cos - y * sin, cy + x * sin + y * cos];
  const [nx, ny] = p(0, 3);
  c.triangle(nx - 5, ny - 3, nx + 5, ny - 3, nx, ny + 4, 2, [255, 118, 148]);
  if (open > 0.2) {
    const [mx, my] = p(0, 15);
    c.ellipse(mx, my, 10 * open, 12 * open, tilt, [215, 58, 92], INK, 3.5);
  } else {
    const [m1x, m1y] = p(-7, 10);
    const [m2x, m2y] = p(7, 10);
    c.arc(m1x, m1y, 7, 0.1 + tilt, Math.PI - 0.2 + tilt, 3.6, INK);
    c.arc(m2x, m2y, 7, 0.2 + tilt, Math.PI - 0.1 + tilt, 3.6, INK);
  }
}

// ============================================================
// 12 ORIGINAL MEME ANIMAL ANIMATIONS
// ============================================================

const ANIMATIONS = [
  {
    id: 'disco-cat',
    fps: 18,
    frames: 24,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const bounce = Math.abs(Math.sin(phase * 2)) * 14;
      const sway = Math.sin(phase) * 16;
      const tilt = Math.sin(phase) * 0.14;
      const cx = 160 + sway;
      const cy = 186 - bounce;

      // Tail swish
      const tx = cx + 62 + Math.sin(phase * 2) * 18;
      const ty = cy + 28 - Math.cos(phase * 2) * 16;
      c.capsule(cx + 34, cy + 44, tx, ty, 11, [255, 162, 76], INK, 5);

      // Chonk body
      c.ellipse(cx, cy + 36, 62, 54, tilt * 0.6, [255, 168, 82], INK, 5);
      c.ellipse(cx, cy + 44, 38, 34, tilt * 0.6, [255, 240, 214]);

      // Head
      const hx = cx + Math.sin(phase) * 4;
      const hy = cy - 32;
      drawCatEars(c, hx, hy - 14, 34, tilt, [255, 168, 82], [255, 130, 160]);
      c.ellipse(hx, hy, 56, 46, tilt, [255, 168, 82], INK, 5);
      // Tabby stripes
      c.capsule(hx - 6, hy - 42, hx - 4, hy - 28, 3.5, [224, 112, 34]);
      c.capsule(hx + 6, hy - 42, hx + 4, hy - 28, 3.5, [224, 112, 34]);

      // Cool shades
      const gx = hx;
      const gy = hy - 6;
      c.roundRect(gx - 22, gy, 34, 20, 4, tilt, INK, WHITE, 2);
      c.roundRect(gx + 22, gy, 34, 20, 4, tilt, INK, WHITE, 2);
      c.capsule(gx - 6, gy - 4, gx + 6, gy - 4, 3, INK);
      // Glint on glasses
      c.capsule(gx - 28, gy - 4, gx - 18, gy + 4, 2, WHITE);
      c.capsule(gx + 16, gy - 4, gx + 26, gy + 4, 2, WHITE);

      drawBlushAndWhiskers(c, hx, hy, tilt);
      drawCatMouth(c, hx, hy + 4, tilt, 0.35 + Math.sin(phase * 2) * 0.2);

      // Dancing paws alternating up!
      const lp = Math.sin(phase * 2) * 28;
      const rp = -Math.sin(phase * 2) * 28;
      c.capsule(cx - 48, cy + 20, cx - 64, cy - 16 - lp, 13, [255, 232, 200], INK, 5);
      c.capsule(cx + 48, cy + 20, cx + 64, cy - 16 - rp, 13, [255, 232, 200], INK, 5);

      // Disco sparkles + notes
      const s1 = 0.7 + 0.4 * Math.sin(phase * 2);
      c.star(52, 68 + Math.sin(phase) * 8, 15 * s1, 6 * s1, 4, phase, [255, 214, 10]);
      c.star(268, 86 - Math.sin(phase) * 8, 12 * s1, 5 * s1, 4, -phase, [56, 189, 248]);
      c.musicNote(64 + Math.cos(phase) * 10, 120 - ((t * 40) % 28), 16, Math.sin(phase) * 0.3, [255, 110, 199]);
      c.musicNote(256 - Math.cos(phase) * 10, 130 - (((t + 0.5) * 40) % 28), 16, -Math.sin(phase) * 0.3, [184, 245, 0]);
    },
  },

  {
    id: 'bongo-tabby',
    fps: 20,
    frames: 16,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const slamL = Math.max(0, Math.sin(phase * 2));
      const slamR = Math.max(0, -Math.sin(phase * 2));
      const squash = Math.abs(Math.sin(phase * 2)) * 8;
      const cx = 160;
      const cy = 172 + squash;

      // Table / Bongo top
      c.roundRect(160, 248, 224, 52, 18, 0, [255, 232, 180], INK, 5);
      c.ellipse(112, 238, 34, 16, 0, [255, 90, 54], INK, 4.5);
      c.ellipse(208, 238, 34, 16, 0, [56, 189, 248], INK, 4.5);

      // Body
      c.ellipse(cx, cy + 28, 66, 48 - squash * 0.4, 0, WHITE, INK, 5);
      // Peach spot
      c.ellipse(cx - 24, cy + 22, 24, 18, -0.3, [255, 185, 122]);

      // Head
      const hy = cy - 26;
      drawCatEars(c, cx, hy - 12, 36, Math.sin(phase * 2) * 0.06, WHITE, [255, 154, 180]);
      c.ellipse(cx, hy, 58 + squash * 0.4, 46 - squash * 0.3, 0, WHITE, INK, 5);
      c.ellipse(cx + 28, hy - 22, 22, 16, 0.4, [255, 185, 122]);

      // Hyped eyes
      c.circle(cx - 20, hy - 4, 8, INK);
      c.circle(cx + 20, hy - 4, 8, INK);
      c.circle(cx - 22, hy - 7, 3, WHITE);
      c.circle(cx + 18, hy - 7, 3, WHITE);
      drawBlushAndWhiskers(c, cx, hy, 0);
      drawCatMouth(c, cx, hy + 4, 0, 0.85);

      // Paws slamming bongos
      const ly = 232 - slamL * 48;
      const ry = 232 - slamR * 48;
      c.capsule(cx - 46, cy + 12, 112, ly, 13, WHITE, INK, 5);
      c.capsule(cx + 46, cy + 12, 208, ry, 13, WHITE, INK, 5);

      // Impact rings when hitting
      if (slamL < 0.25) {
        c.capsule(74, 212, 62, 198, 2.5, [255, 90, 54]);
        c.capsule(148, 212, 158, 198, 2.5, [255, 90, 54]);
      }
      if (slamR < 0.25) {
        c.capsule(170, 212, 160, 198, 2.5, [56, 189, 248]);
        c.capsule(246, 212, 258, 198, 2.5, [56, 189, 248]);
      }
    },
  },

  {
    id: 'vibe-cat',
    fps: 18,
    frames: 18,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const nod = Math.sin(phase) * 18;
      const tilt = Math.sin(phase) * 0.16;
      const cx = 160;
      const cy = 192;

      // Neon aura behind
      const pulse = 88 + Math.sin(phase * 2) * 8;
      c.circle(160, 168, pulse, [184, 245, 0, 0.38]);

      // Tuxedo shoulders
      c.ellipse(cx, cy + 36, 66, 48, 0, [36, 36, 44], INK, 5);
      c.triangle(cx - 24, cy + 6, cx + 24, cy + 6, cx, cy + 56, 4, WHITE);

      // Head nodding forward/down
      const hx = cx + Math.sin(phase) * 5;
      const hy = cy - 28 + nod;
      drawCatEars(c, hx, hy - 14, 35, tilt, [36, 36, 44], [255, 130, 170]);
      c.ellipse(hx, hy, 56, 46, tilt, [36, 36, 44], INK, 5);
      // White muzzle mask
      c.ellipse(hx, hy + 16, 34, 22, tilt, WHITE);

      // Headphones!
      c.arc(hx, hy - 4, 59, Math.PI + 0.15, -0.15, 9, [255, 90, 54]);
      c.roundRect(hx - 60, hy, 18, 34, 8, tilt, [255, 90, 54], INK, 4.5);
      c.roundRect(hx + 60, hy, 18, 34, 8, tilt, [255, 90, 54], INK, 4.5);

      // Happy closed vibing eyes ^ ^
      c.arc(hx - 20, hy - 2, 11, Math.PI + 0.35, -0.35, 4.5, WHITE);
      c.arc(hx + 20, hy - 2, 11, Math.PI + 0.35, -0.35, 4.5, WHITE);
      drawCatMouth(c, hx, hy + 8, tilt, 0.3);

      // Floating vibe notes
      c.musicNote(46, 94 + Math.sin(phase) * 14, 15, -0.2, [56, 189, 248]);
      c.musicNote(274, 104 - Math.sin(phase) * 14, 15, 0.2, [255, 110, 199]);
    },
  },

  {
    id: 'screaming-frog',
    fps: 20,
    frames: 16,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const jx = Math.sin(phase * 4) * 5;
      const jy = Math.cos(phase * 3) * 5;
      const cx = 160 + jx;
      const cy = 186 + jy;

      // Flailing arms up!
      const wave = Math.sin(phase * 2) * 14;
      c.capsule(cx - 46, cy + 12, cx - 78, cy - 42 + wave, 11, [144, 224, 64], INK, 5);
      c.capsule(cx + 46, cy + 12, cx + 78, cy - 42 - wave, 11, [144, 224, 64], INK, 5);

      // Chubby frog body + head
      c.ellipse(cx, cy + 32, 62, 46, 0, [144, 224, 64], INK, 5);
      c.ellipse(cx, cy + 40, 44, 28, 0, [224, 250, 168]);
      c.ellipse(cx, cy - 12, 64, 42, 0, [144, 224, 64], INK, 5);

      // Big bulging eye bumps
      c.circle(cx - 28, cy - 50, 22, [144, 224, 64], INK, 5);
      c.circle(cx + 28, cy - 50, 22, [144, 224, 64], INK, 5);
      c.circle(cx - 28, cy - 50, 15, WHITE, INK, 3);
      c.circle(cx + 28, cy - 50, 15, WHITE, INK, 3);
      // Tiny panicked pupils
      c.circle(cx - 28 + jx * 0.4, cy - 50, 4.5, INK);
      c.circle(cx + 28 + jx * 0.4, cy - 50, 4.5, INK);

      // HUGE screaming mouth
      const open = 30 + Math.sin(phase * 4) * 4;
      c.ellipse(cx, cy + 4, 38, open, 0, [198, 40, 74], INK, 5);
      c.ellipse(cx, cy + 18, 22, 12, 0, [255, 136, 156]);

      // Flying panic sweat drops
      const sw = (t * 48) % 36;
      c.ellipse(cx - 88, cy - 56 - sw * 0.5, 5, 9, -0.5, [56, 189, 248], INK, 3);
      c.ellipse(cx + 88, cy - 44 - sw * 0.5, 5, 9, 0.5, [56, 189, 248], INK, 3);

      // Stress comic marks
      c.star(76, 56, 11, 4, 4, phase, [255, 214, 10]);
      c.star(244, 56, 11, 4, 4, -phase, [255, 90, 54]);
    },
  },

  {
    id: 'side-eye-shiba',
    fps: 15,
    frames: 24,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      // Smooth hold at corners
      const glance = clamp(Math.sin(phase) * 1.8, -1, 1);
      const cx = 160;
      const cy = 180 + Math.sin(phase * 2) * 3;

      // Shiba body
      c.ellipse(cx, cy + 46, 58, 44, 0, [242, 168, 72], INK, 5);
      c.ellipse(cx, cy + 52, 34, 30, 0, [255, 245, 228]);

      // Pointy shiba ears
      c.triangle(cx - 56, cy - 16, cx - 44, cy - 72, cx - 14, cy - 36, 5, [242, 168, 72], INK, 5);
      c.triangle(cx + 14, cy - 36, cx + 44, cy - 72, cx + 56, cy - 16, 5, [242, 168, 72], INK, 5);
      c.triangle(cx - 46, cy - 26, cx - 40, cy - 56, cx - 24, cy - 36, 3, [255, 216, 186]);
      c.triangle(cx + 24, cy - 36, cx + 40, cy - 56, cx + 46, cy - 26, 3, [255, 216, 186]);

      // Chubby round cheeks
      c.ellipse(cx, cy - 4, 62, 48, 0, [242, 168, 72], INK, 5);
      // Cream urajiro mask
      c.ellipse(cx, cy + 14, 48, 28, 0, [255, 245, 228]);
      // Classic shiba cream eyebrows!
      c.ellipse(cx - 22, cy - 24, 9, 5, -0.2, [255, 245, 228]);
      c.ellipse(cx + 22, cy - 24, 9, 5, 0.2, [255, 245, 228]);

      // Shifty side-eye!
      c.ellipse(cx - 22, cy - 8, 13, 9, 0, WHITE, INK, 3.5);
      c.ellipse(cx + 22, cy - 8, 13, 9, 0, WHITE, INK, 3.5);
      c.circle(cx - 22 + glance * 6.5, cy - 8, 5.5, INK);
      c.circle(cx + 22 + glance * 6.5, cy - 8, 5.5, INK);
      // Flat suspicious upper eyelids
      c.capsule(cx - 35, cy - 14, cx - 9, cy - 13, 3, [242, 168, 72]);
      c.capsule(cx + 9, cy - 13, cx + 35, cy - 14, 3, [242, 168, 72]);

      // Nose & flat skeptical smirk
      c.ellipse(cx, cy + 8, 7, 5, 0, INK);
      c.capsule(cx - 10, cy + 20, cx + 10, cy + 18, 2.5, INK);

      // Popping "?" mark
      const qBob = Math.sin(phase * 2) * 5;
      c.arc(248, 76 + qBob, 12, Math.PI * 0.9, Math.PI * 2.35, 6, [255, 90, 54]);
      c.capsule(248, 88 + qBob, 248, 98 + qBob, 3.5, [255, 90, 54]);
      c.circle(248, 108 + qBob, 4, [255, 90, 54]);
    },
  },

  {
    id: 'cry-thumbs-cat',
    fps: 18,
    frames: 18,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const tremble = Math.sin(phase * 3) * 2.5;
      const cx = 152 + tremble;
      const cy = 180;

      // Body
      c.ellipse(cx, cy + 42, 56, 44, 0, WHITE, INK, 5);

      // Head
      const hy = cy - 18;
      drawCatEars(c, cx, hy - 14, 34, 0, WHITE, [255, 160, 185]);
      c.ellipse(cx, hy, 56, 46, 0, WHITE, INK, 5);

      // Giant glossy puppy-cat eyes
      c.circle(cx - 20, hy - 4, 15, INK);
      c.circle(cx + 20, hy - 4, 15, INK);
      c.circle(cx - 24, hy - 9, 6, WHITE);
      c.circle(cx + 16, hy - 9, 6, WHITE);
      c.circle(cx - 15, hy + 2, 3, WHITE);
      c.circle(cx + 25, hy + 2, 3, WHITE);

      // Streaming waterfall tears!
      const tearShift = (t * 48) % 24;
      c.capsule(cx - 22, hy + 8, cx - 26, hy + 52, 8, [56, 189, 248], INK, 3);
      c.capsule(cx + 22, hy + 8, cx + 26, hy + 52, 8, [56, 189, 248], INK, 3);
      c.circle(cx - 24, hy + 16 + tearShift, 4, [214, 244, 255]);
      c.circle(cx + 24, hy + 16 + tearShift, 4, [214, 244, 255]);

      // Wobbling sad smile
      c.arc(cx, hy + 22 + Math.sin(phase * 2) * 1.5, 9, Math.PI + 0.3, -0.3, 3.5, INK);

      // Brave trembling thumbs up (thumb clearly on left, curled paw fingers on right)
      const tx = 242 + Math.sin(phase * 3) * 3;
      const ty = 192 + Math.cos(phase * 2) * 4;
      c.capsule(cx + 42, cy + 32, tx - 14, ty + 14, 11, WHITE, INK, 5);
      // Thumb sticking up on left edge of paw
      c.capsule(tx - 10, ty + 4, tx - 12, ty - 22, 8.5, [255, 222, 186], INK, 4.5);
      // Curled paw fist on right
      c.roundRect(tx + 3, ty + 8, 28, 28, 10, 0, [255, 222, 186], INK, 4.5);
      c.capsule(tx + 4, ty + 1, tx + 13, ty + 1, 3, INK);
      c.capsule(tx + 4, ty + 9, tx + 13, ty + 9, 3, INK);
      c.capsule(tx + 4, ty + 17, tx + 13, ty + 17, 3, INK);
    },
  },

  {
    id: 'bonk-doge',
    fps: 18,
    frames: 18,
    draw(c, t) {
      // Swinging mallet hitting mini pup!
      const strike = Math.pow(Math.sin(t * Math.PI), 2); // peaks at t=0.5
      const hitPhase = t > 0.42 && t < 0.72 ? Math.sin(((t - 0.42) / 0.3) * Math.PI) : 0;

      // Victim pup on right getting squished
      const sq = hitPhase * 16;
      const vx = 212;
      const vy = 216 + sq * 0.5;
      c.ellipse(vx, vy + 18, 42 + sq * 0.4, 30 - sq * 0.4, 0, [242, 178, 86], INK, 5);
      c.ellipse(vx, vy - 10, 42 + sq * 0.6, 34 - sq * 0.5, 0, [242, 178, 86], INK, 5);
      // X_X eyes on hit
      if (hitPhase > 0.15) {
        c.capsule(vx - 18, vy - 18, vx - 8, vy - 10, 2.5, INK);
        c.capsule(vx - 8, vy - 18, vx - 18, vy - 10, 2.5, INK);
        c.capsule(vx + 8, vy - 18, vx + 18, vy - 10, 2.5, INK);
        c.capsule(vx + 18, vy - 18, vx + 8, vy - 10, 2.5, INK);
      } else {
        c.circle(vx - 13, vy - 14, 4.5, INK);
        c.circle(vx + 13, vy - 14, 4.5, INK);
      }
      c.ellipse(vx, vy - 2, 5, 3.5, 0, INK);

      // Attacker corgi on left
      const ax = 94;
      const ay = 192;
      c.ellipse(ax, ay + 34, 46, 38, 0, [255, 168, 72], INK, 5);
      c.triangle(ax - 36, ay - 22, ax - 24, ay - 62, ax - 4, ay - 32, 4, [255, 168, 72], INK, 5);
      c.triangle(ax + 4, ay - 32, ax + 24, ay - 62, ax + 36, ay - 22, 4, [255, 168, 72], INK, 5);
      c.ellipse(ax, ay - 6, 44, 38, 0, [255, 168, 72], INK, 5);
      c.ellipse(ax, ay + 6, 30, 18, 0, WHITE);
      c.circle(ax + 12, ay - 14, 5, INK);
      c.circle(ax - 12, ay - 14, 5, INK);
      // Smug brows
      c.capsule(ax - 20, ay - 22, ax - 6, ay - 18, 2.5, INK);
      c.capsule(ax + 6, ay - 18, ax + 20, ay - 22, 2.5, INK);

      // Swinging foam mallet!
      const swingA = -1.35 + strike * 1.75; // swings down onto vx
      const hx = ax + 28;
      const hy = ay + 12;
      const mx = hx + Math.cos(swingA) * 86;
      const my = hy + Math.sin(swingA) * 86;
      c.capsule(hx, hy, mx, my, 6, [196, 138, 86], INK, 4);
      c.roundRect(mx, my, 36, 54, 10, swingA, [255, 90, 54], INK, 5);

      // Comic BONK star burst!
      if (hitPhase > 0.1) {
        c.star(vx, vy - 56, 34 * hitPhase, 14 * hitPhase, 6, t * 4, [255, 214, 10]);
      }
    },
  },

  {
    id: 'sip-tea-duck',
    fps: 15,
    frames: 24,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const sip = Math.max(0, Math.sin(phase));
      const cx = 160;
      const cy = 186;

      // Plump duck body
      c.ellipse(cx, cy + 36, 62, 50, 0, WHITE, INK, 5);
      // Head
      const hx = cx;
      const hy = cy - 30 + sip * 6;
      c.circle(hx, hy, 48, WHITE, INK, 5);

      // Cozy round glasses + smug half-lidded eyes
      c.circle(hx - 20, hy - 8, 14, [224, 246, 255, 0.7], INK, 4);
      c.circle(hx + 20, hy - 8, 14, [224, 246, 255, 0.7], INK, 4);
      c.capsule(hx - 6, hy - 8, hx + 6, hy - 8, 2.5, INK);
      c.circle(hx - 20, hy - 7, 4.5, INK);
      c.circle(hx + 20, hy - 7, 4.5, INK);
      c.capsule(hx - 30, hy - 12, hx - 10, hy - 12, 3.5, WHITE);
      c.capsule(hx + 10, hy - 12, hx + 30, hy - 12, 3.5, WHITE);

      // Orange beak
      c.ellipse(hx, hy + 14, 24, 12, 0, [255, 160, 42], INK, 4.5);

      // Wing lifting teacup
      const cupX = cx + 22 - sip * 14;
      const cupY = cy + 28 - sip * 26;
      c.capsule(cx + 46, cy + 24, cupX + 18, cupY + 6, 12, WHITE, INK, 5);

      // Teacup & saucer
      c.roundRect(cupX, cupY, 44, 34, 10, 0, [56, 189, 248], INK, 4.5);
      c.arc(cupX + 24, cupY, 10, -Math.PI * 0.5, Math.PI * 0.5, 5, INK);
      c.ellipse(cupX, cupY - 14, 18, 5, 0, [180, 120, 72]);

      // Rising steam curls
      const st1 = (t * 38) % 34;
      const st2 = ((t + 0.5) * 38) % 34;
      c.circle(cupX - 6 + Math.sin(phase * 2) * 5, cupY - 26 - st1, 6, [255, 255, 255, 0.85], INK, 2.5);
      c.circle(cupX + 8 - Math.sin(phase * 2) * 5, cupY - 26 - st2, 5, [255, 255, 255, 0.85], INK, 2.5);
    },
  },

  {
    id: 'heart-explosion-bunny',
    fps: 18,
    frames: 18,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const bounce = Math.abs(Math.sin(phase * 2)) * 10;
      const cx = 160;
      const cy = 198 - bounce;

      // Long floppy bunny ears!
      const earWiggle = Math.sin(phase * 2) * 0.14;
      c.ellipse(cx - 24, cy - 82, 16, 46, -0.2 + earWiggle, WHITE, INK, 5);
      c.ellipse(cx - 24, cy - 80, 8, 30, -0.2 + earWiggle, [255, 166, 200]);
      c.ellipse(cx + 24, cy - 82, 16, 46, 0.2 - earWiggle, WHITE, INK, 5);
      c.ellipse(cx + 24, cy - 80, 8, 30, 0.2 - earWiggle, [255, 166, 200]);

      // Bunny body & head
      c.ellipse(cx, cy + 36, 52, 40, 0, WHITE, INK, 5);
      c.ellipse(cx, cy - 14, 54, 44, 0, WHITE, INK, 5);

      // Giant sparkly anime eyes!
      c.circle(cx - 20, cy - 18, 12, INK);
      c.circle(cx + 20, cy - 18, 12, INK);
      c.circle(cx - 23, cy - 22, 5, WHITE);
      c.circle(cx + 17, cy - 22, 5, WHITE);
      c.circle(cx - 16, cy - 14, 2.5, WHITE);
      c.circle(cx + 24, cy - 14, 2.5, WHITE);

      // Rosy blush & uwu mouth
      c.ellipse(cx - 34, cy - 2, 11, 7, 0, [255, 126, 178, 0.8]);
      c.ellipse(cx + 34, cy - 2, 11, 7, 0, [255, 126, 178, 0.8]);
      c.arc(cx - 6, cy - 2, 6, 0.1, Math.PI - 0.1, 3.5, INK);
      c.arc(cx + 6, cy - 2, 6, 0.1, Math.PI - 0.1, 3.5, INK);

      // Paws clasped happily
      c.capsule(cx - 34, cy + 28, cx - 10, cy + 20, 10, WHITE, INK, 4.5);
      c.capsule(cx + 34, cy + 28, cx + 10, cy + 20, 10, WHITE, INK, 4.5);

      // Shower of looping hearts!
      const hearts = [
        [68, 110, 18, 0],
        [252, 104, 16, 0.35],
        [96, 62, 14, 0.65],
        [224, 56, 20, 0.18],
      ];
      for (const [hx, hy, hs, off] of hearts) {
        const u = (t + off) % 1;
        const y = hy - u * 44;
        const sc = hs * (0.75 + 0.35 * Math.sin(u * Math.PI));
        c.heart(hx + Math.sin(u * Math.PI * 2) * 8, y, sc, Math.sin(u * 6) * 0.25, [255, 92, 148]);
      }
    },
  },

  {
    id: 'loading-hamster',
    fps: 18,
    frames: 24,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const cx = 160;
      const cy = 196;

      // Chubby golden hamster!
      c.ellipse(cx, cy + 26, 64, 52, 0, [246, 192, 118], INK, 5);
      c.ellipse(cx, cy + 36, 44, 34, 0, [255, 246, 224]);
      // Round ears
      c.circle(cx - 42, cy - 36, 18, [246, 192, 118], INK, 5);
      c.circle(cx + 42, cy - 36, 18, [246, 192, 118], INK, 5);
      c.circle(cx - 42, cy - 36, 9, [255, 166, 184]);
      c.circle(cx + 42, cy - 36, 9, [255, 166, 184]);

      // Head + puffed cheeks
      c.ellipse(cx, cy - 8, 62, 46, 0, [246, 192, 118], INK, 5);
      c.ellipse(cx - 32, cy + 4, 22, 18, 0, [255, 232, 198]);
      c.ellipse(cx + 32, cy + 4, 22, 18, 0, [255, 232, 198]);

      // Blank staring eyes with tiny occasional blink
      const blink = t > 0.85 && t < 0.95;
      if (blink) {
        c.capsule(cx - 30, cy - 12, cx - 14, cy - 12, 3, INK);
        c.capsule(cx + 14, cy - 12, cx + 30, cy - 12, 3, INK);
      } else {
        c.circle(cx - 22, cy - 12, 9, INK);
        c.circle(cx + 22, cy - 12, 9, INK);
        c.circle(cx - 25, cy - 15, 3.5, WHITE);
        c.circle(cx + 19, cy - 15, 3.5, WHITE);
      }

      // Tiny dot mouth (0 thoughts)
      c.circle(cx, cy + 4, 4.5, [255, 128, 150]);
      c.circle(cx, cy + 16, 4, INK);

      // Tiny paws
      c.ellipse(cx - 24, cy + 44, 12, 9, 0, [255, 224, 198], INK, 4);
      c.ellipse(cx + 24, cy + 44, 12, 9, 0, [255, 224, 198], INK, 4);

      // Spinning loading ring above head!
      const rot = phase;
      c.arc(160, 74, 28, rot, rot + Math.PI * 1.45, 9, [56, 189, 248]);
      c.arc(160, 74, 28, rot + Math.PI * 1.45, rot + Math.PI * 1.75, 9, [184, 245, 0]);
    },
  },

  {
    id: 'party-corgi',
    fps: 18,
    frames: 18,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const hop = Math.abs(Math.sin(phase * 2)) * 16;
      const sway = Math.sin(phase) * 10;
      const cx = 160 + sway;
      const cy = 190 - hop;

      // Nub tail wagging fast!
      c.ellipse(cx - 56, cy + 28 + Math.sin(phase * 4) * 10, 14, 11, -0.4, [255, 168, 72], INK, 4.5);

      // Loaf body
      c.ellipse(cx, cy + 34, 58, 42, Math.sin(phase) * 0.08, [255, 168, 72], INK, 5);
      c.ellipse(cx + 12, cy + 42, 34, 28, 0, WHITE);

      // Big corgi ears
      c.triangle(cx - 48, cy - 26, cx - 40, cy - 82, cx - 10, cy - 42, 5, [255, 168, 72], INK, 5);
      c.triangle(cx + 10, cy - 42, cx + 40, cy - 82, cx + 48, cy - 26, 5, [255, 168, 72], INK, 5);
      c.triangle(cx - 40, cy - 34, cx - 35, cy - 66, cx - 18, cy - 42, 3, [255, 178, 198]);
      c.triangle(cx + 18, cy - 42, cx + 35, cy - 66, cx + 40, cy - 34, 3, [255, 178, 198]);

      // Head
      c.ellipse(cx, cy - 12, 54, 44, Math.sin(phase) * 0.1, [255, 168, 72], INK, 5);
      c.ellipse(cx, cy + 4, 36, 22, 0, WHITE);

      // Tilted Party Hat!
      c.triangle(cx - 22, cy - 44, cx + 10, cy - 104, cx + 28, cy - 40, 4, [255, 110, 199], INK, 4.5);
      c.circle(cx + 10, cy - 106, 10, [255, 214, 10], INK, 4);
      c.circle(cx + 4, cy - 62, 5, [56, 189, 248]);
      c.circle(cx + 14, cy - 50, 4.5, [184, 245, 0]);

      // Happy eyes & tongue out!
      c.circle(cx - 18, cy - 18, 6.5, INK);
      c.circle(cx + 18, cy - 18, 6.5, INK);
      c.circle(cx - 20, cy - 20, 2.5, WHITE);
      c.circle(cx + 16, cy - 20, 2.5, WHITE);
      c.ellipse(cx, cy + 2, 6, 4.5, 0, INK);
      c.capsule(cx, cy + 10, cx + 2, cy + 22, 7, [255, 104, 142], INK, 3.5);

      // Tippy-tap paws
      const lp = Math.sin(phase * 2) * 10;
      c.capsule(cx - 26, cy + 62, cx - 26, cy + 72 - lp, 10, WHITE, INK, 4.5);
      c.capsule(cx + 26, cy + 62, cx + 26, cy + 72 + lp, 10, WHITE, INK, 4.5);

      // Confetti!
      const conf = [
        [52, 84, [255, 90, 54]],
        [268, 78, [56, 189, 248]],
        [72, 144, [184, 245, 0]],
        [254, 148, [255, 214, 10]],
      ];
      for (let i = 0; i < conf.length; i++) {
        const [x, y, col] = conf[i];
        c.roundRect(x, y + Math.sin(phase + i) * 10, 14, 8, 2, phase + i, col, INK, 2.5);
      }
    },
  },

  {
    id: 'no-thoughts-axolotl',
    fps: 15,
    frames: 24,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const floatY = Math.sin(phase) * 9;
      const cx = 160;
      const cy = 186 + floatY;
      const wiggle = Math.sin(phase * 2) * 8;

      // Tail
      c.ellipse(cx + 62, cy + 36 + wiggle * 0.5, 34, 16, -0.35, [255, 152, 198], INK, 5);

      // Frilly axolotl gills (3 each side!)
      for (let i = -1; i <= 1; i++) {
        const ang = i * 0.35 + Math.sin(phase + i) * 0.1;
        c.capsule(cx - 48, cy - 16 + i * 14, cx - 84, cy - 22 + i * 22 + wiggle * 0.4, 9, [255, 86, 148], INK, 4.5);
        c.capsule(cx + 48, cy - 16 + i * 14, cx + 84, cy - 22 + i * 22 - wiggle * 0.4, 9, [255, 86, 148], INK, 4.5);
      }

      // Body & wide oval head
      c.ellipse(cx, cy + 36, 46, 38, 0, [255, 182, 214], INK, 5);
      c.ellipse(cx, cy - 12, 62, 42, 0, [255, 182, 214], INK, 5);

      // Tiny arms
      c.capsule(cx - 42, cy + 34, cx - 64, cy + 44, 8, [255, 182, 214], INK, 4.5);
      c.capsule(cx + 42, cy + 34, cx + 64, cy + 44, 8, [255, 182, 214], INK, 4.5);

      // Desynchronized blinking eyes! (only one eye blinks at a time)
      const blinkL = t > 0.25 && t < 0.38;
      const blinkR = t > 0.68 && t < 0.81;
      if (blinkL) c.capsule(cx - 34, cy - 14, cx - 20, cy - 14, 3, INK);
      else {
        c.circle(cx - 27, cy - 14, 7, INK);
        c.circle(cx - 29, cy - 16, 2.5, WHITE);
      }
      if (blinkR) c.capsule(cx + 20, cy - 14, cx + 34, cy - 14, 3, INK);
      else {
        c.circle(cx + 27, cy - 14, 7, INK);
        c.circle(cx + 25, cy - 16, 2.5, WHITE);
      }

      // Rosy cheeks & gentle derpy smile
      c.ellipse(cx - 34, cy + 2, 10, 6, 0, [255, 114, 166, 0.7]);
      c.ellipse(cx + 34, cy + 2, 10, 6, 0, [255, 114, 166, 0.7]);
      c.arc(cx, cy - 2, 14, 0.25, Math.PI - 0.25, 3.8, INK);

      // Rising floating bubble
      const bY = 98 - ((t * 54) % 44);
      c.circle(196 + Math.sin(phase * 2) * 5, bY, 10, [214, 246, 255, 0.8], INK, 3);
      c.circle(193 + Math.sin(phase * 2) * 5, bY - 3, 3, WHITE);
    },
  },
];

//Wait: we want 12! Let's add 3 more hilarious classics:
ANIMATIONS.push(
  {
    id: 'keyboard-cat-slam',
    fps: 20,
    frames: 16,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const mash = Math.sin(phase * 3) * 8;
      const cx = 160;
      const cy = 178;

      // Tiny rainbow keyboard
      c.roundRect(160, 248, 228, 46, 12, 0, [48, 48, 58], INK, 5);
      for (let i = -3; i <= 3; i++) {
        const keyBounce = (i + Math.round(t * 16)) % 2 === 0 ? 3 : 0;
        c.roundRect(160 + i * 28, 238 + keyBounce, 20, 14, 4, 0, WHITE, INK, 2.5);
      }

      // Orange nerd cat with round glasses
      c.ellipse(cx, cy + 28, 58, 44, 0, [255, 178, 92], INK, 5);
      drawCatEars(c, cx, cy - 42, 34, 0, [255, 178, 92], [255, 142, 168]);
      c.ellipse(cx, cy - 28, 54, 44, 0, [255, 178, 92], INK, 5);
      c.circle(cx - 20, cy - 32, 14, [232, 248, 255, 0.7], INK, 3.5);
      c.circle(cx + 20, cy - 32, 14, [232, 248, 255, 0.7], INK, 3.5);
      c.circle(cx - 20, cy - 32, 5, INK);
      c.circle(cx + 20, cy - 32, 5, INK);
      drawCatMouth(c, cx, cy - 22, 0, 0.2);

      // Paws mashing keyboard wildly
      c.capsule(cx - 44, cy + 16, 114, 224 + mash, 12, [255, 232, 204], INK, 5);
      c.capsule(cx + 44, cy + 16, 206, 224 - mash, 12, [255, 232, 204], INK, 5);
    },
  },
  {
    id: 'coffee-raccoon',
    fps: 18,
    frames: 18,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const jitterX = Math.sin(phase * 6) * 4;
      const jitterY = Math.cos(phase * 5) * 3;
      const cx = 160 + jitterX;
      const cy = 186 + jitterY;

      // Striped raccoon tail
      c.ellipse(cx + 64, cy + 34, 34, 15, -0.4, [136, 142, 154], INK, 5);

      // Body
      c.ellipse(cx, cy + 36, 56, 44, 0, [148, 154, 168], INK, 5);
      // Pointy ears
      c.triangle(cx - 54, cy - 26, cx - 42, cy - 72, cx - 16, cy - 42, 4, [148, 154, 168], INK, 5);
      c.triangle(cx + 16, cy - 42, cx + 42, cy - 72, cx + 54, cy - 26, 4, [148, 154, 168], INK, 5);
      // Head + bandit mask
      c.ellipse(cx, cy - 12, 58, 44, 0, [186, 192, 204], INK, 5);
      c.ellipse(cx - 22, cy - 14, 22, 14, -0.25, [54, 58, 68]);
      c.ellipse(cx + 22, cy - 14, 22, 14, 0.25, [54, 58, 68]);

      // Wide-awake caffeinated eyes!
      c.circle(cx - 20, cy - 14, 10, WHITE);
      c.circle(cx + 20, cy - 14, 10, WHITE);
      c.circle(cx - 20, cy - 14, 4, INK);
      c.circle(cx + 20, cy - 14, 4, INK);
      c.ellipse(cx, cy + 4, 20, 13, 0, WHITE);
      c.circle(cx, cy, 6, INK);
      c.arc(cx, cy + 8, 8, 0.2, Math.PI - 0.2, 3.2, INK);

      // Giant espresso mug!
      c.roundRect(cx, cy + 42, 54, 44, 10, 0, [255, 90, 54], INK, 4.5);
      c.arc(cx + 30, cy + 42, 11, -Math.PI * 0.5, Math.PI * 0.5, 5, INK);
      c.capsule(cx - 46, cy + 28, cx - 26, cy + 42, 10, [54, 58, 68], INK, 4);
      c.capsule(cx + 46, cy + 28, cx + 26, cy + 42, 10, [54, 58, 68], INK, 4);
      c.star(70, 68, 12, 4, 4, phase * 2, [255, 214, 10]);
      c.star(250, 74, 12, 4, 4, -phase * 2, [184, 245, 0]);
    },
  },
  {
    id: 'cat-clapping',
    fps: 18,
    frames: 18,
    draw(c, t) {
      const phase = t * Math.PI * 2;
      const clap = Math.abs(Math.sin(phase * 2));
      const bounce = Math.sin(phase * 2) * 6;
      const cx = 160;
      const cy = 186 - bounce;

      // Pastel calico cat
      c.ellipse(cx, cy + 36, 56, 46, 0, WHITE, INK, 5);
      drawCatEars(c, cx, cy - 38, 34, 0, WHITE, [255, 146, 182]);
      c.ellipse(cx, cy - 24, 56, 44, 0, WHITE, INK, 5);
      c.ellipse(cx - 28, cy - 42, 18, 14, -0.4, [255, 174, 92]);
      c.ellipse(cx + 30, cy - 40, 16, 12, 0.4, [66, 68, 78]);

      // Joyful ^ ^ eyes + blush
      c.arc(cx - 20, cy - 22, 10, Math.PI + 0.35, -0.35, 4, INK);
      c.arc(cx + 20, cy - 22, 10, Math.PI + 0.35, -0.35, 4, INK);
      drawBlushAndWhiskers(c, cx, cy - 22, 0);
      drawCatMouth(c, cx, cy - 18, 0, 0.45);

      // Clapping paws coming together!
      const spread = clap * 32;
      c.capsule(cx - 42, cy + 28, cx - 10 - spread, cy + 16, 12, WHITE, INK, 5);
      c.capsule(cx + 42, cy + 28, cx + 10 + spread, cy + 16, 12, WHITE, INK, 5);
      if (clap < 0.22) {
        c.star(cx, cy - 2, 18, 7, 4, phase, [255, 214, 10]);
      }
    },
  }
);

fs.mkdirSync(OUT_DIR, { recursive: true });
const canvas = new Canvas2D(SIZE, SIZE);

for (const anim of ANIMATIONS) {
  const outPath = path.join(OUT_DIR, `${anim.id}.gif`);
  const frameBufs = [];
  for (let f = 0; f < anim.frames; f++) {
    canvas.clear();
    anim.draw(canvas, f / anim.frames);
    frameBufs.push(canvas.toStickerRGBA(6));
  }
  const raw = Buffer.concat(frameBufs);
  const res = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgba',
      '-s', `${SIZE}x${SIZE}`,
      '-r', String(anim.fps),
      '-i', 'pipe:0',
      '-vf', 'split[s0][s1];[s0]palettegen=reserve_transparent=1:stats_mode=diff[p];[s1][p]paletteuse=dither=none:alpha_threshold=128',
      '-loop', '0',
      outPath,
    ],
    { input: raw, maxBuffer: 64 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    console.error(`Failed ${anim.id}:`, res.stderr?.toString());
    process.exit(1);
  }
  const bytes = fs.statSync(outPath).size;
  console.log(`Generated ${anim.id}.gif (${anim.frames}f @ ${anim.fps}fps, ${(bytes / 1024).toFixed(1)} KB)`);
}
