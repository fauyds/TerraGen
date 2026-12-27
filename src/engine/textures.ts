import * as THREE from "three";
import { getZoneCenter, MaterialStylePreset, ZONE_SIZE } from "../data/biomes";
import { TextureTargetId, ZoneConfig } from "../types/world";
import {
  fbm2D,
  hash2D,
  mulberry32,
  smoothstep,
  tileableFbm,
  valueNoise2D,
} from "./noise";
import {
  evalSuppressRects,
  evalZoneFeatherMask,
  TerrainEvaluator,
} from "./terrainMath";

export interface AlphaMaskCache {
  pine: Uint8ClampedArray | null;
  broadleaf: Uint8ClampedArray | null;
}

export interface SharedTextureLibrary {
  bark: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
  pine: THREE.CanvasTexture;
  broadleaf: THREE.CanvasTexture;
  snowPine: THREE.CanvasTexture;
  snowBroadleaf: THREE.CanvasTexture;
  rock: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  basalt: THREE.CanvasTexture;
  basaltBump: THREE.CanvasTexture;
  sandstone: THREE.CanvasTexture;
  sandstoneBump: THREE.CanvasTexture;
  slate: THREE.CanvasTexture;
  slateBump: THREE.CanvasTexture;
  crystal: THREE.CanvasTexture;
  obsidian: THREE.CanvasTexture;
  cactus: THREE.CanvasTexture;
  cactusBump: THREE.CanvasTexture;
  lilypad: THREE.CanvasTexture;
  lotus: THREE.CanvasTexture;
  mud: THREE.CanvasTexture;
  mudBump: THREE.CanvasTexture;
  poolIce: THREE.CanvasTexture;
  poolIceBump: THREE.CanvasTexture;
  poolQuicksand: THREE.CanvasTexture;
  poolQuicksandBump: THREE.CanvasTexture;
  poolBog: THREE.CanvasTexture;
  poolBogBump: THREE.CanvasTexture;
  poolMagma: THREE.CanvasTexture;
  poolMagmaEmissive: THREE.CanvasTexture;
  poolMagmaBump: THREE.CanvasTexture;
  riverWater: THREE.CanvasTexture;
  riverWaterBump: THREE.CanvasTexture;
  particle: THREE.CanvasTexture;
}

export interface CustomTextureOverrides {
  terrain: HTMLCanvasElement | null;
  path: HTMLCanvasElement | null;
  mud: THREE.CanvasTexture | null;
  bark: THREE.CanvasTexture | null;
  pine: THREE.CanvasTexture | null;
  broadleaf: THREE.CanvasTexture | null;
  rock: THREE.CanvasTexture | null;
}

