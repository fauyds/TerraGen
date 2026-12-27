export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2D(ix: number, iz: number, seed: number): number {
  let h =
    Math.imul(ix, 374761393) +
    Math.imul(iz, 668265263) +
    Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function hashZoneSeed(
  seed: number,
  gx: number,
  gz: number,
  salt = 0
): number {
  let h =
    (Math.imul(seed | 0, 0x9e3779b1) ^
      Math.imul((gx + 17) | 0, 0x85ebca6b) ^
      Math.imul((gz + 31) | 0, 0xc2b2ae35) ^
      Math.imul(salt | 0, 0x27d4eb2f)) |
    0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

export function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);
  const n00 = hash2D(ix, iz, seed);
  const n10 = hash2D(ix + 1, iz, seed);
  const n01 = hash2D(ix, iz + 1, seed);
  const n11 = hash2D(ix + 1, iz + 1, seed);
  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fz;
}

export function fbm2D(
  x: number,
  z: number,
  seed: number,
  octaves = 4
): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += (valueNoise2D(x * freq, z * freq, seed + i * 97) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return val / norm;
}

export function ridgedFbm2D(
  x: number,
  z: number,
  seed: number,
  octaves = 3
): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise2D(x * freq, z * freq, seed + i * 113) * 2 - 1);
    val += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return val / norm;
}

export function periodicValueNoise(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const x = (((u % 1) + 1) % 1) * periodX;
  const y = (((v % 1) + 1) % 1) * periodY;
  const x0 = Math.floor(x) % periodX;
  const y0 = Math.floor(y) % periodY;
  const x1 = (x0 + 1) % periodX;
  const y1 = (y0 + 1) % periodY;
  const fx = smoothstep(x - Math.floor(x));
  const fy = smoothstep(y - Math.floor(y));
  const n00 = hash2D(x0, y0, seed);
  const n10 = hash2D(x1, y0, seed);
  const n01 = hash2D(x0, y1, seed);
  const n11 = hash2D(x1, y1, seed);
  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

export function tileableFbm(
  u: number,
  v: number,
  px: number,
  py: number,
  seed: number,
  octaves = 4
): number {
  let val = 0;
  let amp = 0.5;
  let norm = 0;
  let curX = px;
  let curY = py;
  for (let i = 0; i < octaves; i++) {
    val += periodicValueNoise(u, v, curX, curY, seed + i * 131) * amp;
    norm += amp;
    amp *= 0.5;
    curX *= 2;
    curY *= 2;
  }
  return val / norm;
}
