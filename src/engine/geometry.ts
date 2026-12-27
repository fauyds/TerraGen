import * as THREE from "three";
import { getZoneCenter, ZONE_SIZE } from "../data/biomes";
import { WorldState, ZoneConfig } from "../types/world";
import { fbm2D, mulberry32 } from "./noise";
import { TerrainEvaluator } from "./terrainMath";

export interface TreeGeometrySet {
  pineTrunk: THREE.BufferGeometry;
  pineFoliage: THREE.BufferGeometry;
  broadTrunk: THREE.BufferGeometry;
  broadCanopy: THREE.BufferGeometry;
  rock: THREE.BufferGeometry;
  basaltRock: THREE.BufferGeometry;
  sandstoneRock: THREE.BufferGeometry;
  slateRock: THREE.BufferGeometry;
  crystalRock: THREE.BufferGeometry;
  obsidianRock: THREE.BufferGeometry;
  cactus: THREE.BufferGeometry;
  lilypad: THREE.BufferGeometry;
  lotus: THREE.BufferGeometry;
}

export function mergeNonIndexedGeometries(
  geos: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  let totalVerts = 0;
  let hasColor = false;
  const prepared = geos.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    totalVerts += ni.attributes.position.count;
    if (ni.attributes.color) hasColor = true;
    return ni;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  prepared.forEach((g, idx) => {
    const count = g.attributes.position.count;
    positions.set(g.attributes.position.array as Float32Array, offset * 3);
    if (g.attributes.normal) {
      normals.set(g.attributes.normal.array as Float32Array, offset * 3);
    }
    if (g.attributes.uv) {
      uvs.set(g.attributes.uv.array as Float32Array, offset * 2);
    }
    if (colors) {
      if (g.attributes.color) {
        colors.set(g.attributes.color.array as Float32Array, offset * 3);
      } else {
        for (let i = 0; i < count * 3; i++) colors[offset * 3 + i] = 1.0;
      }
    }
    offset += count;
    if (g !== geos[idx]) g.dispose();
  });

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  if (colors) merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geos.forEach((g) => g.dispose());
  return merged;
}

function buildTaperedBranchSegment(
  rBottom: number,
  rTop: number,
  length: number,
  radialSegs: number,
  heightSegs: number,
  bendX: number,
  bendZ: number,
  flareBase = 0,
  openEnded = true
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(
    rTop,
    rBottom,
    length,
    radialSegs,
    heightSegs,
    openEnded
  );
  geo.translate(0, length * 0.5, 0);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const avgCirc = Math.PI * (rBottom + rTop);
  const uScale = Math.max(1.0, Math.round(avgCirc * 1.4));
  const vScale = Math.max(1.0, length * 0.55);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, y / length));

    if (flareBase > 0 && t < 0.35) {
      const rootT = 1.0 - t / 0.35;
      const ang = Math.atan2(z, x);
      const buttress =
        1.0 +
        flareBase *
          rootT *
          rootT *
          (0.65 + 0.35 * Math.cos(ang * 4.0 + 0.4) + 0.2 * Math.sin(ang * 3.0));
      x *= buttress;
      z *= buttress;
    }

    const curve = t * t;
    const wobble = Math.sin(t * Math.PI * 2.5) * 0.04 * length * (1.0 - t * 0.5);
    x += bendX * curve + wobble;
    z += bendZ * curve - wobble * 0.6;

    pos.setXYZ(i, x, y, z);
    if (uv) uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  }

  geo.computeVertexNormals();
  return geo.index ? geo.toNonIndexed() : geo;
}

function getPineTrunkCenter(
  y: number,
  hScale: number,
  thick: number
): { x: number; z: number; r: number } {
  const length = 5.45 * hScale;
  const t = Math.max(0, Math.min(1, y / length));
  const curve = t * t;
  const wobble = Math.sin(t * Math.PI * 2.5) * 0.04 * 5.45 * (1.0 - t * 0.5);
  return {
    x: 0.08 * curve + wobble,
    z: -0.05 * curve - wobble * 0.6,
    r: (0.26 * (1 - t) + 0.015 * t) * thick,
  };
}