function buildPixelTexture(
  size: number,
  fn: (u: number, v: number, x: number, y: number) => [number, number, number],
  isColor: boolean,
  anisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const [r, g, b] = fn(u, v, x, y);
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildBumpFromHeightArray(
  size: number,
  heightArr: Float32Array
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(heightArr[i] * 255)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function applyAlphaColorBleed(
  canvas: HTMLCanvasElement,
  fallbackR: number,
  fallbackG: number,
  fallbackB: number,
  iterations = 10
): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const filled = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (data[i * 4 + 3] > 20) filled[i] = 1;
  }
  const nextFilled = new Uint8Array(filled);
  const copyRGB = new Uint8ClampedArray(data);

  for (let iter = 0; iter < iterations; iter++) {
    let changed = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (filled[idx]) continue;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const nIdx = ny * w + nx;
            if (filled[nIdx]) {
              const p = nIdx * 4;
              rSum += copyRGB[p];
              gSum += copyRGB[p + 1];
              bSum += copyRGB[p + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          const p = idx * 4;
          data[p] = Math.round(rSum / count);
          data[p + 1] = Math.round(gSum / count);
          data[p + 2] = Math.round(bSum / count);
          nextFilled[idx] = 1;
          changed = true;
        }
      }
    }
    filled.set(nextFilled);
    copyRGB.set(data);
    if (!changed) break;
  }

  for (let i = 0; i < w * h; i++) {
    if (!filled[i]) {
      const p = i * 4;
      data[p] = fallbackR;
      data[p + 1] = fallbackG;
      data[p + 2] = fallbackB;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function createSoftParticleTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0.0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.75)");
  grad.addColorStop(0.7, "rgba(255,255,255,0.18)");
  grad.addColorStop(1.0, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createProceduralPineTexture(
  alphaCache: AlphaMaskCache,
  anisotropy: number,
  snowWhite = false,
  targetSize = 512
): THREE.CanvasTexture {
  const size = Math.max(128, Math.round(targetSize));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const scaleFactor = size / 512;
  ctx.save();
  ctx.scale(scaleFactor, scaleFactor);
  const rng = mulberry32(8821);

  function drawConiferShoot(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    stemW: number,
    needleLen: number,
    density: number
  ) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);

    ctx.strokeStyle = snowWhite ? "#b5c2cc" : "#87715a";
    ctx.lineCap = "round";
    ctx.lineWidth = stemW;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    const steps = Math.max(12, Math.floor(len * density));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const taper = 1.0 - t * 0.42;
      for (let side = -1; side <= 1; side += 2) {
        const spread = (0.48 + rng() * 0.56) * side;
        const nAng = ang + spread;
        const nLen = needleLen * taper * (0.78 + rng() * 0.44);
        const nx = px + Math.cos(nAng) * nLen;
        const ny = py + Math.sin(nAng) * nLen;
        const tone = rng();
        let r: number;
        let g: number;
        let b: number;
        if (snowWhite) {
          // Pure snow-white frosted needles with subtle icy-blue underside depth
          r = Math.round(216 + tone * 34 + t * 8);
          g = Math.round(228 + tone * 25 + t * 6);
          b = Math.round(238 + tone * 17 + t * 5);
        } else {
          r = Math.round(92 + tone * 42 + t * 22);
          g = Math.round(140 + tone * 52 + t * 26);
          b = Math.round(98 + tone * 34 + t * 18);
        }
        ctx.strokeStyle = `rgb(${Math.min(255, r)},${Math.min(255, g)},${Math.min(255, b)})`;
        ctx.lineWidth = (snowWhite ? 2.4 : 2.0) + rng() * 1.4;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }
    }
  }

  const stemX0 = 256;
  const stemY0 = 498;
  const stemX1 = 256;
  const stemY1 = 22;
  const subBranches = [
    { t: 0.08, ang: -1.02, len: 175, nLen: 36 },
    { t: 0.1, ang: 1.0, len: 178, nLen: 36 },
    { t: 0.2, ang: -0.92, len: 196, nLen: 36 },
    { t: 0.22, ang: 0.9, len: 194, nLen: 36 },
    { t: 0.34, ang: -0.82, len: 198, nLen: 35 },
    { t: 0.36, ang: 0.8, len: 195, nLen: 35 },
    { t: 0.48, ang: -0.74, len: 184, nLen: 32 },
    { t: 0.5, ang: 0.72, len: 182, nLen: 32 },
    { t: 0.62, ang: -0.64, len: 158, nLen: 30 },
    { t: 0.64, ang: 0.62, len: 154, nLen: 30 },
    { t: 0.75, ang: -0.54, len: 120, nLen: 28 },
    { t: 0.76, ang: 0.52, len: 118, nLen: 28 },
    { t: 0.86, ang: -0.44, len: 80, nLen: 24 },
    { t: 0.87, ang: 0.44, len: 78, nLen: 24 },
  ];

  subBranches.forEach((sb) => {
    const sx = stemX0 + (stemX1 - stemX0) * sb.t;
    const sy = stemY0 + (stemY1 - stemY0) * sb.t;
    const ang = -Math.PI * 0.5 + sb.ang;
    const ex = sx + Math.cos(ang) * sb.len;
    const ey = sy + Math.sin(ang) * sb.len;
    drawConiferShoot(sx, sy, ex, ey, 4.4 * (1 - sb.t * 0.45), sb.nLen, 0.52);

    if (sb.len > 110) {
      const mx = sx + (ex - sx) * 0.44;
      const my = sy + (ey - sy) * 0.44;
      const subAng1 = ang + (sb.ang > 0 ? 0.52 : -0.52);
      const subAng2 = ang + (sb.ang > 0 ? -0.42 : 0.42);
      drawConiferShoot(
        mx,
        my,
        mx + Math.cos(subAng1) * (sb.len * 0.52),
        my + Math.sin(subAng1) * (sb.len * 0.52),
        2.5,
        28,
        0.46
      );
      drawConiferShoot(
        mx,
        my,
        mx + Math.cos(subAng2) * (sb.len * 0.45),
        my + Math.sin(subAng2) * (sb.len * 0.45),
        2.2,
        25,
        0.44
      );
    }
  });

  drawConiferShoot(stemX0, stemY0, stemX1, stemY1, 7.5, 38, 0.56);
  ctx.restore();
  applyAlphaColorBleed(
    canvas,
    snowWhite ? 236 : 112,
    snowWhite ? 244 : 162,
    snowWhite ? 250 : 116,
    size >= 1024 ? 6 : 10
  );

  if (!snowWhite && targetSize === 512) {
    alphaCache.pine = ctx.getImageData(0, 0, size, size).data;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createProceduralBroadleafTexture(
  alphaCache: AlphaMaskCache,
  anisotropy: number,
  snowWhite = false,
  targetSize = 512
): THREE.CanvasTexture {
  const size = Math.max(128, Math.round(targetSize));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const scaleFactor = size / 512;
  ctx.save();
  ctx.scale(scaleFactor, scaleFactor);
  const rng = mulberry32(6331);

  ctx.strokeStyle = snowWhite ? "#b4c0ca" : "#8a7866";
  ctx.lineCap = "round";
  const twigs = [
    [256, 345, 256, 155, 5.5],
    [256, 280, 145, 215, 3.8],
    [256, 275, 368, 210, 3.8],
    [256, 225, 165, 130, 3.2],
    [256, 220, 348, 128, 3.2],
    [256, 315, 172, 355, 3.0],
    [256, 315, 340, 355, 3.0],
  ];
  twigs.forEach(([x0, y0, x1, y1, w]) => {
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  });

  function drawDetailedLeaf(
    cx: number,
    cy: number,
    ang: number,
    len: number,
    wid: number,
    palette: [string, string, string]
  ) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);

    ctx.strokeStyle = snowWhite ? "#cdd8e0" : "#a3a895";
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(0, -4);
    ctx.stroke();

    const grad = ctx.createLinearGradient(0, 0, 0, -len);
    grad.addColorStop(0, palette[0]);
    grad.addColorStop(0.55, palette[1]);
    grad.addColorStop(1, palette[2]);
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(wid * 0.95, -len * 0.22, wid * 0.88, -len * 0.72, 0, -len);
    ctx.bezierCurveTo(-wid * 0.88, -len * 0.72, -wid * 0.95, -len * 0.22, 0, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = snowWhite
      ? "rgba(255, 255, 255, 0.75)"
      : "rgba(245, 250, 238, 0.45)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(0, -len * 0.9);
    ctx.stroke();

    ctx.lineWidth = 1.0;
    for (let v = 0.22; v <= 0.78; v += 0.18) {
      const y = -len * v;
      const span = wid * Math.sin(v * Math.PI) * 0.62;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(span, y - len * 0.12);
      ctx.moveTo(0, y);
      ctx.lineTo(-span, y - len * 0.12);
      ctx.stroke();
    }
    ctx.restore();
  }

  const leafPalettes: Array<[string, string, string]> = snowWhite
    ? [
        ["#d4e3ee", "#edf5fa", "#ffffff"],
        ["#dce8f2", "#f2f8fc", "#ffffff"],
        ["#e2edf5", "#f6faff", "#ffffff"],
        ["#c8dae8", "#e5f0f8", "#f7fbff"],
      ]
    : [
        ["#8c9684", "#b2beaa", "#d4decb"],
        ["#96a08d", "#becab4", "#dde8d4"],
        ["#9da692", "#c6d1bc", "#e6f0dc"],
        ["#7f8a78", "#a4b09c", "#c6d1be"],
      ];

  const leafNodes: Array<{ x: number; y: number; ang: number; l: number; w: number }> = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    leafNodes.push({
      x: 256 + Math.cos(a) * 105,
      y: 256 + Math.sin(a) * 105,
      ang: a + Math.PI * 0.5,
      l: 96,
      w: 44,
    });
  }
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + 0.25;
    leafNodes.push({
      x: 256 + Math.cos(a) * 58,
      y: 256 + Math.sin(a) * 58,
      ang: a + Math.PI * 0.5,
      l: 88,
      w: 41,
    });
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.5;
    leafNodes.push({
      x: 256 + Math.cos(a) * 18,
      y: 256 + Math.sin(a) * 18,
      ang: a + Math.PI * 0.5,
      l: 78,
      w: 38,
    });
  }

  leafNodes.forEach((ln, idx) => {
    const jx = (rng() - 0.5) * 16;
    const jy = (rng() - 0.5) * 16;
    const jAng = (rng() - 0.5) * 0.28;
    const sc = 0.88 + rng() * 0.25;
    const palIdx = idx < 12 ? 3 : Math.floor(rng() * leafPalettes.length);
    drawDetailedLeaf(
      ln.x + jx,
      ln.y + jy,
      ln.ang + jAng,
      ln.l * sc,
      ln.w * sc,
      leafPalettes[palIdx]
    );
  });

  ctx.restore();
  applyAlphaColorBleed(
    canvas,
    snowWhite ? 240 : 178,
    snowWhite ? 247 : 190,
    snowWhite ? 252 : 170,
    size >= 1024 ? 6 : 10
  );
  if (!snowWhite && targetSize === 512) {
    alphaCache.broadleaf = ctx.getImageData(0, 0, size, size).data;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Tileable Voronoi cellular distance helper for Cracked Ice & Magma crust plates.
 */
function tileableVoronoiEdge(
  u: number,
  v: number,
  cells: number,
  seed: number
): { edgeDist: number; cellId: number } {
  const px = (((u % 1) + 1) % 1) * cells;
  const py = (((v % 1) + 1) % 1) * cells;
  const ix = Math.floor(px);
  const iy = Math.floor(py);

  let d1 = 99;
  let d2 = 99;
  let bestId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = (ix + dx + cells) % cells;
      const cy = (iy + dy + cells) % cells;
      const jx = hash2D(cx, cy, seed) * 0.78 + 0.11;
      const jy = hash2D(cx, cy, seed + 79) * 0.78 + 0.11;
      const fx = ix + dx + jx - px;
      const fy = iy + dy + jy - py;
      const d = Math.hypot(fx, fy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestId = hash2D(cx, cy, seed + 193);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { edgeDist: d2 - d1, cellId: bestId };
}

function createCrackedIceTextures(anisotropy: number, size = 512) {
  const bumpArr = new Float32Array(size * size);
  const map = buildPixelTexture(
    size,
    (u, v, x, y) => {
      const warpX = (tileableFbm(u, v, 5, 5, 7101, 3) - 0.5) * 0.055;
      const warpY = (tileableFbm(u, v, 5, 5, 7127, 3) - 0.5) * 0.055;
      const vor1 = tileableVoronoiEdge(u + warpX, v + warpY, 7, 7207);
      const vor2 = tileableVoronoiEdge(u - warpX * 0.7, v + warpY * 0.7, 15, 7253);
      const frost = tileableFbm(u, v, 10, 10, 7309, 4);
      const majorCrack = 1.0 - smoothstep(vor1.edgeDist / 0.048);
      const hairlineCrack = (1.0 - smoothstep(vor2.edgeDist / 0.025)) * 0.65;
      const crack = Math.min(1, majorCrack + hairlineCrack);

      bumpArr[y * size + x] = Math.max(0, 0.75 - crack * 0.65 + frost * 0.18);

      // Deep glacial cyan-blue under translucent frosty plates + bright white cracks
      const plateShift = (vor1.cellId - 0.5) * 26;
      let r = 148 + frost * 48 + plateShift * 0.7;
      let g = 198 + frost * 36 + plateShift * 0.8;
      let b = 226 + frost * 24 + plateShift * 0.5;

      // Cracks catch sharp snow/air refraction (bright white) with dark shadow edge
      const darkRim = smoothstep(vor1.edgeDist / 0.09) * (1 - smoothstep(vor1.edgeDist / 0.16));
      r = r * (1 - darkRim * 0.22) + crack * (255 - r);
      g = g * (1 - darkRim * 0.15) + crack * (255 - g);
      b = b * (1 - darkRim * 0.08) + crack * (255 - b);
      return [r, g, b];
    },
    true,
    anisotropy
  );
  return { map, bump: buildBumpFromHeightArray(size, bumpArr) };
}

function createQuicksandTextures(anisotropy: number, size = 512) {
  const bumpArr = new Float32Array(size * size);
  const map = buildPixelTexture(
    size,
    (u, v, x, y) => {
      const dx = u - 0.5;
      const dy = v - 0.5;
      const rDist = Math.hypot(dx, dy);
      const theta = Math.atan2(dy, dx);
      const turb = tileableFbm(u, v, 6, 6, 8101, 4);
      const fineSand = hash2D(x, y, 8171);

      // Concentric swirling sand-mud vortex rings pulling inward
      const spiral = Math.sin(rDist * 42.0 - theta * 3.0 + turb * 5.2) * 0.5 + 0.5;
      const subSwirl = Math.cos(rDist * 24.0 - theta * 2.0 - turb * 3.4) * 0.5 + 0.5;
      const sinkDarken = 1.0 - smoothstep(rDist / 0.48) * 0.25;
      const hVal = Math.min(1, Math.max(0, spiral * 0.52 + subSwirl * 0.24 + turb * 0.24));
      bumpArr[y * size + x] = hVal;

      const r = (156 + hVal * 68 + (fineSand - 0.5) * 18) * (0.82 + 0.18 * (1 - sinkDarken));
      const g = (118 + hVal * 56 + (fineSand - 0.5) * 14) * (0.82 + 0.18 * (1 - sinkDarken));
      const b = (68 + hVal * 38 + (fineSand - 0.5) * 10) * (0.82 + 0.18 * (1 - sinkDarken));
      return [r, g, b];
    },
    true,
    anisotropy
  );
  return { map, bump: buildBumpFromHeightArray(size, bumpArr) };
}

function createMurkyBogTextures(anisotropy: number, size = 512) {
  const bumpArr = new Float32Array(size * size);
  const map = buildPixelTexture(
    size,
    (u, v, x, y) => {
      const peat = tileableFbm(u, v, 5, 5, 6101, 4);
      const algae = tileableFbm(u, v, 14, 14, 6133, 3);
      const scum = tileableFbm(u, v, 36, 36, 6173, 2);
      const duckweed = hash2D(x, y, 6211);
      const hVal = peat * 0.5 + algae * 0.35 + scum * 0.15;
      bumpArr[y * size + x] = hVal;

      let r = 36 + peat * 34 + algae * 26;
      let g = 52 + peat * 44 + algae * 48;
      let b = 30 + peat * 24 + algae * 18;
      // Floating olive-green duckweed & swamp algae flecks
      if (algae > 0.62 && scum > 0.56) {
        r = r * 0.45 + 78 * 0.55;
        g = g * 0.45 + 118 * 0.55;
        b = b * 0.45 + 52 * 0.55;
      }
      if (duckweed > 0.965) {
        r += 26;
        g += 46;
        b += 14;
      }
      return [r, g, b];
    },
    true,
    anisotropy
  );
  return { map, bump: buildBumpFromHeightArray(size, bumpArr) };
}

function createMagmaTextures(anisotropy: number, size = 512) {
  const bumpArr = new Float32Array(size * size);
  const emissiveCanvas = document.createElement("canvas");
  emissiveCanvas.width = size;
  emissiveCanvas.height = size;
  const eCtx = emissiveCanvas.getContext("2d")!;
  const eImg = eCtx.createImageData(size, size);
  const eData = eImg.data;

  const map = buildPixelTexture(
    size,
    (u, v, x, y) => {
      const warpX = (tileableFbm(u, v, 5, 5, 9103, 3) - 0.5) * 0.09;
      const warpY = (tileableFbm(u, v, 5, 5, 9137, 3) - 0.5) * 0.09;
      const vor = tileableVoronoiEdge(u + warpX, v + warpY, 6, 9209);
      const flow = tileableFbm(u, v, 10, 10, 9257, 4);

      const crack = 1.0 - smoothstep(vor.edgeDist / 0.13);
      const hotCore = 1.0 - smoothstep(vor.edgeDist / 0.045);
      const glow = Math.min(1, crack * (0.7 + flow * 0.45) + hotCore * 0.4);

      bumpArr[y * size + x] = Math.max(0, 0.85 - glow * 0.72 + (flow - 0.5) * 0.15);

      // Dark cooled basalt crust vs blazing orange-yellow molten veins
      const crustR = 30 + flow * 24;
      const crustG = 24 + flow * 18;
      const crustB = 26 + flow * 18;

      const lavaR = 255;
      const lavaG = Math.round(78 + hotCore * 162);
      const lavaB = Math.round(12 + hotCore * 96);

      const r = crustR * (1 - glow) + lavaR * glow;
      const g = crustG * (1 - glow) + lavaG * glow;
      const b = crustB * (1 - glow) + lavaB * glow;

      const idx = (y * size + x) * 4;
      eData[idx] = Math.min(255, Math.round(lavaR * glow));
      eData[idx + 1] = Math.min(255, Math.round(lavaG * glow));
      eData[idx + 2] = Math.min(255, Math.round(lavaB * glow));
      eData[idx + 3] = 255;

      return [r, g, b];
    },
    true,
    anisotropy
  );

  eCtx.putImageData(eImg, 0, 0);
  const emissive = new THREE.CanvasTexture(emissiveCanvas);
  emissive.wrapS = THREE.RepeatWrapping;
  emissive.wrapT = THREE.RepeatWrapping;
  emissive.anisotropy = anisotropy;
  emissive.colorSpace = THREE.SRGBColorSpace;
  emissive.needsUpdate = true;

  return { map, emissive, bump: buildBumpFromHeightArray(size, bumpArr) };
}

function createCactusTextures(anisotropy: number, size = 256) {
  const bumpArr = new Float32Array(size * size);
  const map = buildPixelTexture(
    size,
    (u, v, x, y) => {
      // 12 vertical saguaro ribs + fine pale spine areoles on ridge crests
      const ribWave = Math.sin(u * Math.PI * 2 * 12) * 0.5 + 0.5;
      const skin = tileableFbm(u, v, 8, 8, 4409, 3);
      const ridgeCrest = smoothstep((ribWave - 0.86) / 0.14);
      const spineDot =
        ridgeCrest * smoothstep((Math.sin(v * Math.PI * 2 * 24) - 0.88) / 0.12);
      bumpArr[y * size + x] = ribWave * 0.72 + skin * 0.28;

      let r = 58 + ribWave * 34 + skin * 22;
      let g = 112 + ribWave * 48 + skin * 26;
      let b = 56 + ribWave * 24 + skin * 16;

      if (spineDot > 0.2) {
        r = r * (1 - spineDot * 0.7) + 225 * spineDot * 0.7;
        g = g * (1 - spineDot * 0.7) + 216 * spineDot * 0.7;
        b = b * (1 - spineDot * 0.7) + 178 * spineDot * 0.7;
      }
      return [r, g, b];
    },
    true,
    anisotropy
  );
  return { map, bump: buildBumpFromHeightArray(size, bumpArr) };
}

function createBasaltTextures(anisotropy: number, size = 256) {
  const bumpArr = new Float32Array(size * size);
  const map = buildPixelTexture(
    size,
    (u, v, x, y) => {
      const grain = tileableFbm(u, v, 10, 10, 5107, 4);
      const vertStriation = tileableFbm(u, v, 24, 4, 5153, 3);
      const speck = hash2D(x, y, 5189);
      const hVal = grain * 0.55 + vertStriation * 0.45;
      bumpArr[y * size + x] = hVal;
      const base = 42 + hVal * 44 + (speck - 0.5) * 18;
      return [base + 4, base + 2, base + 5];
    },
    true,
    anisotropy
  );
  return { map, bump: buildBumpFromHeightArray(size, bumpArr) };
}

function createLilypadTexture(
  anisotropy: number,
  size = 256
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.5);
  grad.addColorStop(0.0, "#7ab04c");
  grad.addColorStop(0.45, "#4c8a38");
  grad.addColorStop(0.88, "#34692c");
  grad.addColorStop(1.0, "#5e7a34");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Radial botanical veins
  ctx.strokeStyle = "rgba(176, 224, 114, 0.48)";
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    const midX = cx + Math.cos(a) * size * 0.28;
    const midY = cy + Math.sin(a) * size * 0.28;
    ctx.lineTo(midX, midY);
    ctx.lineTo(cx + Math.cos(a + 0.14) * size * 0.47, cy + Math.sin(a + 0.14) * size * 0.47);
    ctx.moveTo(midX, midY);
    ctx.lineTo(cx + Math.cos(a - 0.14) * size * 0.47, cy + Math.sin(a - 0.14) * size * 0.47);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLotusTexture(
  anisotropy: number,
  size = 128
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, size, 0, 0);
  grad.addColorStop(0.0, "#fff5e4");
  grad.addColorStop(0.45, "#ffd4e5");
  grad.addColorStop(0.82, "#f48fb6");
  grad.addColorStop(1.0, "#e25c92");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSharedTextureLibrary(
  alphaCache: AlphaMaskCache,
  anisotropy: number
): SharedTextureLibrary {
  const barkH = new Float32Array(512 * 512);
  const bark = buildPixelTexture(
    512,
    (u, v, x, y) => {
      const warp = (tileableFbm(u, v, 4, 4, 1101, 3) - 0.5) * 0.08;
      const furrow = tileableFbm(u + warp, v, 22, 5, 1109, 4);
      const grain = tileableFbm(u, v, 48, 12, 1117, 2);
      const lichen = tileableFbm(u, v, 7, 7, 1129, 3);
      const hVal = Math.min(1, Math.max(0, furrow * 0.72 + grain * 0.28));
      barkH[y * 512 + x] = hVal;
      let r = 82 + hVal * 68;
      let g = 64 + hVal * 52;
      let b = 48 + hVal * 38;
      if (lichen > 0.74) {
        const lm = (lichen - 0.74) / 0.26;
        r = r * (1 - lm * 0.35) + 124 * lm * 0.35;
        g = g * (1 - lm * 0.35) + 144 * lm * 0.35;
        b = b * (1 - lm * 0.35) + 108 * lm * 0.35;
      }
      return [r, g, b];
    },
    true,
    anisotropy
  );
  const barkBump = buildBumpFromHeightArray(512, barkH);

  const pine = createProceduralPineTexture(alphaCache, anisotropy, false);
  const broadleaf = createProceduralBroadleafTexture(alphaCache, anisotropy, false);
  const snowPine = createProceduralPineTexture(alphaCache, anisotropy, true);
  const snowBroadleaf = createProceduralBroadleafTexture(alphaCache, anisotropy, true);

  const rockH = new Float32Array(512 * 512);
  const rock = buildPixelTexture(
    512,
    (u, v, x, y) => {
      const base = tileableFbm(u, v, 8, 8, 3301, 4);
      const crack = Math.abs(tileableFbm(u, v, 14, 14, 3313, 3) - 0.5) * 2.0;
      const speck = hash2D(x, y, 3329);
      const hVal = Math.min(1, Math.max(0, base * 0.65 + crack * 0.35));
      rockH[y * 512 + x] = hVal;
      const r = 128 + hVal * 72 + (speck - 0.5) * 26;
      const g = 130 + hVal * 70 + (speck - 0.5) * 24;
      const b = 132 + hVal * 68 + (speck - 0.5) * 22;
      return [r, g, b];
    },
    true,
    anisotropy
  );
  const rockBump = buildBumpFromHeightArray(512, rockH);

  const mudH = new Float32Array(512 * 512);
  const mud = buildPixelTexture(
    512,
    (u, v, x, y) => {
      const swirl = tileableFbm(u, v, 5, 5, 5501, 4);
      const silt = tileableFbm(u, v, 18, 18, 5519, 3);
      const micro = tileableFbm(u, v, 48, 48, 5531, 2);
      const grit = hash2D(x, y, 5557);
      const radial = Math.hypot(u - 0.5, v - 0.5);
      const ripple = Math.sin(radial * 44.0 + swirl * 6.5) * 0.5 + 0.5;
      const hVal = Math.min(
        1,
        Math.max(0, swirl * 0.42 + silt * 0.33 + micro * 0.15 + ripple * 0.1)
      );
      mudH[y * 512 + x] = hVal;
      let r = 115 + hVal * 95 + (grit - 0.5) * 18;
      let g = 112 + hVal * 92 + (grit - 0.5) * 16;
      let b = 108 + hVal * 88 + (grit - 0.5) * 14;
      if (grit > 0.96) {
        r += 28;
        g += 26;
        b += 24;
      }
      return [r, g, b];
    },
    true,
    anisotropy
  );
  const mudBump = buildBumpFromHeightArray(512, mudH);

  const ice = createCrackedIceTextures(anisotropy);
  const quicksand = createQuicksandTextures(anisotropy);
  const bog = createMurkyBogTextures(anisotropy);
  const magma = createMagmaTextures(anisotropy);
  const cactusTex = createCactusTextures(anisotropy);
  const basaltTex = createBasaltTextures(anisotropy);

  // Flowing contoured river & drawn lake water ripple textures
  const waterSize = 256;
  const waterHeights = new Float32Array(waterSize * waterSize);
  const riverWater = buildPixelTexture(
    waterSize,
    (u, v, x, y) => {
      const flow1 = tileableFbm(u, v, 8, 3, 731, 4);
      const flow2 = tileableFbm(u + 0.35, v + 0.15, 16, 6, 811, 3);
      const streak =
        Math.sin((u * 14 + flow1 * 4.5) * Math.PI * 2) * 0.5 + 0.5;
      const foam = smoothstep((flow1 * 0.65 + streak * 0.35 - 0.66) / 0.28);
      const h = flow1 * 0.55 + flow2 * 0.3 + streak * 0.15;
      waterHeights[y * waterSize + x] = h;
      const base = 185 + h * 48 + foam * 26;
      return [
        Math.min(255, base * 0.88),
        Math.min(255, base * 0.96),
        Math.min(255, base * 1.02),
      ];
    },
    true,
    anisotropy
  );
  const riverWaterBump = buildBumpFromHeightArray(waterSize, waterHeights);

  // Sandstone striated rock
  const ssHeights = new Float32Array(256 * 256);
  const sandstone = buildPixelTexture(
    256,
    (u, v, x, y) => {
      const strata =
        Math.sin(v * Math.PI * 14 + tileableFbm(u, v, 3, 3, 901, 2) * 3.0) *
          0.5 +
        0.5;
      const grit = hash2D(x, y, 907);
      const h = strata * 0.72 + grit * 0.28;
      ssHeights[y * 256 + x] = h;
      return [176 + h * 54, 118 + h * 44, 72 + h * 30];
    },
    true,
    anisotropy
  );
  const sandstoneBump = buildBumpFromHeightArray(256, ssHeights);

  // Layered slate texture
  const slHeights = new Float32Array(256 * 256);
  const slate = buildPixelTexture(
    256,
    (u, v, x, y) => {
      const grain = tileableFbm(u, v, 4, 12, 919, 3);
      const cleavage =
        Math.sin(v * Math.PI * 22 + grain * 2.2) * 0.5 + 0.5;
      const h = grain * 0.55 + cleavage * 0.45;
      slHeights[y * 256 + x] = h;
      return [78 + h * 42, 86 + h * 44, 98 + h * 46];
    },
    true,
    anisotropy
  );
  const slateBump = buildBumpFromHeightArray(256, slHeights);

  // Quartz Crystal translucent striated facets
  const crystal = buildPixelTexture(
    256,
    (u, v) => {
      const facet = tileableFbm(u, v, 6, 4, 937, 3);
      const sheen = Math.pow(
        Math.max(0, Math.sin((u + v * 0.4) * Math.PI * 8)),
        3
      );
      return [
        Math.min(255, 160 + facet * 55 + sheen * 40),
        Math.min(255, 218 + facet * 28 + sheen * 18),
        Math.min(255, 238 + facet * 16 + sheen * 12),
      ];
    },
    true,
    anisotropy
  );

  // Volcanic Obsidian glassy fracture streaks
  const obsidian = buildPixelTexture(
    256,
    (u, v) => {
      const conchoidal = tileableFbm(u, v, 5, 5, 953, 3);
      const gleam = Math.pow(
        Math.max(0, Math.sin((u * 3 - v * 2 + conchoidal) * Math.PI * 4)),
        4
      );
      return [
        28 + conchoidal * 22 + gleam * 32,
        24 + conchoidal * 20 + gleam * 38,
        38 + conchoidal * 28 + gleam * 52,
      ];
    },
    true,
    anisotropy
  );

  return {
    bark,
    barkBump,
    pine,
    broadleaf,
    snowPine,
    snowBroadleaf,
    rock,
    rockBump,
    basalt: basaltTex.map,
    basaltBump: basaltTex.bump,
    sandstone,
    sandstoneBump,
    slate,
    slateBump,
    crystal,
    obsidian,
    cactus: cactusTex.map,
    cactusBump: cactusTex.bump,
    lilypad: createLilypadTexture(anisotropy),
    lotus: createLotusTexture(anisotropy),
    mud,
    mudBump,
    poolIce: ice.map,
    poolIceBump: ice.bump,
    poolQuicksand: quicksand.map,
    poolQuicksandBump: quicksand.bump,
    poolBog: bog.map,
    poolBogBump: bog.bump,
    poolMagma: magma.map,
    poolMagmaEmissive: magma.emissive,
    poolMagmaBump: magma.bump,
    riverWater,
    riverWaterBump,
    particle: createSoftParticleTexture(),
  };
}

function extractTiledImageSampler(
  canvas: HTMLCanvasElement | null,
  repeats: number
) {
  if (!canvas) return null;
  const w = canvas.width;
  const h = canvas.height;
  const data = canvas.getContext("2d")!.getImageData(0, 0, w, h).data;
  return function (u: number, v: number, outColor: THREE.Color) {
    const su = ((((u * repeats) % 1) + 1) % 1) * w;
    const sv = ((((v * repeats) % 1) + 1) % 1) * h;
    const x0 = Math.floor(su) % w;
    const y0 = Math.floor(sv) % h;
    const x1 = (x0 + 1) % w;
    const y1 = (y0 + 1) % h;
    const fx = su - Math.floor(su);
    const fy = sv - Math.floor(sv);

    const i00 = (y0 * w + x0) * 4;
    const i10 = (y0 * w + x1) * 4;
    const i01 = (y1 * w + x0) * 4;
    const i11 = (y1 * w + x1) * 4;

    const r =
      ((data[i00] * (1 - fx) + data[i10] * fx) * (1 - fy) +
        (data[i01] * (1 - fx) + data[i11] * fx) * fy) /
      255;
    const g =
      ((data[i00 + 1] * (1 - fx) + data[i10 + 1] * fx) * (1 - fy) +
        (data[i01 + 1] * (1 - fx) + data[i11 + 1] * fx) * fy) /
      255;
    const b =
      ((data[i00 + 2] * (1 - fx) + data[i10 + 2] * fx) * (1 - fy) +
        (data[i01 + 2] * (1 - fx) + data[i11 + 2] * fx) * fy) /
      255;
    outColor.setRGB(r, g, b);
  };
}

function prepareZoneTerrainBaker(
  evaluator: TerrainEvaluator,
  zone: ZoneConfig,
  customTerrain: HTMLCanvasElement | null,
  customPath: HTMLCanvasElement | null,
  forcedSize?: number
) {
  const zoneCount = evaluator.activeZones.length;
  const size =
    forcedSize !== undefined
      ? Math.max(256, Math.min(4096, Math.round(forcedSize)))
      : zoneCount <= 1
      ? 1024
      : zoneCount <= 4
      ? 640
      : zoneCount <= 16
      ? 384
      : 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const seed = evaluator.state.seed;
  const zc = getZoneCenter(zone.gx, zone.gz);
  const half = ZONE_SIZE * 0.5;
  const minX = zc.x - half;
  const minZ = zc.z - half;

  const halfPath = evaluator.state.pathWidth * 0.5;
  const zPaths = evaluator.pathDefs.filter((d) => d.axis === "z");
  const xPaths = evaluator.pathDefs.filter((d) => d.axis === "x");

  const xPathTables = xPaths.map((def) => {
    const coords = new Float32Array(size);
    const invSlopes = new Float32Array(size);
    for (let px = 0; px < size; px++) {
      const wx = minX + (px / (size - 1)) * ZONE_SIZE;
      coords[px] = evaluator.evalPathCoord(def, wx);
      const dc =
        evaluator.evalPathCoord(def, wx + 0.5) -
        evaluator.evalPathCoord(def, wx - 0.5);
      invSlopes[px] = 1.0 / Math.hypot(1, dc);
    }
    return {
      coords,
      invSlopes,
      halfW: halfPath * def.widthMult,
      suppressZones: def.suppressZones,
    };
  });

  const zonePuddles = evaluator.puddleSites.filter(
    (s) =>
      Math.abs(s.x - zc.x) < half + s.craterR * 1.4 &&
      Math.abs(s.z - zc.z) < half + s.craterR * 1.4
  );

  const maxX = minX + ZONE_SIZE;
  const maxZ = minZ + ZONE_SIZE;
  const zoneLocalPaths = evaluator.zonePaths.filter(
    (zp) =>
      zp.maxX >= minX && zp.minX <= maxX && zp.maxZ >= minZ && zp.minZ <= maxZ
  );
  const zoneManualPaths = evaluator.manualPaths.filter(
    (mp) =>
      mp.maxX >= minX && mp.minX <= maxX && mp.maxZ >= minZ && mp.minZ <= maxZ
  );
  const hasShoreFeatures =
    evaluator.evaluatedRivers.some(
      (r) =>
        r.maxX >= minX && r.minX <= maxX && r.maxZ >= minZ && r.minZ <= maxZ
    ) ||
    evaluator.drawnWaters.some(
      (w) =>
        w.maxX >= minX && w.minX <= maxX && w.maxZ >= minZ && w.minZ <= maxZ
    );

  const grassRepeats = Math.max(2, Math.round(evaluator.state.groundTiling * 0.75));
  const aiGrassSampler = extractTiledImageSampler(customTerrain, grassRepeats);
  const aiPathSampler = extractTiledImageSampler(
    customPath,
    Math.round(grassRepeats * 1.15)
  );

  // Canyon strata palette colors
  const strataLight = new THREE.Color(0xe6be8a);
  const strataOchre = new THREE.Color(0xc97b42);
  const strataTerracotta = new THREE.Color(0x944326);
  const strataDark = new THREE.Color(0x633220);

  const tmp = new THREE.Color();
  const cPrim = new THREE.Color();
  const cSec = new THREE.Color();
  const cAcc = new THREE.Color();
  const cLit = new THREE.Color();
  const cPathSoil = new THREE.Color();
  const cPathEdge = new THREE.Color();
  const cRim = new THREE.Color();
  const cMud = new THREE.Color();
  const pathCol = new THREE.Color();
  const mudCol = new THREE.Color();
  const strataCol = new THREE.Color();
  const mtnRock = new THREE.Color(0x6e7378);
  const mtnSlate = new THREE.Color(0x4b5158);
  const mtnSnow = new THREE.Color(0xf0f6fc);
  const volcAsh = new THREE.Color(0x2d2729);
  const volcScoria = new THREE.Color(0x4f3830);
  const volcEmber = new THREE.Color(0xd94b1e);
  const mudApron = new THREE.Color(0x827565);
  const mudWetRim = new THREE.Color(0x3f3125);
  const landformCol = new THREE.Color();
  const scratch = new THREE.Color();

  const renderRow = (py: number) => {
    const v = py / (size - 1);
    const worldZ = minZ + v * ZONE_SIZE;

    const rowZPaths = zPaths.map((def) => {
      const cx = evaluator.evalPathCoord(def, worldZ);
      const dc =
        evaluator.evalPathCoord(def, worldZ + 0.5) -
        evaluator.evalPathCoord(def, worldZ - 0.5);
      return {
        cx,
        invSlope: 1.0 / Math.hypot(1, dc),
        halfW: halfPath * def.widthMult,
        suppressZones: def.suppressZones,
      };
    });

    const rowPuddles = zonePuddles.filter(
      (s) => Math.abs(worldZ - s.z) < s.craterR * 1.38
    );

    for (let px = 0; px < size; px++) {
      const u = px / (size - 1);
      const worldX = minX + u * ZONE_SIZE;

      const weights = evaluator.getBiomeBlendAt(worldX, worldZ);
      cPrim.setRGB(0, 0, 0);
      cSec.setRGB(0, 0, 0);
      cAcc.setRGB(0, 0, 0);
      cLit.setRGB(0, 0, 0);
      cPathSoil.setRGB(0, 0, 0);
      cPathEdge.setRGB(0, 0, 0);
      cRim.setRGB(0, 0, 0);
      cMud.setRGB(0, 0, 0);
      let duneW = 0;
      let strataW = 0;

      for (let bi = 0; bi < weights.length; bi++) {
        const b = weights[bi].biome;
        const w = weights[bi].weight;
        duneW += b.duneWeight * w;
        strataW += b.strataWeight * w;

        scratch.setHex(b.groundPrimary);
        cPrim.r += scratch.r * w;
        cPrim.g += scratch.g * w;
        cPrim.b += scratch.b * w;

        scratch.setHex(b.groundSecondary);
        cSec.r += scratch.r * w;
        cSec.g += scratch.g * w;
        cSec.b += scratch.b * w;

        scratch.setHex(b.groundAccent);
        cAcc.r += scratch.r * w;
        cAcc.g += scratch.g * w;
        cAcc.b += scratch.b * w;

        scratch.setHex(b.groundLitter);
        cLit.r += scratch.r * w;
        cLit.g += scratch.g * w;
        cLit.b += scratch.b * w;

        scratch.setHex(b.pathSoil);
        cPathSoil.r += scratch.r * w;
        cPathSoil.g += scratch.g * w;
        cPathSoil.b += scratch.b * w;

        scratch.setHex(b.pathEdge);
        cPathEdge.r += scratch.r * w;
        cPathEdge.g += scratch.g * w;
        cPathEdge.b += scratch.b * w;

        scratch.setHex(b.craterRim);
        cRim.r += scratch.r * w;
        cRim.g += scratch.g * w;
        cRim.b += scratch.b * w;

        scratch.setHex(b.craterMud);
        cMud.r += scratch.r * w;
        cMud.g += scratch.g * w;
        cMud.b += scratch.b * w;
      }

      const macroPatch =
        fbm2D(worldX * 0.065, worldZ * 0.065, seed + 303, 3) * 0.5 + 0.5;
      const microPatch = valueNoise2D(worldX * 0.48, worldZ * 0.48, seed + 419);
      const fineTurf = valueNoise2D(worldX * 2.1, worldZ * 2.1, seed + 521);
      const speckle = hash2D(Math.round(worldX * 8), Math.round(worldZ * 8), seed + 701);

      if (aiGrassSampler) {
        aiGrassSampler(u, v, tmp);
      } else {
        const clearingMask =
          1.0 - smoothstep((Math.hypot(worldX - zc.x, worldZ - zc.z) - 6.0) / 14.0);
        tmp
          .copy(cPrim)
          .lerp(cSec, Math.min(1, Math.max(0, macroPatch * 1.25)));
        tmp.lerp(cAcc, microPatch * 0.52 + clearingMask * 0.25);
        const litterMask =
          Math.max(0, 1.0 - clearingMask * 1.2) *
          Math.max(0, (0.48 - macroPatch) * 1.55);
        if (litterMask > 0.01) tmp.lerp(cLit, Math.min(0.55, litterMask));

        // Wind-blown sand dune ripple texture in Desert biomes
        if (duneW > 0.05) {
          const ripple =
            Math.sin(worldX * 2.4 + worldZ * 1.3 + macroPatch * 4.5) * 0.5 + 0.5;
          const rShift = (ripple - 0.5) * 0.095 * duneW;
          tmp.r = Math.min(1, Math.max(0, tmp.r + rShift * 1.05));
          tmp.g = Math.min(1, Math.max(0, tmp.g + rShift * 0.92));
          tmp.b = Math.min(1, Math.max(0, tmp.b + rShift * 0.65));
        }

        // Sedimentary canyon strata bands keyed to elevation
        if (strataW > 0.05) {
          const elev = evaluator.getTerrainHeight(worldX, worldZ);
          const bandPhase = (elev * 0.85 + macroPatch * 0.65) % 4;
          const bNorm = ((bandPhase % 4) + 4) % 4;
          if (bNorm < 1) {
            strataCol.copy(strataDark).lerp(strataTerracotta, bNorm);
          } else if (bNorm < 2) {
            strataCol.copy(strataTerracotta).lerp(strataOchre, bNorm - 1);
          } else if (bNorm < 3) {
            strataCol.copy(strataOchre).lerp(strataLight, bNorm - 2);
          } else {
            strataCol.copy(strataLight).lerp(strataDark, bNorm - 3);
          }
          const bandMix = Math.min(0.68, strataW * (0.35 + 0.35 * Math.abs(Math.sin(elev * 2.2))));
          tmp.lerp(strataCol, bandMix);
        }

        const detailScale =
          0.55 + evaluator.getTerrainParamsAt(worldX, worldZ).detail * 0.9;
        const bladeShift =
          ((fineTurf - 0.5) * 0.08 + (speckle - 0.5) * 0.05) * detailScale;
        tmp.r = Math.min(1, Math.max(0, tmp.r + bladeShift * 0.85));
        tmp.g = Math.min(1, Math.max(0, tmp.g + bladeShift));
        tmp.b = Math.min(1, Math.max(0, tmp.b + bladeShift * 0.72));
      }

      // Drawn Landforms shading (Mountains, Mud Volcanoes, Volcanoes)
      const lf = evaluator.getLandformVisualAt(worldX, worldZ);
      if (lf) {
        if (lf.mountainW > 0.005) {
          const rockMix = Math.min(
            1,
            Math.max(
              0,
              (lf.mountainElevNorm - 0.16 + (macroPatch - 0.5) * 0.18) * 1.9
            )
          );
          if (rockMix > 0.01) {
            landformCol.copy(mtnSlate).lerp(mtnRock, microPatch * 0.8 + 0.1);
            tmp.lerp(landformCol, rockMix * lf.mountainW * 0.92);
          }
          const snowMix = Math.min(
            1,
            Math.max(
              0,
              (lf.mountainElevNorm - 0.62 + (macroPatch - 0.5) * 0.16) * 2.8
            )
          );
          if (snowMix > 0.01) {
            tmp.lerp(mtnSnow, smoothstep(snowMix) * lf.mountainW * 0.94);
          }
        }
        if (lf.mudVolcanoW > 0.005) {
          landformCol.copy(mudApron).lerp(mudWetRim, lf.mudVolcanoInner * 0.85 + microPatch * 0.18);
          const mBlend = Math.min(0.95, Math.pow(lf.mudVolcanoW, 0.72) * 0.95);
          tmp.lerp(landformCol, mBlend);
        }
        if (lf.volcanoW > 0.005) {
          landformCol.copy(volcAsh).lerp(volcScoria, macroPatch * 0.55 + lf.volcanoInner * 0.35);
          if (lf.volcanoInner > 0.25) {
            landformCol.lerp(volcEmber, Math.pow(lf.volcanoInner, 2.2) * 0.75);
          }
          const vBlend = Math.min(0.96, Math.pow(lf.volcanoW, 0.68) * 0.96);
          tmp.lerp(landformCol, vBlend);
        }
      }

      // Winding footpaths (with per-zone suppression & mountain avoidance)
      const mtnPathSuppress = evaluator.getMountainSuppressionAt(
        worldX,
        worldZ,
        0.8
      );
      const procPathKeep = 1.0 - mtnPathSuppress;
      let pathMask = 0;

      if (procPathKeep > 0.005) {
        for (let i = 0; i < rowZPaths.length; i++) {
          const rp = rowZPaths[i];
          const d = Math.abs(worldX - rp.cx) * rp.invSlope;
          if (d < rp.halfW * 1.5 + 0.35) {
            const suppress =
              rp.suppressZones.length > 0
                ? evalSuppressRects(worldX, worldZ, rp.suppressZones)
                : 0;
            const m =
              (1.0 -
                smoothstep((d - rp.halfW * 0.65) / (rp.halfW * 0.85 + 0.35))) *
              (1 - suppress) *
              procPathKeep;
            if (m > pathMask) pathMask = m;
          }
        }
        for (let i = 0; i < xPathTables.length; i++) {
          const xp = xPathTables[i];
          const d = Math.abs(worldZ - xp.coords[px]) * xp.invSlopes[px];
          if (d < xp.halfW * 1.5 + 0.35) {
            const suppress =
              xp.suppressZones.length > 0
                ? evalSuppressRects(worldX, worldZ, xp.suppressZones)
                : 0;
            const m =
              (1.0 -
                smoothstep((d - xp.halfW * 0.65) / (xp.halfW * 0.85 + 0.35))) *
              (1 - suppress) *
              procPathKeep;
            if (m > pathMask) pathMask = m;
          }
        }

        // Per-zone local & linked inter-zone trails
        for (let i = 0; i < zoneLocalPaths.length; i++) {
          const zp = zoneLocalPaths[i];
          if (
            worldX < zp.minX ||
            worldX > zp.maxX ||
            worldZ < zp.minZ ||
            worldZ > zp.maxZ
          ) {
            continue;
          }
          const fade =
            zp.feather > 0
              ? evalZoneFeatherMask(
                  worldX,
                  worldZ,
                  zp.cx,
                  zp.cz,
                  zp.half,
                  zp.feather
                )
              : 1.0;
          if (fade <= 0.005) continue;
          let bestSq = Infinity;
          const pts = zp.points;
          for (let j = 0; j < pts.length - 1; j++) {
            const ax = pts[j].x;
            const az = pts[j].z;
            const vx = pts[j + 1].x - ax;
            const vz = pts[j + 1].z - az;
            const lenSq = vx * vx + vz * vz;
            const t =
              lenSq > 1e-6
                ? Math.max(
                    0,
                    Math.min(
                      1,
                      ((worldX - ax) * vx + (worldZ - az) * vz) / lenSq
                    )
                  )
                : 0;
            const dx = worldX - (ax + vx * t);
            const dz = worldZ - (az + vz * t);
            const sq = dx * dx + dz * dz;
            if (sq < bestSq) bestSq = sq;
          }
          const d = Math.sqrt(bestSq);
          if (d < zp.halfWidth * 1.5 + 0.35) {
            const m =
              (1.0 -
                smoothstep(
                  (d - zp.halfWidth * 0.65) / (zp.halfWidth * 0.85 + 0.35)
                )) *
              fade *
              procPathKeep;
            if (m > pathMask) pathMask = m;
          }
        }
      }

      // Multi-level terraced mountain trails & connecting ramps (when toggled on)
      if (lf && lf.mountainW > 0.005 && evaluator.state.mountainPathsEnabled) {
        const mtnTrail = evaluator.getMountainPathMaskAt(worldX, worldZ);
        if (mtnTrail > pathMask) pathMask = mtnTrail;
      }

      // Manual hand-drawn footpaths
      for (let i = 0; i < zoneManualPaths.length; i++) {
        const mp = zoneManualPaths[i];
        if (
          worldX < mp.minX ||
          worldX > mp.maxX ||
          worldZ < mp.minZ ||
          worldZ > mp.maxZ
        ) {
          continue;
        }
        let bestSq = Infinity;
        const pts = mp.points;
        for (let j = 0; j < pts.length - 1; j++) {
          const ax = pts[j].x;
          const az = pts[j].z;
          const vx = pts[j + 1].x - ax;
          const vz = pts[j + 1].z - az;
          const lenSq = vx * vx + vz * vz;
          const t =
            lenSq > 1e-6
              ? Math.max(
                  0,
                  Math.min(1, ((worldX - ax) * vx + (worldZ - az) * vz) / lenSq)
                )
              : 0;
          const dx = worldX - (ax + vx * t);
          const dz = worldZ - (az + vz * t);
          const sq = dx * dx + dz * dz;
          if (sq < bestSq) bestSq = sq;
        }
        const d = Math.sqrt(bestSq);
        if (d < mp.halfWidth * 1.5 + 0.35) {
          const m =
            1.0 -
            smoothstep(
              (d - mp.halfWidth * 0.65) / (mp.halfWidth * 0.85 + 0.35)
            );
          if (m > pathMask) pathMask = m;
        }
      }

      if (pathMask > 0.005) {
        const pathRem = evaluator.getPathRemovalFactor(worldX, worldZ);
        if (pathRem > 0.001) {
          pathMask *= 1 - pathRem;
        }
      }

      if (pathMask > 0.005) {
        if (aiPathSampler) {
          aiPathSampler(u, v, pathCol);
          tmp.lerp(pathCol, smoothstep(pathMask));
        } else {
          const edgeBlend = smoothstep(Math.min(1, pathMask * 1.65));
          const centerBlend = smoothstep(Math.max(0, (pathMask - 0.22) / 0.78));
          pathCol.copy(cPathEdge).lerp(cPathSoil, centerBlend);
          const gritShift = (speckle - 0.5) * 0.1 + (fineTurf - 0.5) * 0.05;
          pathCol.r = Math.min(1, Math.max(0, pathCol.r + gritShift));
          pathCol.g = Math.min(1, Math.max(0, pathCol.g + gritShift * 0.92));
          pathCol.b = Math.min(1, Math.max(0, pathCol.b + gritShift * 0.82));
          if (speckle > 0.955 && centerBlend > 0.35) {
            pathCol.offsetHSL(0, -0.06, 0.1);
          }
          tmp.lerp(pathCol, edgeBlend);
        }
      }

      // Crater rim tinting
      for (let i = 0; i < rowPuddles.length; i++) {
        const s = rowPuddles[i];
        const d = Math.hypot(worldX - s.x, worldZ - s.z);
        const rimR = s.craterR * 1.28;
        if (d < rimR) {
          const t =
            1.0 -
            smoothstep((d - s.craterR * 0.55) / (rimR - s.craterR * 0.55));
          mudCol.copy(cRim).lerp(cMud, smoothstep(1.0 - d / s.craterR));
          mudCol.r = Math.max(0, mudCol.r + (speckle - 0.5) * 0.05);
          mudCol.g = Math.max(0, mudCol.g + (speckle - 0.5) * 0.045);
          mudCol.b = Math.max(0, mudCol.b + (speckle - 0.5) * 0.04);
          tmp.lerp(mudCol, t * 0.92);
        }
      }

      // Damp riverbanks & drawn lake shorelines
      if (hasShoreFeatures) {
        const shore = evaluator.getWaterShoreMask(worldX, worldZ);
        if (shore > 0.01) {
          mudCol.copy(cRim).lerp(cMud, shore * 0.85);
          tmp.lerp(mudCol, shore * 0.84);
        }
      }

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(tmp.r * 255);
      data[idx + 1] = Math.round(tmp.g * 255);
      data[idx + 2] = Math.round(tmp.b * 255);
      data[idx + 3] = 255;
    }
  };

  return {
    size,
    renderRow,
    finalizeCanvas: (): HTMLCanvasElement => {
      ctx.putImageData(img, 0, 0);
      return canvas;
    },
  };
}

export function createZoneTerrainTexture(
  evaluator: TerrainEvaluator,
  zone: ZoneConfig,
  anisotropy: number,
  customTerrain: HTMLCanvasElement | null,
  customPath: HTMLCanvasElement | null,
  forcedSize?: number
): THREE.CanvasTexture {
  const baker = prepareZoneTerrainBaker(
    evaluator,
    zone,
    customTerrain,
    customPath,
    forcedSize
  );
  for (let py = 0; py < baker.size; py++) {
    baker.renderRow(py);
  }
  const canvas = baker.finalizeCanvas();
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export async function createZoneTerrainCanvasAsync(
  evaluator: TerrainEvaluator,
  zone: ZoneConfig,
  customTerrain: HTMLCanvasElement | null,
  customPath: HTMLCanvasElement | null,
  forcedSize: number,
  onRowProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<HTMLCanvasElement> {
  const baker = prepareZoneTerrainBaker(
    evaluator,
    zone,
    customTerrain,
    customPath,
    forcedSize
  );
  let lastYield = performance.now();
  for (let py = 0; py < baker.size; py++) {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
    baker.renderRow(py);
    const now = performance.now();
    if (now - lastYield >= 14) {
      onRowProgress?.((py + 1) / baker.size);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
  if (signal?.aborted) {
    throw new DOMException("Export cancelled", "AbortError");
  }
  onRowProgress?.(1);
  return baker.finalizeCanvas();
}

export function synthesizeProceduralMaterial(
  target: TextureTargetId,
  preset: MaterialStylePreset,
  customKeywords: string,
  seed: number,
  alphaCache: AlphaMaskCache,
  anisotropy: number
): { tex: THREE.CanvasTexture; canvas: HTMLCanvasElement } {
  const baseCol = new THREE.Color(preset.baseHex);
  const accCol = new THREE.Color(preset.accentHex);

  const kw = customKeywords.toLowerCase();
  if (kw.includes("snow") || kw.includes("ice") || kw.includes("frost")) {
    accCol.lerp(new THREE.Color("#e8f4fa"), 0.7);
  }
  if (kw.includes("lava") || kw.includes("magma") || kw.includes("ember")) {
    baseCol.lerp(new THREE.Color("#292326"), 0.65);
    accCol.lerp(new THREE.Color("#f97316"), 0.8);
  }
  if (kw.includes("gold") || kw.includes("autumn") || kw.includes("amber")) {
    accCol.lerp(new THREE.Color("#f59e0b"), 0.7);
  }
  if (kw.includes("moss") || kw.includes("emerald") || kw.includes("clover")) {
    baseCol.lerp(new THREE.Color("#2e5c35"), 0.6);
    accCol.lerp(new THREE.Color("#6db350"), 0.6);
  }
  if (kw.includes("sand") || kw.includes("desert") || kw.includes("ochre")) {
    baseCol.lerp(new THREE.Color("#c89b5c"), 0.7);
    accCol.lerp(new THREE.Color("#e8cfa0"), 0.6);
  }
  if (kw.includes("mud") || kw.includes("clay") || kw.includes("mire")) {
    baseCol.lerp(new THREE.Color("#4a392b"), 0.52);
    accCol.lerp(new THREE.Color("#8a6c4e"), 0.48);
  }
  if (kw.includes("pink") || kw.includes("sakura") || kw.includes("cherry")) {
    baseCol.lerp(new THREE.Color("#d982a8"), 0.65);
    accCol.lerp(new THREE.Color("#ffe0ed"), 0.7);
  }

  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const c = new THREE.Color();

  const isVertical = target === "bark";
  const maskData =
    target === "pine" || target === "broadleaf" ? alphaCache[target] : null;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = tileableFbm(
        u,
        v,
        isVertical ? 18 : 6,
        isVertical ? 4 : 6,
        seed + 41,
        4
      );
      const n2 = tileableFbm(
        u,
        v,
        isVertical ? 36 : 16,
        isVertical ? 10 : 16,
        seed + 97,
        3
      );
      const grit = hash2D(x, y, seed + 173);
      const mix = Math.min(
        1,
        Math.max(
          0,
          (n1 * 0.65 + n2 * 0.35 - 0.5) * (1.2 + preset.contrast) + 0.5
        )
      );
      c.copy(baseCol).lerp(accCol, mix);
      const grainShift = (grit - 0.5) * 0.12 * preset.grain;
      const idx = (y * size + x) * 4;
      d[idx] = Math.max(0, Math.min(255, Math.round((c.r + grainShift) * 255)));
      d[idx + 1] = Math.max(
        0,
        Math.min(255, Math.round((c.g + grainShift) * 255))
      );
      d[idx + 2] = Math.max(
        0,
        Math.min(255, Math.round((c.b + grainShift) * 255))
      );
      d[idx + 3] = maskData ? maskData[idx + 3] : 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  if (maskData) {
    applyAlphaColorBleed(
      canvas,
      Math.round(baseCol.r * 255),
      Math.round(baseCol.g * 255),
      Math.round(baseCol.b * 255),
      10
    );
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = maskData ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = maskData ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return { tex, canvas };
}

export function imageFileToSeamlessTexture(
  file: File,
  target: TextureTargetId,
  alphaCache: AlphaMaskCache,
  anisotropy: number
): Promise<{ tex: THREE.CanvasTexture; canvas: HTMLCanvasElement }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image format"));
      img.onload = () => {
        const size = 512;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0, size, size);

        if (target === "pine" || target === "broadleaf") {
          const maskData = alphaCache[target];
          if (maskData && maskData.length === size * size * 4) {
            const dst = ctx.getImageData(0, 0, size, size);
            for (let i = 0; i < size * size; i++) {
              dst.data[i * 4 + 3] = maskData[i * 4 + 3];
            }
            ctx.putImageData(dst, 0, 0);
            applyAlphaColorBleed(canvas, 96, 128, 92, 10);
          }
          const tex = new THREE.CanvasTexture(canvas);
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = anisotropy;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
          resolve({ tex, canvas });
          return;
        }

        const imgData = ctx.getImageData(0, 0, size, size);
        const src = imgData.data;
        const out = new Uint8ClampedArray(src.length);
        const blendBand = Math.floor(size * 0.14);

        for (let y = 0; y < size; y++) {
          const vBlend =
            y < blendBand
              ? 0.5 * (1 - Math.cos((Math.PI * (blendBand - y)) / blendBand))
              : y > size - 1 - blendBand
              ? 0.5 *
                (1 -
                  Math.cos(
                    (Math.PI * (y - (size - 1 - blendBand))) / blendBand
                  ))
              : 0;
          const wy = (y + size / 2) % size;

          for (let x = 0; x < size; x++) {
            const uBlend =
              x < blendBand
                ? 0.5 * (1 - Math.cos((Math.PI * (blendBand - x)) / blendBand))
                : x > size - 1 - blendBand
                ? 0.5 *
                  (1 -
                    Math.cos(
                      (Math.PI * (x - (size - 1 - blendBand))) / blendBand
                    ))
                : 0;
            const wx = (x + size / 2) % size;

            const i0 = (y * size + x) * 4;
            const iX = (y * size + wx) * 4;
            const iY = (wy * size + x) * 4;
            const iXY = (wy * size + wx) * 4;

            for (let c = 0; c < 3; c++) {
              const topMix = src[i0 + c] * (1 - uBlend) + src[iX + c] * uBlend;
              const botMix = src[iY + c] * (1 - uBlend) + src[iXY + c] * uBlend;
              out[i0 + c] = topMix * (1 - vBlend) + botMix * vBlend;
            }
            out[i0 + 3] = 255;
          }
        }
        imgData.data.set(out);
        ctx.putImageData(imgData, 0, 0);

        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = anisotropy;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        resolve({ tex, canvas });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function scaleCanvasHighQuality(
  source: HTMLCanvasElement,
  targetSize: number
): HTMLCanvasElement {
  const size = Math.max(64, Math.round(targetSize));
  if (source.width === size && source.height === size) return source;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, size, size);
  return canvas;
}

export type ProceduralExportSurfaceId =
  | "bark"
  | "pine"
  | "broadleaf"
  | "snowPine"
  | "snowBroadleaf"
  | "rock"
  | "basalt"
  | "sandstone"
  | "slate"
  | "crystal"
  | "obsidian"
  | "cactus"
  | "lilypad"
  | "lotus"
  | "mud"
  | "poolIce"
  | "poolQuicksand"
  | "poolBog"
  | "poolMagma"
  | "riverWater";

export interface HighResExportTextureSet {
  map: HTMLCanvasElement;
  bump?: HTMLCanvasElement;
  emissive?: HTMLCanvasElement;
}

export function renderHighResExportSurface(
  id: ProceduralExportSurfaceId,
  targetSize: number
): HighResExportTextureSet {
  const size = Math.max(256, Math.min(4096, Math.round(targetSize)));
  const dummyAlpha: AlphaMaskCache = { pine: null, broadleaf: null };
  const extractAndDispose = (tex: THREE.CanvasTexture): HTMLCanvasElement => {
    const c = tex.image as HTMLCanvasElement;
    tex.dispose();
    return c;
  };

  switch (id) {
    case "pine":
      return {
        map: extractAndDispose(createProceduralPineTexture(dummyAlpha, 1, false, size)),
      };
    case "snowPine":
      return {
        map: extractAndDispose(createProceduralPineTexture(dummyAlpha, 1, true, size)),
      };
    case "broadleaf":
      return {
        map: extractAndDispose(
          createProceduralBroadleafTexture(dummyAlpha, 1, false, size)
        ),
      };
    case "snowBroadleaf":
      return {
        map: extractAndDispose(
          createProceduralBroadleafTexture(dummyAlpha, 1, true, size)
        ),
      };
    case "lilypad":
      return { map: extractAndDispose(createLilypadTexture(1, size)) };
    case "lotus":
      return { map: extractAndDispose(createLotusTexture(1, size)) };
    case "poolIce": {
      const t = createCrackedIceTextures(1, size);
      return { map: extractAndDispose(t.map), bump: extractAndDispose(t.bump) };
    }
    case "poolQuicksand": {
      const t = createQuicksandTextures(1, size);
      return { map: extractAndDispose(t.map), bump: extractAndDispose(t.bump) };
    }
    case "poolBog": {
      const t = createMurkyBogTextures(1, size);
      return { map: extractAndDispose(t.map), bump: extractAndDispose(t.bump) };
    }
    case "poolMagma": {
      const t = createMagmaTextures(1, size);
      return {
        map: extractAndDispose(t.map),
        bump: extractAndDispose(t.bump),
        emissive: extractAndDispose(t.emissive),
      };
    }
    case "cactus": {
      const t = createCactusTextures(1, size);
      return { map: extractAndDispose(t.map), bump: extractAndDispose(t.bump) };
    }
    case "basalt": {
      const t = createBasaltTextures(1, size);
      return { map: extractAndDispose(t.map), bump: extractAndDispose(t.bump) };
    }
    case "bark": {
      const h = new Float32Array(size * size);
      const map = buildPixelTexture(
        size,
        (u, v, x, y) => {
          const warp = (tileableFbm(u, v, 4, 4, 1101, 3) - 0.5) * 0.08;
          const furrow = tileableFbm(u + warp, v, 22, 5, 1109, 4);
          const grain = tileableFbm(u, v, 48, 12, 1117, 2);
          const lichen = tileableFbm(u, v, 7, 7, 1129, 3);
          const hVal = Math.min(1, Math.max(0, furrow * 0.72 + grain * 0.28));
          h[y * size + x] = hVal;
          let r = 82 + hVal * 68;
          let g = 64 + hVal * 52;
          let b = 48 + hVal * 38;
          if (lichen > 0.74) {
            const lm = (lichen - 0.74) / 0.26;
            r = r * (1 - lm * 0.35) + 124 * lm * 0.35;
            g = g * (1 - lm * 0.35) + 144 * lm * 0.35;
            b = b * (1 - lm * 0.35) + 108 * lm * 0.35;
          }
          return [r, g, b];
        },
        true,
        1
      );
      const bump = buildBumpFromHeightArray(size, h);
      return { map: extractAndDispose(map), bump: extractAndDispose(bump) };
    }
    case "rock": {
      const h = new Float32Array(size * size);
      const map = buildPixelTexture(
        size,
        (u, v, x, y) => {
          const base = tileableFbm(u, v, 8, 8, 3301, 4);
          const crack = Math.abs(tileableFbm(u, v, 14, 14, 3313, 3) - 0.5) * 2.0;
          const speck = hash2D(x, y, 3329);
          const hVal = Math.min(1, Math.max(0, base * 0.65 + crack * 0.35));
          h[y * size + x] = hVal;
          return [
            128 + hVal * 72 + (speck - 0.5) * 26,
            130 + hVal * 70 + (speck - 0.5) * 24,
            132 + hVal * 68 + (speck - 0.5) * 22,
          ];
        },
        true,
        1
      );
      const bump = buildBumpFromHeightArray(size, h);
      return { map: extractAndDispose(map), bump: extractAndDispose(bump) };
    }
    case "mud": {
      const h = new Float32Array(size * size);
      const map = buildPixelTexture(
        size,
        (u, v, x, y) => {
          const swirl = tileableFbm(u, v, 5, 5, 5501, 4);
          const silt = tileableFbm(u, v, 18, 18, 5519, 3);
          const micro = tileableFbm(u, v, 48, 48, 5531, 2);
          const grit = hash2D(x, y, 5557);
          const radial = Math.hypot(u - 0.5, v - 0.5);
          const ripple = Math.sin(radial * 44.0 + swirl * 6.5) * 0.5 + 0.5;
          const hVal = Math.min(
            1,
            Math.max(0, swirl * 0.42 + silt * 0.33 + micro * 0.15 + ripple * 0.1)
          );
          h[y * size + x] = hVal;
          let r = 115 + hVal * 95 + (grit - 0.5) * 18;
          let g = 112 + hVal * 92 + (grit - 0.5) * 16;
          let b = 108 + hVal * 88 + (grit - 0.5) * 14;
          if (grit > 0.96) {
            r += 28;
            g += 26;
            b += 24;
          }
          return [r, g, b];
        },
        true,
        1
      );
      const bump = buildBumpFromHeightArray(size, h);
      return { map: extractAndDispose(map), bump: extractAndDispose(bump) };
    }
    case "riverWater": {
      const h = new Float32Array(size * size);
      const map = buildPixelTexture(
        size,
        (u, v, x, y) => {
          const flow1 = tileableFbm(u, v, 8, 3, 731, 4);
          const flow2 = tileableFbm(u + 0.35, v + 0.15, 16, 6, 811, 3);
          const streak =
            Math.sin((u * 14 + flow1 * 4.5) * Math.PI * 2) * 0.5 + 0.5;
          const foam = smoothstep((flow1 * 0.65 + streak * 0.35 - 0.66) / 0.28);
          const hv = flow1 * 0.55 + flow2 * 0.3 + streak * 0.15;
          h[y * size + x] = hv;
          const base = 185 + hv * 48 + foam * 26;
          return [
            Math.min(255, base * 0.88),
            Math.min(255, base * 0.96),
            Math.min(255, base * 1.02),
          ];
        },
        true,
        1
      );
      const bump = buildBumpFromHeightArray(size, h);
      return { map: extractAndDispose(map), bump: extractAndDispose(bump) };
    }
    case "sandstone": {
      const h = new Float32Array(size * size);
      const map = buildPixelTexture(
        size,
        (u, v, x, y) => {
          const strata =
            Math.sin(v * Math.PI * 14 + tileableFbm(u, v, 3, 3, 901, 2) * 3.0) *
              0.5 +
            0.5;
          const grit = hash2D(x, y, 907);
          const hv = strata * 0.72 + grit * 0.28;
          h[y * size + x] = hv;
          return [176 + hv * 54, 118 + hv * 44, 72 + hv * 30];
        },
        true,
        1
      );
      const bump = buildBumpFromHeightArray(size, h);
      return { map: extractAndDispose(map), bump: extractAndDispose(bump) };
    }
    case "slate": {
      const h = new Float32Array(size * size);
      const map = buildPixelTexture(
        size,
        (u, v, x, y) => {
          const grain = tileableFbm(u, v, 4, 12, 919, 3);
          const cleavage = Math.sin(v * Math.PI * 22 + grain * 2.2) * 0.5 + 0.5;
          const hv = grain * 0.55 + cleavage * 0.45;
          h[y * size + x] = hv;
          return [78 + hv * 42, 86 + hv * 44, 98 + hv * 46];
        },
        true,
        1
      );
      const bump = buildBumpFromHeightArray(size, h);
      return { map: extractAndDispose(map), bump: extractAndDispose(bump) };
    }
    case "crystal": {
      const map = buildPixelTexture(
        size,
        (u, v) => {
          const facet = tileableFbm(u, v, 6, 4, 937, 3);
          const sheen = Math.pow(
            Math.max(0, Math.sin((u + v * 0.4) * Math.PI * 8)),
            3
          );
          return [
            Math.min(255, 160 + facet * 55 + sheen * 40),
            Math.min(255, 218 + facet * 28 + sheen * 18),
            Math.min(255, 238 + facet * 16 + sheen * 12),
          ];
        },
        true,
        1
      );
      return { map: extractAndDispose(map) };
    }
    case "obsidian": {
      const map = buildPixelTexture(
        size,
        (u, v) => {
          const conchoidal = tileableFbm(u, v, 5, 5, 953, 3);
          const gleam = Math.pow(
            Math.max(0, Math.sin((u * 3 - v * 2 + conchoidal) * Math.PI * 4)),
            4
          );
          return [
            28 + conchoidal * 22 + gleam * 32,
            24 + conchoidal * 20 + gleam * 38,
            38 + conchoidal * 28 + gleam * 52,
          ];
        },
        true,
        1
      );
      return { map: extractAndDispose(map) };
    }
  }
}
