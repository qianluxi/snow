import { PLAYER_HEIGHT, PLAYER_RADIUS } from "../config.ts";
import type { Rock, Tree } from "./mountain.ts";

export const TREE_TRUNK_TOP_RADIUS = 0.2;
export const TREE_TRUNK_BOTTOM_RADIUS = 0.26;
export const TREE_TRUNK_HEIGHT = 1.1;
export const TREE_CANOPY_RADIUS = 1.35;
export const TREE_CANOPY_HEIGHT = 3.4;
export const TREE_CANOPY_BASE = 1.0;

export const ROCK_CENTER_Y_FACTOR = 0.45;
export const ROCK_HALF_HEIGHT_FACTOR = 0.85;
export const ROCK_RADIUS_X_FACTOR = 1.25;
export const ROCK_RADIUS_Z_FACTOR = 1.0;

export interface TreeGeometry {
  trunk: { radius: number; yMin: number; yMax: number };
  canopy: { baseRadius: number; yMin: number; yMax: number };
  yMin: number;
  yMax: number;
}

export interface RockGeometry {
  centerY: number;
  halfHeight: number;
  horizontalRadius: number;
  yMin: number;
  yMax: number;
}

export interface PlayerCapsule {
  yMin: number;
  yMax: number;
  radius: number;
}

/** 树：树干圆柱从地表 y 起，树冠圆锥底在 1.0*scale、顶在 4.4*scale。 */
export function treeGeometry(tree: Pick<Tree, "y" | "scale">): TreeGeometry {
  const s = tree.scale;
  const canopyBottom = tree.y + TREE_CANOPY_BASE * s;
  const canopyTop = tree.y + (TREE_CANOPY_BASE + TREE_CANOPY_HEIGHT) * s;
  return {
    trunk: {
      radius: TREE_TRUNK_BOTTOM_RADIUS * s,
      yMin: tree.y,
      yMax: tree.y + TREE_TRUNK_HEIGHT * s,
    },
    canopy: {
      baseRadius: TREE_CANOPY_RADIUS * s,
      yMin: canopyBottom,
      yMax: canopyTop,
    },
    yMin: tree.y,
    yMax: canopyTop,
  };
}

/**
 * 岩石：低多边形二十面体按 x=1.25r、y=0.85r*scale、z=1.0r 缩放，中心抬升 0.45r。
 * 渲染还会绕 x/z 轴倾斜，最长半轴可能转入水平面，故水平包围半径取三个半轴的最大值。
 */
export function rockGeometry(rock: Pick<Rock, "y" | "radius" | "scale">): RockGeometry {
  const halfHeight = rock.radius * ROCK_HALF_HEIGHT_FACTOR * rock.scale;
  const centerY = rock.y + rock.radius * ROCK_CENTER_Y_FACTOR;
  const horizontalRadius = Math.max(
    rock.radius * ROCK_RADIUS_X_FACTOR,
    rock.radius * ROCK_RADIUS_Z_FACTOR,
    halfHeight,
  );
  return {
    centerY,
    halfHeight,
    horizontalRadius,
    yMin: centerY - halfHeight,
    yMax: centerY + halfHeight,
  };
}

/** 玩家胶囊：脚底在 state.y，头顶在 state.y + PLAYER_HEIGHT。 */
export function playerCapsule(y: number): PlayerCapsule {
  return { yMin: y, yMax: y + PLAYER_HEIGHT, radius: PLAYER_RADIUS };
}

function overlaps(aMin: number, aMax: number, bMin: number, bMax: number): boolean {
  return aMin < bMax && aMax > bMin;
}

/** 玩家胶囊与树在竖直方向有交叠时返回有效水平碰撞半径（含玩家半径）；否则返回 0。 */
export function treeCollisionRadius(tree: Pick<Tree, "x" | "y" | "z" | "scale">, capsule: PlayerCapsule): number {
  const geo = treeGeometry(tree);
  let radius = 0;
  if (overlaps(capsule.yMin, capsule.yMax, geo.trunk.yMin, geo.trunk.yMax)) {
    radius = Math.max(radius, geo.trunk.radius);
  }
  if (overlaps(capsule.yMin, capsule.yMax, geo.canopy.yMin, geo.canopy.yMax)) {
    const lowest = Math.max(capsule.yMin, geo.canopy.yMin);
    const t = Math.max(0, Math.min(1, (geo.canopy.yMax - lowest) / (geo.canopy.yMax - geo.canopy.yMin)));
    radius = Math.max(radius, geo.canopy.baseRadius * t);
  }
  return radius > 0 ? radius + capsule.radius : 0;
}

/** 玩家胶囊与岩石在竖直方向有交叠时返回有效水平碰撞半径（含玩家半径）；否则返回 0。 */
export function rockCollisionRadius(rock: Pick<Rock, "x" | "y" | "z" | "radius" | "scale">, capsule: PlayerCapsule): number {
  const geo = rockGeometry(rock);
  if (!overlaps(capsule.yMin, capsule.yMax, geo.yMin, geo.yMax)) return 0;
  return geo.horizontalRadius + capsule.radius;
}