export function createPineTrunkGeometry(state: WorldState): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const thick = state.trunkThickness;
  const hScale = state.treeHeightScale;
  parts.push(
    buildTaperedBranchSegment(
      0.26 * thick,
      0.015 * thick,
      5.45 * hScale,
      9,
      7,
      0.08,
      -0.05,
      0.65,
      true
    )
  );

  const stubs = [
    { y: 1.12 * hScale, ry: 0.4, tilt: 1.18, len: 0.54, r0: 0.052 * thick, r1: 0.012 * thick },
    { y: 1.44 * hScale, ry: 2.35, tilt: 1.12, len: 0.6, r0: 0.055 * thick, r1: 0.012 * thick },
    { y: 1.72 * hScale, ry: 4.2, tilt: 1.08, len: 0.62, r0: 0.056 * thick, r1: 0.014 * thick },
    { y: 1.98 * hScale, ry: 5.5, tilt: 1.15, len: 0.5, r0: 0.048 * thick, r1: 0.012 * thick },
  ];
  stubs.forEach((s) => {
    const tc = getPineTrunkCenter(s.y, hScale, thick);
    const stub = buildTaperedBranchSegment(s.r0, s.r1, s.len, 5, 2, 0.03, 0.02, 0, true);
    stub.rotateZ(s.tilt);
    stub.rotateY(s.ry);
    stub.translate(tc.x, s.y, tc.z);
    stub.computeVertexNormals();
    parts.push(stub);
  });

  const goldenAngle = 2.399963229728653;
  const totalLimbs = Math.max(14, Math.round(20 * (0.6 + 0.4 * hScale)));
  for (let i = 0; i < totalLimbs; i++) {
    const u = i / (totalLimbs - 1);
    const y = (1.52 + u * 3.3) * hScale;
    const tc = getPineTrunkCenter(y, hScale, thick);
    const ang = i * 3 * goldenAngle;
    const limbLen = 1.15 * (1.0 - u * 0.72) + 0.22;
    const r0 = (0.052 * (1.0 - u * 0.65) + 0.014) * thick;
    const r1 = 0.012 * thick;
    const limb = buildTaperedBranchSegment(r0, r1, limbLen, 5, 2, 0, 0, 0, true);
    limb.rotateX(Math.PI * 0.5 + (0.12 - u * 0.2));
    limb.rotateY(ang);
    limb.translate(tc.x, y, tc.z);
    limb.computeVertexNormals();
    parts.push(limb);
  }
  return mergeNonIndexedGeometries(parts);
}

function makeBoughFrondCard(
  width: number,
  length: number,
  droop: number,
  twist: number,
  tint: number,
  startOffset = 0
): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, length, 2, 4);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const v = (py + length * 0.5) / length;
    const u = px / (width * 0.5);

    const z = startOffset + v * length;
    const arch = Math.sin(v * Math.PI) * 0.14 * length - v * v * droop;
    const cup = -(u * u) * 0.08 * width;
    const y = arch + cup + u * v * twist;
    const x =
      px * (0.42 + 0.58 * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.5 + 0.35));

    pos.setXYZ(i, x, y, z);
    if (uv) uv.setXY(i, (u + 1) * 0.5, v);

    const shade = tint * (0.78 + 0.22 * v);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g.index ? g.toNonIndexed() : g;
}

