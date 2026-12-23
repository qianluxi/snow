import { FINISH_Z, RAMP_MIN_KICK, RAMP_SPEED_FACTOR } from "../config.ts";
import { corridorHalfWidth, heightAt } from "../sim/heightfield.ts";

export interface Tree {
  x: number;
  y: number;
  z: number;
  scale: number;
  tone: number;
  /** 松树轮廓变体 0–4（渲染侧使用；省略时按 tone 推导，保持旧测试字面量兼容）。 */
  variant?: number;
  /** 冠幅/树干横向宽度系数（0.82–1.14，专家意见3 三-3：不同宽度）；省略按 1。 */
  width?: number;
  /** 倾斜弧度（约 ±0.11 rad，专家意见3 三-3：不同倾斜程度）；省略按 0。 */
  tilt?: number;
}

export interface Rock {
  x: number;
  y: number;
  z: number;
  radius: number;
  scale: number;
  rot: number;
  tone: number;
  /** 岩石形状变体 0–2（渲染侧使用；省略时按 tone 推导）。 */
  variant?: number;
}

export interface Ramp {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  kick: number;
  speedFactor: number;
  rot: number;
}

export interface World {
  seed: number;
  trees: Tree[];
  rocks: Rock[];
  ramps: Ramp[];
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 森林分区（专家意见2 三-2）：雪道边缘、近侧密集松树群、中景森林带、远景山脚轮廓。 */
export type TreeZone = "edge" | "near" | "mid" | "far";

/**
 * 各分区树木数量：合计 600 棵（专家意见3 三-3：先改变空间分布再决定是否加量，暂不超过 600 棵）。
 * edge=雪道边缘障碍、near=近侧密集松树群、mid=连续但不封闭的森林带、far=山脚远景轮廓。
 */
export const TREE_ZONE_COUNTS: Readonly<Record<TreeZone, number>> = {
  edge: 22,
  near: 196,
  mid: 252,
  far: 130,
};

/** 分区边界：到雪道边缘的距离（米）；近景阈值与渲染侧 NEAR_TREE_DISTANCE 对齐。 */
export const TREE_NEAR_DISTANCE = 14;
export const TREE_MID_DISTANCE = 45;

/** 纯函数：按到雪道边缘的距离划分森林分区（雪道内为 edge）。 */
export function treeZoneFor(tree: { x: number; z: number }): TreeZone {
  const x = Number.isFinite(tree.x) ? tree.x : 0;
  const z = Number.isFinite(tree.z) ? tree.z : 0;
  const distance = Math.abs(x) - corridorHalfWidth(z);
  if (distance < 0) return "edge";
  if (distance <= TREE_NEAR_DISTANCE) return "near";
  if (distance <= TREE_MID_DISTANCE) return "mid";
  return "far";
}

/** 森林植被带：局部密集林地、稀疏林地、裸露岩石区（专家意见4 二-3）。 */
export type ForestBand = "dense" | "sparse" | "bare";

/** 纯函数：低频森林密度场（0–1，确定性）；用于形成局部密集/稀疏/裸岩区，而非均匀撒点。 */
export function forestDensityAt(x: number, z: number): number {
  const xx = Number.isFinite(x) ? x : 0;
  const zz = Number.isFinite(z) ? z : 0;
  // 与赛道关系：雪道外侧近中景带更易形成连续密集森林包围，远处回落为疏林/裸岩。
  const distance = Math.abs(xx) - corridorHalfWidth(zz);
  const corridorWrap = distance >= -2 ? 1 - Math.min(1, Math.max(0, (distance - 6) / 46)) : 1;
  const wave =
    0.45 +
    0.27 * Math.sin(zz * 0.019 + xx * 0.011) +
    0.15 * Math.sin(zz * 0.043 - xx * 0.027 + 1.7) +
    0.06 * Math.cos(zz * 0.011 + xx * 0.051) +
    0.09 * corridorWrap;
  return wave < 0 ? 0 : wave > 1 ? 1 : wave;
}

/** 纯函数：按密度场划分密集林地 / 稀疏林地 / 裸岩区。 */
export function forestBandAt(x: number, z: number): ForestBand {
  const density = forestDensityAt(x, z);
  if (density >= 0.62) return "dense";
  if (density >= 0.38) return "sparse";
  return "bare";
}

export function generateWorld(seed: number): World {
  const rng = mulberry32(seed);

  const ramps: Ramp[] = [];
  for (let i = 0; i < 4; i++) {
    const z = 175 + i * 172 + (rng() - 0.5) * 26;
    const x = (rng() * 2 - 1) * 20;
    ramps.push({
      id: i,
      x,
      y: heightAt(x, z),
      z,
      radius: 4.4,
      kick: RAMP_MIN_KICK + rng() * 0.8,
      speedFactor: RAMP_SPEED_FACTOR + (rng() - 0.5) * 0.04,
      rot: rng() * Math.PI * 2,
    });
  }

  const rocks: Rock[] = [];
  for (let i = 0; i < 72; i++) {
    const inside = i < 30;
    const z = inside ? 95 + rng() * 710 : -10 + rng() * 880;
    const hw = corridorHalfWidth(z);
    const side = rng() < 0.5 ? -1 : 1;
    const x = inside
      ? side * hw * (0.76 + rng() * 0.2)
      : side * (hw + 2 + rng() * 40);
    const radius = 0.45 + rng() * 0.85;
    const rot = rng() * Math.PI * 2;
    const scale = 0.7 + rng() * 0.9;
    const tone = rng();
    const variant = Math.floor(rng() * 3);
    if (ramps.some((r) => Math.hypot(r.x - x, r.z - z) < r.radius + radius + 8)) continue;
    rocks.push({ x, y: heightAt(x, z), z, radius, scale, rot, tone, variant });
  }

  // 森林（与 golden 基线一致的 600 棵基础布置；终点段加密由 finishForestSpecs 独立追加，
  // 避免扰动已有随机序列而影响 z140/z350 机位）。
  const clusters: { x: number; z: number; side: number }[] = [];
  const midClusterCount = 48;
  for (let i = 0; i < midClusterCount; i++) {
    const cz = -20 + (i / midClusterCount) * 905 + (rng() - 0.5) * 12;
    const chw = corridorHalfWidth(cz);
    const cside = i % 2 === 0 ? -1 : 1;
    const cx = cside * (chw + TREE_NEAR_DISTANCE + 3 + rng() * 26);
    clusters.push({ x: cx, z: cz, side: cside });
  }
  // 近侧松树群中心 32 个：沿雪道左右交替，紧贴雪道外侧 2.8–11 m。
  const nearClusters: { x: number; z: number; side: number }[] = [];
  const nearClusterCount = 32;
  for (let i = 0; i < nearClusterCount; i++) {
    const cz = 92 + (i / nearClusterCount) * 715 + (rng() - 0.5) * 10;
    const chw = corridorHalfWidth(cz);
    const cside = i % 2 === 0 ? 1 : -1;
    nearClusters.push({ x: cside * (chw + 3.2 + rng() * 7.2), z: cz, side: cside });
  }

  const trees: Tree[] = [];
  const pushTree = (x: number, z: number, avoidRamp: boolean): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (avoidRamp && ramps.some((r) => Math.hypot(r.x - x, r.z - z) < r.radius + 10)) return;
    // 近景（距雪道 ≤14 m）树保持更大轮廓（1.15–2.05 倍），中远景树 0.8–1.95 倍；碰撞几何与渲染共用同一 scale。
    const nearCorridor = Math.abs(x) - corridorHalfWidth(z) <= TREE_NEAR_DISTANCE;
    const scale = nearCorridor ? 1.15 + rng() * 0.9 : 0.8 + rng() * 1.15;
    const tone = rng();
    const variant = Math.floor(rng() * 5);
    const width = 0.82 + rng() * 0.32;
    const tilt = (rng() - 0.5) * 0.22;
    trees.push({ x, y: heightAt(x, z), z, scale, tone, variant, width, tilt });
  };

