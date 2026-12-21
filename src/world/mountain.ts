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

  // 森林带：先在雪道两侧生成 28 个群落中心，再让大部分树围绕群落聚集，形成疏密有致的森林带。
  const clusters: { x: number; z: number; side: number }[] = [];
  for (let i = 0; i < 28; i++) {
    const cz = -20 + rng() * 895;
    const chw = corridorHalfWidth(cz);
    const cside = rng() < 0.5 ? -1 : 1;
    const cx = cside * (chw + 6 + rng() * 34);
    clusters.push({ x: cx, z: cz, side: cside });
  }

  const trees: Tree[] = [];
  for (let i = 0; i < 190; i++) {
    const nearEdge = i < 22;
    const clustered = !nearEdge && rng() < 0.82;
    let z = nearEdge ? 95 + rng() * 710 : -25 + rng() * 905;
    let side = rng() < 0.5 ? -1 : 1;
    let x: number;
    if (nearEdge) {
      const hw = corridorHalfWidth(z);
      x = side * hw * (0.86 + rng() * 0.09);
    } else if (clustered) {
      const cluster = clusters[Math.floor(rng() * clusters.length)];
      z = Math.max(-25, Math.min(880, cluster.z + (rng() - 0.5) * 26));
      side = cluster.side;
      const hw = corridorHalfWidth(z);
      x = cluster.x + (rng() - 0.5) * 18;
      if (Math.abs(x) < hw + 2.8) x = side * (hw + 2.8 + rng() * 8);
    } else {
      const hw = corridorHalfWidth(z);
      x = side * (hw + 2.8 + rng() * 44);
    }
    // 近景（距雪道 ≤14 m）树保持更大轮廓（1.15–2.05 倍），中远景树 0.8–1.95 倍；碰撞几何与渲染共用同一 scale。
    const nearCorridor = Math.abs(x) - corridorHalfWidth(z) <= 14;
    const scale = nearCorridor ? 1.15 + rng() * 0.9 : 0.8 + rng() * 1.15;
    const tone = rng();
    const variant = Math.floor(rng() * 5);
    if (nearEdge && ramps.some((r) => Math.hypot(r.x - x, r.z - z) < r.radius + 10)) continue;
    trees.push({ x, y: heightAt(x, z), z, scale, tone, variant });
  }

  return { seed, trees, rocks, ramps };
}

export function clampSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 1;
  return Math.trunc(seed) >>> 0 || 1;
}

export { FINISH_Z };