export function createPineFoliageGeometry(state: WorldState): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = mulberry32(4117);
  const hScale = state.treeHeightScale;
  const thick = state.trunkThickness;
  const crownCenter = new THREE.Vector3(0, 3.3 * hScale, 0);
  const tmpV = new THREE.Vector3();
  const radialN = new THREE.Vector3();
  const origN = new THREE.Vector3();

  const goldenAngle = 2.399963229728653;
  const fullness = state.foliageDensity;
  const totalBoughs = Math.max(
    22,
    Math.min(96, Math.round(54 * fullness * (0.55 + 0.45 * hScale)))
  );
  const cardScale = 0.8 + fullness * 0.2;
  const yMin = 1.44 * hScale;
  const yMax = 5.36 * hScale;

  for (let i = 0; i < totalBoughs; i++) {
    const u = i / (totalBoughs - 1);
    const y = yMin + u * (yMax - yMin);
    const tc = getPineTrunkCenter(y, hScale, thick);
    const ang = i * goldenAngle + (rng() - 0.5) * 0.07;

    const len = (1.88 * (1.0 - u * 0.78) + 0.32) * (0.94 + rng() * 0.12) * cardScale;
    const wid = (1.16 * (1.0 - u * 0.68) + 0.3) * (0.94 + rng() * 0.12) * cardScale;
    const droop = 0.42 * (1.0 - u * 0.92);
    const twist = (rng() - 0.5) * 0.2;
    const tint = 0.86 + u * 0.14;

    const startOffset = Math.max(-0.02, tc.r * 0.45 - 0.04);
    const card = makeBoughFrondCard(wid, len, droop, twist, tint, startOffset);
    card.rotateX(0.14 - u * 0.22);
    card.rotateY(ang);
    card.translate(tc.x, y, tc.z);

    card.computeVertexNormals();
    const pos = card.attributes.position;
    const norm = card.attributes.normal;
    for (let v = 0; v < pos.count; v++) {
      tmpV.fromBufferAttribute(pos, v);
      radialN.subVectors(tmpV, crownCenter);
      radialN.y = Math.max(0.35, radialN.y * 0.85 + 1.2);
      radialN.normalize();
      origN.fromBufferAttribute(norm, v);
      origN.lerp(radialN, 0.72).normalize();
      norm.setXYZ(v, origN.x, origN.y, origN.z);
    }
    parts.push(card);
  }

  const apex = getPineTrunkCenter(5.38 * hScale, hScale, thick);
  for (let k = 0; k < 3; k++) {
    const ang = k * ((Math.PI * 2) / 3) + 0.4;
    const tipCard = makeBoughFrondCard(0.32 * cardScale, 0.46 * cardScale, -0.24, 0, 1.0, -0.01);
    tipCard.rotateX(-0.56);
    tipCard.rotateY(ang);
    tipCard.translate(apex.x, 5.36 * hScale + k * 0.04, apex.z);
    tipCard.computeVertexNormals();
    parts.push(tipCard);
  }

  return mergeNonIndexedGeometries(parts);
}

interface BroadleafBranch {
  start: THREE.Vector3;
  end: THREE.Vector3;
  r0: number;
  r1: number;
  isPrimary: boolean;
  bendX: number;
  bendZ: number;
}

interface BroadleafAnchor {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  scale: number;
}

function buildBroadleafSkeleton(hScale: number) {
  const rng = mulberry32(7741);
  const crownLift = 0.75 + 0.25 * hScale;
  const branches: BroadleafBranch[] = [];
  const anchors: BroadleafAnchor[] = [];

  const trunkTopY = 2.48 * hScale;
  const trunkTop = new THREE.Vector3(0.16, trunkTopY, 0.09);
  const primaryDefs = [
    { ang: 0.18, elev: 0.62, len: 1.55, r0: 0.145, r1: 0.068, yStart: 2.38 * hScale },
    { ang: 1.26, elev: 0.74, len: 1.48, r0: 0.135, r1: 0.064, yStart: 2.45 * hScale },
    { ang: 2.3, elev: 0.58, len: 1.62, r0: 0.148, r1: 0.068, yStart: 2.35 * hScale },
    { ang: 3.38, elev: 0.72, len: 1.5, r0: 0.138, r1: 0.064, yStart: 2.46 * hScale },
    { ang: 4.45, elev: 0.64, len: 1.58, r0: 0.142, r1: 0.066, yStart: 2.4 * hScale },
    { ang: 5.48, elev: 0.88, len: 1.65, r0: 0.132, r1: 0.06, yStart: 2.48 * hScale },
  ];

  primaryDefs.forEach((p, pi) => {
    const start = new THREE.Vector3(
      trunkTop.x * (p.yStart / trunkTopY),
      p.yStart,
      trunkTop.z * (p.yStart / trunkTopY)
    );
    const horiz = Math.cos(p.elev) * p.len;
    const end = new THREE.Vector3(
      start.x + Math.cos(p.ang) * horiz,
      start.y + Math.sin(p.elev) * p.len * crownLift,
      start.z + Math.sin(p.ang) * horiz
    );
    branches.push({
      start,
      end,
      r0: p.r0,
      r1: p.r1,
      isPrimary: true,
      bendX: (rng() - 0.5) * 0.08,
      bendZ: (rng() - 0.5) * 0.08,
    });
    anchors.push({
      pos: end.clone(),
      dir: end.clone().sub(start).normalize(),
      scale: 1.02,
    });

    for (let j = 0; j < 3; j++) {
      const tAttach = j === 0 ? 0.62 : 0.94;
      const tStart = start.clone().lerp(end, tAttach);
      const subAng = p.ang + (j - 1) * 0.68 + (rng() - 0.5) * 0.18;
      const subElev = Math.min(
        1.22,
        p.elev + (j === 1 ? 0.28 : 0.06) + (rng() - 0.5) * 0.16
      );
      const subLen = (0.76 + rng() * 0.34) * (pi === 5 ? 0.92 : 1.0);
      const subHoriz = Math.cos(subElev) * subLen;
      const tEnd = new THREE.Vector3(
        tStart.x + Math.cos(subAng) * subHoriz,
        tStart.y + Math.sin(subElev) * subLen * crownLift,
        tStart.z + Math.sin(subAng) * subHoriz
      );
      branches.push({
        start: tStart,
        end: tEnd,
        r0: p.r1 * 0.86,
        r1: 0.022,
        isPrimary: false,
        bendX: 0,
        bendZ: 0,
      });
      anchors.push({
        pos: tEnd.clone(),
        dir: tEnd.clone().sub(tStart).normalize(),
        scale: 0.94 + rng() * 0.18,
      });
      anchors.push({
        pos: tStart.clone().lerp(tEnd, 0.58),
        dir: tEnd.clone().sub(tStart).normalize(),
        scale: 0.84,
      });
    }
  });

  anchors.push({
    pos: new THREE.Vector3(0.16, trunkTopY + 1.87 * crownLift, 0.09),
    dir: new THREE.Vector3(0, 1, 0),
    scale: 1.12,
  });

  return { branches, anchors, crownCenterY: trunkTopY + 1.37 * crownLift, trunkTopY };
}