  // 1) 雪道边缘：保留 22 棵（位于雪道内侧边缘），作为近景障碍与刻滑参照。
  for (let i = 0; i < TREE_ZONE_COUNTS.edge; i++) {
    const z = 95 + rng() * 710;
    const side = rng() < 0.5 ? -1 : 1;
    const hw = corridorHalfWidth(z);
    pushTree(side * hw * (0.86 + rng() * 0.09), z, true);
  }

  // 2) 近侧密集松树群：围绕 32 个群落中心，全部落在距雪道 2.8–14 m 的近景带内。
  for (let i = 0; i < TREE_ZONE_COUNTS.near; i++) {
    const cluster = nearClusters[Math.floor(rng() * nearClusters.length)];
    const z = Math.max(95, Math.min(805, cluster.z + (rng() - 0.5) * 20));
    const hw = corridorHalfWidth(z);
    let x = cluster.x + (rng() - 0.5) * 9;
    const distance = Math.abs(x) - hw;
    if (distance < 2.8) x = cluster.side * (hw + 2.8 + rng() * 6);
    else if (distance > TREE_NEAR_DISTANCE) x = cluster.side * (hw + 2.8 + rng() * 11);
    pushTree(x, z, true);
  }

  // 3) 中景森林带：90% 围绕 48 个沿程群落中心聚集（纵向约每 19 m 间隔，左右交替），其余散点；
  //    若落到近景带内则向外推回中景区，保证形成连续但不封闭的森林带。
  for (let i = 0; i < TREE_ZONE_COUNTS.mid; i++) {
    const clustered = rng() < 0.9;
    let z = -25 + rng() * 905;
    let side = rng() < 0.5 ? -1 : 1;
    let x: number;
    if (clustered) {
      const cluster = clusters[Math.floor(rng() * clusters.length)];
      z = Math.max(-25, Math.min(880, cluster.z + (rng() - 0.5) * 28));
      side = cluster.side;
      const hw = corridorHalfWidth(z);
      x = cluster.x + (rng() - 0.5) * 20;
      const distance = Math.abs(x) - hw;
      if (distance < TREE_NEAR_DISTANCE + 1) x = side * (hw + TREE_NEAR_DISTANCE + 1 + rng() * 10);
      else if (distance > TREE_MID_DISTANCE) x = side * (hw + TREE_MID_DISTANCE - 6 - rng() * 14);
    } else {
      const hw = corridorHalfWidth(z);
      x = side * (hw + TREE_NEAR_DISTANCE + 1.5 + rng() * (TREE_MID_DISTANCE - TREE_NEAR_DISTANCE - 2));
    }
    pushTree(x, z, true);
  }