export function createBroadleafTrunkGeometry(
  state: WorldState
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const thick = state.trunkThickness;
  const hScale = state.treeHeightScale;
  parts.push(
    buildTaperedBranchSegment(
      0.35 * thick,
      0.16 * thick,
      2.55 * hScale,
      10,
      6,
      0.16,
      0.09,
      0.78,
      true
    )
  );

  const skeleton = buildBroadleafSkeleton(hScale);
  const upAxis = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const rotMat = new THREE.Matrix4();

  skeleton.branches.forEach((b) => {
    dir.subVectors(b.end, b.start);
    const len = dir.length();
    if (len < 0.05) return;
    const seg = buildTaperedBranchSegment(
      b.r0 * thick,
      b.r1 * thick,
      len,
      b.isPrimary ? 6 : 5,
      b.isPrimary ? 3 : 2,
      b.bendX,
      b.bendZ,
      0,
      true
    );
    quat.setFromUnitVectors(upAxis, dir.clone().normalize());
    rotMat.makeRotationFromQuaternion(quat);
    seg.applyMatrix4(rotMat);
    seg.translate(b.start.x, b.start.y, b.start.z);
    seg.computeVertexNormals();
    parts.push(seg);
  });

  return mergeNonIndexedGeometries(parts);
}

export function createBroadleafCanopyGeometry(
  state: WorldState
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const rng = mulberry32(9127);
  const skeleton = buildBroadleafSkeleton(state.treeHeightScale);
  const crownCenter = new THREE.Vector3(0.16, skeleton.crownCenterY, 0.09);
  const tmpV = new THREE.Vector3();
  const radialN = new THREE.Vector3();
  const origN = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const quat = new THREE.Quaternion();
  const rotMat = new THREE.Matrix4();

  skeleton.anchors.forEach((anchor) => {
    const outward = anchor.pos.clone().sub(crownCenter);
    if (outward.lengthSq() < 0.01) outward.set(0, 1, 0);
    outward.normalize();

    const subCards = [
      {
        offset: new THREE.Vector3(0, 0.02, 0),
        tilt: new THREE.Vector3(0, 0.25, 0),
        size: 1.38,
      },
      {
        offset: outward
          .clone()
          .multiplyScalar(0.12)
          .add(new THREE.Vector3((rng() - 0.5) * 0.22, 0.08, (rng() - 0.5) * 0.22)),
        tilt: new THREE.Vector3(0.35, 0.15, -0.25),
        size: 1.24,
      },
    ];

    subCards.forEach((sc) => {
      const cardSize =
        sc.size * anchor.scale * (0.68 + state.foliageDensity * 0.32);
      const g = new THREE.PlaneGeometry(cardSize, cardSize, 2, 2);
      const pos = g.attributes.position;
      const colors = new Float32Array(pos.count * 3);

      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const r2 = (px * px + py * py) / (cardSize * cardSize * 0.25);
        pos.setZ(i, (1.0 - r2) * cardSize * 0.14);
      }

      const normalDir = outward.clone().add(sc.tilt).normalize();
      quat.setFromUnitVectors(zAxis, normalDir);
      rotMat.makeRotationFromQuaternion(quat);
      g.applyMatrix4(rotMat);
      g.rotateZ(rng() * Math.PI * 2);

      g.translate(
        anchor.pos.x + sc.offset.x,
        anchor.pos.y + sc.offset.y,
        anchor.pos.z + sc.offset.z
      );
      g.computeVertexNormals();

      const norm = g.attributes.normal;
      for (let i = 0; i < pos.count; i++) {
        tmpV.fromBufferAttribute(pos, i);
        radialN.subVectors(tmpV, crownCenter);
        radialN.y = Math.max(0.18, radialN.y + 0.65);
        radialN.normalize();
        origN.fromBufferAttribute(norm, i);
        origN.lerp(radialN, 0.78).normalize();
        norm.setXYZ(i, origN.x, origN.y, origN.z);

        const hTint =
          0.74 + Math.max(0, Math.min(0.24, (tmpV.y - skeleton.trunkTopY) * 0.11));
        colors[i * 3] = hTint;
        colors[i * 3 + 1] = hTint;
        colors[i * 3 + 2] = hTint;
      }
      g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      parts.push(g.index ? g.toNonIndexed() : g);
    });
  });

  return mergeNonIndexedGeometries(parts);
}

export function createRockGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.85, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = fbm2D(x * 1.8 + y * 0.7, z * 1.8 - y * 0.5, 421, 3);
    const s = 0.85 + n * 0.28;
    pos.setXYZ(i, x * s * 1.15, Math.max(-0.35, y * s * 0.72), z * s);
  }
  geo.computeVertexNormals();
  return geo.index ? geo.toNonIndexed() : geo;
}

/**
 * Clustered hexagonal volcanic basalt column formation (composite 5-column outcrop).
 */
export function createBasaltRockGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const columns = [
    { x: 0.0, z: 0.0, r: 0.42, h: 1.45, tiltX: 0.04, tiltZ: -0.05 },
    { x: 0.56, z: 0.18, r: 0.34, h: 1.05, tiltX: -0.08, tiltZ: 0.12 },
    { x: -0.52, z: 0.24, r: 0.36, h: 0.92, tiltX: 0.09, tiltZ: -0.1 },
    { x: 0.16, z: -0.52, r: 0.32, h: 0.78, tiltX: -0.12, tiltZ: -0.04 },
    { x: -0.34, z: -0.44, r: 0.28, h: 0.56, tiltX: 0.06, tiltZ: 0.1 },
  ];

  columns.forEach((col, ci) => {
    const g = new THREE.CylinderGeometry(col.r * 0.92, col.r * 1.04, col.h, 6, 3, false);
    g.translate(0, col.h * 0.5 - 0.18, 0);
    // Subtle fractured oblique top cap bevel
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (y > col.h * 0.5) {
        pos.setY(i, y + x * (ci % 2 === 0 ? 0.18 : -0.16) + z * 0.12);
      }
    }
    g.rotateX(col.tiltX);
    g.rotateZ(col.tiltZ);
    g.translate(col.x, 0, col.z);
    g.computeVertexNormals();
    parts.push(g.index ? g.toNonIndexed() : g);
  });

  return mergeNonIndexedGeometries(parts);
}

/**
 * Tiered sedimentary sandstone desert/canyon stone slabs.
 */
export function createSandstoneRockGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const slabs = [
    { x: 0, y: 0.16, z: 0, sx: 1.25, sy: 0.34, sz: 0.96, rotY: 0.1 },
    { x: 0.08, y: 0.44, z: -0.05, sx: 0.95, sy: 0.28, sz: 0.78, rotY: 0.45 },
    { x: -0.04, y: 0.68, z: 0.04, sx: 0.65, sy: 0.22, sz: 0.54, rotY: -0.3 },
  ];
  slabs.forEach((sl, idx) => {
    const g = new THREE.CylinderGeometry(sl.sx * 0.84, sl.sx, sl.sy, 8, 2, false);
    g.scale(1.0, 1.0, sl.sz / sl.sx);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const warp = 0.88 + fbm2D(px * 2.1 + idx * 3, pz * 2.1, 619 + idx * 17, 2) * 0.28;
      pos.setXYZ(i, px * warp, py, pz * warp);
    }
    g.rotateY(sl.rotY);
    g.translate(sl.x, sl.y, sl.z);
    g.computeVertexNormals();
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  return mergeNonIndexedGeometries(parts);
}