  // 4) 远景山脚轮廓：远离雪道（>45 m），由渲染侧 LOD 合并为单层低细节轮廓，填补山脚与天空之间的空白。
  for (let i = 0; i < TREE_ZONE_COUNTS.far; i++) {
    const z = -25 + rng() * 905;
    const side = i % 2 === 0 ? -1 : 1;
    const hw = corridorHalfWidth(z);
    const x = side * (hw + TREE_MID_DISTANCE + 2 + rng() * 100);
    pushTree(x, z, false);
  }

  return { seed, trees, rocks, ramps };
}

/**
 * 纯函数：终点段连续森林（视觉-only，独立于 600 棵基础树，不改变既有随机序列）。
 * 在终点前后沿雪道两侧按固定行距 12 m 成带种树（每行左右各 2 棵），
 * 保证 z760/z830 机位两侧出现连续可辨识松林，形成终点包围感。
 */
export function finishForestSpecs(seed: number): Tree[] {
  const rng = mulberry32((seed ^ 0x7e11f0) >>> 0);
  const trees: Tree[] = [];
  const zStart = FINISH_Z - 55;
  const zEnd = FINISH_Z + 120;
  const rowStep = 12;
  for (let z0 = zStart; z0 <= zEnd; z0 += rowStep) {
    for (const side of [-1, 1]) {
      for (let lane = 0; lane < 2; lane++) {
        const z = Math.max(zStart, Math.min(zEnd, z0 + (rng() - 0.5) * 5));
        const hw = corridorHalfWidth(z);
        const offset = 3.2 + lane * 5.4 + rng() * 3.2;
        const x = side * (hw + offset);
        const scale = 1.25 + rng() * 0.85;
        const tone = rng();
        const variant = Math.floor(rng() * 5);
        const width = 0.86 + rng() * 0.26;
        const tilt = (rng() - 0.5) * 0.16;
        trees.push({ x, y: heightAt(x, z), z, scale, tone, variant, width, tilt });
      }
    }
  }
  return trees;
}

export interface FinishMound {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  tone: number;
}

/** 纯函数：终点周围雪堆/岩石（视觉-only，确定性）：沿终点两侧散落雪堆与少量岩石。 */
export function finishScenerySpecs(seed: number): { rocks: Rock[]; mounds: FinishMound[] } {
  const rng = mulberry32((seed ^ 0x5c0e11) >>> 0);
  const rocks: Rock[] = [];
  const mounds: FinishMound[] = [];
  for (let i = 0; i < 18; i++) {
    const z = FINISH_Z - 45 + rng() * 135;
    const side = rng() < 0.5 ? -1 : 1;
    const hw = corridorHalfWidth(z);
    const x = side * (hw + 4 + rng() * 22);
    const y = heightAt(x, z);
    if (i % 3 === 0) {
      rocks.push({
        x,
        y,
        z,
        radius: 0.7 + rng() * 1.1,
        scale: 0.8 + rng() * 0.7,
        rot: rng() * Math.PI * 2,
        tone: rng(),
        variant: Math.floor(rng() * 3),
      });
    } else {
      const rx = 1.6 + rng() * 2.6;
      mounds.push({
        x,
        y: y + 0.1,
        z,
        rx,
        ry: 0.45 + rng() * 0.45,
        rz: rx * (0.7 + rng() * 0.5),
        tone: rng(),
      });
    }
  }
  return { rocks, mounds };
}

export function clampSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 1;
  return Math.trunc(seed) >>> 0 || 1;
}

export { FINISH_Z };