/**
 * Tilted layered metamorphic slate & shale plates.
 */
export function createSlateRockGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const plates = [
    { x: 0, y: 0.38, z: 0, w: 1.35, h: 0.95, d: 0.22, rx: 0.28, ry: 0.15, rz: -0.18 },
    { x: -0.22, y: 0.3, z: 0.26, w: 1.05, h: 0.72, d: 0.18, rx: 0.36, ry: -0.25, rz: 0.14 },
    { x: 0.26, y: 0.24, z: -0.22, w: 0.92, h: 0.58, d: 0.2, rx: 0.22, ry: 0.42, rz: -0.24 },
  ];
  plates.forEach((pl, idx) => {
    const g = new THREE.BoxGeometry(pl.w, pl.h, pl.d, 3, 3, 1);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const topTaper = py > 0 ? 0.74 : 1.05;
      const chip = (fbm2D(px * 3 + idx, py * 3, 733, 2) - 0.5) * 0.16;
      pos.setXYZ(i, px * topTaper + chip, py, pz + chip * 0.4);
    }
    g.rotateX(pl.rx);
    g.rotateY(pl.ry);
    g.rotateZ(pl.rz);
    g.translate(pl.x, pl.y, pl.z);
    g.computeVertexNormals();
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  return mergeNonIndexedGeometries(parts);
}

/**
 * Faceted hexagonal quartz crystal spire cluster.
 */
export function createCrystalRockGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spires = [
    { x: 0, z: 0, r: 0.24, h: 1.48, tx: 0.06, tz: -0.05 },
    { x: 0.34, z: 0.14, r: 0.18, h: 1.1, tx: 0.24, tz: 0.18 },
    { x: -0.32, z: 0.18, r: 0.19, h: 1.02, tx: -0.26, tz: 0.14 },
    { x: 0.12, z: -0.32, r: 0.16, h: 0.88, tx: 0.1, tz: -0.28 },
    { x: -0.2, z: -0.25, r: 0.14, h: 0.72, tx: -0.2, tz: -0.22 },
  ];
  spires.forEach((sp) => {
    const shaftH = sp.h * 0.72;
    const tipH = sp.h * 0.28;
    const shaft = new THREE.CylinderGeometry(sp.r * 0.88, sp.r, shaftH, 6, 1, false);
    shaft.translate(0, shaftH * 0.5, 0);
    const tip = new THREE.ConeGeometry(sp.r * 0.88, tipH, 6, 1, false);
    tip.translate(0, shaftH + tipH * 0.5, 0);
    const combined = mergeNonIndexedGeometries([shaft, tip]);
    combined.rotateX(sp.tx);
    combined.rotateZ(sp.tz);
    combined.translate(sp.x, -0.06, sp.z);
    combined.computeVertexNormals();
    parts.push(combined);
  });
  return mergeNonIndexedGeometries(parts);
}

/**
 * Razor-faceted glassy volcanic obsidian monolith shards.
 */
export function createObsidianRockGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shards = [
    { x: 0, z: 0, r: 0.42, h: 1.65, rx: 0.08, ry: 0.2, rz: -0.1 },
    { x: 0.4, z: 0.18, r: 0.3, h: 1.18, rx: -0.22, ry: 0.9, rz: 0.24 },
    { x: -0.38, z: -0.14, r: 0.32, h: 1.24, rx: 0.24, ry: -0.6, rz: -0.28 },
    { x: 0.08, z: -0.36, r: 0.25, h: 0.92, rx: 0.3, ry: 1.3, rz: 0.08 },
  ];
  shards.forEach((sh) => {
    const g = new THREE.ConeGeometry(sh.r, sh.h, 5, 2, false);
    g.scale(1.0, 1.0, 0.58);
    g.translate(0, sh.h * 0.45, 0);
    g.rotateX(sh.rx);
    g.rotateY(sh.ry);
    g.rotateZ(sh.rz);
    g.translate(sh.x, -0.08, sh.z);
    g.computeVertexNormals();
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  return mergeNonIndexedGeometries(parts);
}

/**
 * Composite fluted 3D Saguaro Cactus with ribbed trunk, dome cap, and two curved upward arms.
 */
export function createCactusGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Fluted main column
  const mainH = 3.25;
  const trunk = new THREE.CylinderGeometry(0.24, 0.29, mainH, 16, 10, false);
  trunk.translate(0, mainH * 0.5, 0);
  const tPos = trunk.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const y = tPos.getY(i);
    const z = tPos.getZ(i);
    const ang = Math.atan2(z, x);
    const flute = 1.0 + Math.cos(ang * 8) * 0.11;
    const crownT = Math.max(0, (y - (mainH - 0.35)) / 0.35);
    const capTaper = Math.cos(crownT * Math.PI * 0.48);
    tPos.setXYZ(i, x * flute * capTaper, y, z * flute * capTaper);
  }
  trunk.computeVertexNormals();
  parts.push(trunk.index ? trunk.toNonIndexed() : trunk);

  // Rounded crown tip cap
  const tipCap = new THREE.SphereGeometry(0.23, 12, 8);
  tipCap.scale(1, 0.85, 1);
  tipCap.translate(0, mainH - 0.08, 0);
  parts.push(tipCap.index ? tipCap.toNonIndexed() : tipCap);

  // Two sculpted curved saguaro arms
  const armDefs = [
    { startY: 1.35, dirX: 1, dirZ: 0.15, reach: 0.88, rise: 1.15, r: 0.17 },
    { startY: 1.72, dirX: -0.92, dirZ: -0.35, reach: 0.78, rise: 1.02, r: 0.155 },
  ];

  armDefs.forEach((arm) => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(arm.dirX * 0.12, arm.startY, arm.dirZ * 0.12),
      new THREE.Vector3(arm.dirX * arm.reach * 0.78, arm.startY + 0.04, arm.dirZ * arm.reach * 0.78),
      new THREE.Vector3(arm.dirX * arm.reach, arm.startY + 0.38, arm.dirZ * arm.reach),
      new THREE.Vector3(arm.dirX * arm.reach * 0.96, arm.startY + arm.rise, arm.dirZ * arm.reach * 0.96),
    ]);
    const tube = new THREE.TubeGeometry(curve, 12, arm.r, 10, false);
    tube.computeVertexNormals();
    parts.push(tube.index ? tube.toNonIndexed() : tube);

    const endPt = curve.getPoint(1);
    const cap = new THREE.SphereGeometry(arm.r * 0.98, 10, 8);
    cap.translate(endPt.x, endPt.y, endPt.z);
    parts.push(cap.index ? cap.toNonIndexed() : cap);
  });

  return mergeNonIndexedGeometries(parts);
}

/**
 * Notched circular floating Swamp Lilypad disc with upturned natural rim.
 */
export function createLilypadGeometry(): THREE.BufferGeometry {
  // Leave a 28-degree V-notch sector missing
  const notch = 0.48;
  const geo = new THREE.CircleGeometry(0.55, 18, notch * 0.5, Math.PI * 2 - notch);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z) / 0.55;
    // Slight upward bowl lip around the edge
    const cupY = Math.pow(r, 3) * 0.045;
    pos.setY(i, cupY);
  }
  geo.computeVertexNormals();
  return geo.index ? geo.toNonIndexed() : geo;
}

/**
 * Composite 3D Lotus Blossom (outer petal ring + inner upright petals + golden stamen core).
 */
export function createLotusGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  function makePetal(len: number, wid: number, tilt: number, ang: number, tint: [number, number, number]) {
    const g = new THREE.PlaneGeometry(wid, len, 2, 3);
    g.translate(0, len * 0.5, 0);
    const pos = g.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const v = py / len;
      const u = px / (wid * 0.5);
      // Taper into pointed lotus petal tip & gentle cup curvature
      const widthEnv = Math.sin(Math.pow(v, 0.72) * Math.PI);
      const x = px * Math.max(0.06, widthEnv);
      const z = Math.sin(v * Math.PI) * 0.055 - u * u * 0.022;
      pos.setXYZ(i, x, py, z);
      const tipBoost = 0.85 + 0.15 * v;
      colors[i * 3] = tint[0] * tipBoost;
      colors[i * 3 + 1] = tint[1] * tipBoost;
      colors[i * 3 + 2] = tint[2] * tipBoost;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.rotateX(tilt);
    g.rotateY(ang);
    g.computeVertexNormals();
    return g.index ? g.toNonIndexed() : g;
  }

  // Outer ring: 7 wide petals
  for (let i = 0; i < 7; i++) {
    const ang = (i / 7) * Math.PI * 2;
    parts.push(makePetal(0.28, 0.14, 1.05, ang, [1.0, 0.86, 0.92]));
  }
  // Inner ring: 6 upright petals
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2 + 0.28;
    parts.push(makePetal(0.22, 0.11, 0.56, ang, [1.0, 0.94, 0.97]));
  }
  // Golden stamen heart
  const core = new THREE.SphereGeometry(0.068, 8, 6);
  core.scale(1, 0.7, 1);
  core.translate(0, 0.055, 0);
  const coreNi = core.toNonIndexed();
  core.dispose();
  const cCount = coreNi.attributes.position.count;
  const cColors = new Float32Array(cCount * 3);
  for (let i = 0; i < cCount; i++) {
    cColors[i * 3] = 1.0;
    cColors[i * 3 + 1] = 0.84;
    cColors[i * 3 + 2] = 0.22;
  }
  coreNi.setAttribute("color", new THREE.BufferAttribute(cColors, 3));
  parts.push(coreNi);

  return mergeNonIndexedGeometries(parts);
}

export function createTreeGeometrySet(state: WorldState): TreeGeometrySet {
  return {
    pineTrunk: createPineTrunkGeometry(state),
    pineFoliage: createPineFoliageGeometry(state),
    broadTrunk: createBroadleafTrunkGeometry(state),
    broadCanopy: createBroadleafCanopyGeometry(state),
    rock: createRockGeometry(),
    basaltRock: createBasaltRockGeometry(),
    sandstoneRock: createSandstoneRockGeometry(),
    slateRock: createSlateRockGeometry(),
    crystalRock: createCrystalRockGeometry(),
    obsidianRock: createObsidianRockGeometry(),
    cactus: createCactusGeometry(),
    lilypad: createLilypadGeometry(),
    lotus: createLotusGeometry(),
  };
}

export function getZoneTerrainSegments(
  zoneCount: number,
  graphicsQuality: WorldState["graphicsQuality"],
  terrainSubdiv = 1.0
): number {
  const qMult =
    graphicsQuality === "low"
      ? 0.58
      : graphicsQuality === "medium"
      ? 0.82
      : 1.0;
  const baseSegs =
    zoneCount <= 1
      ? 224
      : zoneCount <= 4
      ? 152
      : zoneCount <= 16
      ? 96
      : zoneCount <= 36
      ? 68
      : 52;
  const maxSegs =
    zoneCount <= 1
      ? 384
      : zoneCount <= 4
      ? 256
      : zoneCount <= 16
      ? 160
      : zoneCount <= 36
      ? 112
      : 84;
  const subdiv = Math.max(0.5, Math.min(2.0, terrainSubdiv || 1.0));
  return Math.max(24, Math.min(maxSegs, Math.round(baseSegs * qMult * subdiv)));
}

export function buildZoneTerrainGeometry(
  evaluator: TerrainEvaluator,
  zone: ZoneConfig
): THREE.BufferGeometry {
  const segs = getZoneTerrainSegments(
    evaluator.activeZones.length,
    evaluator.state.graphicsQuality,
    evaluator.state.terrainSubdiv
  );
  const geo = new THREE.PlaneGeometry(ZONE_SIZE, ZONE_SIZE, segs, segs);
  geo.rotateX(-Math.PI * 0.5);

  const zc = getZoneCenter(zone.gx, zone.gz);
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const normalEps = Math.max(0.14, (ZONE_SIZE / segs) * 0.65);

  for (let i = 0; i < pos.count; i++) {
    const wx = zc.x + pos.getX(i);
    const wz = zc.z + pos.getZ(i);
    const wy = evaluator.getTerrainHeight(wx, wz);
    pos.setXYZ(i, wx, wy, wz);
    const [nx, ny, nz] = evaluator.getTerrainNormal(wx, wz, normalEps);
    norm.setXYZ(i, nx, ny, nz);
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
