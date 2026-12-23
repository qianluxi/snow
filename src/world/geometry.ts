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

/** 树冠宽度系数与倾斜角（rad）的渲染/碰撞共用夹取范围（专家意见4 三-问题2）。 */
export const TREE_WIDTH_MIN = 0.7;
export const TREE_WIDTH_MAX = 1.3;
export const TREE_TILT_LIMIT = 0.2;

function clampValue(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** 纯函数：渲染与碰撞共用的树冠宽度系数；非有限输入按 1。 */
export function treeVisualWidth(tree: { width?: number }): number {
  return Number.isFinite(tree.width) ? clampValue(tree.width as number, TREE_WIDTH_MIN, TREE_WIDTH_MAX) : 1;
}

/** 纯函数：渲染与碰撞共用的树体倾斜角（rad）；非有限输入按 0。 */
export function treeVisualTilt(tree: { tilt?: number }): number {
  return Number.isFinite(tree.tilt) ? clampValue(tree.tilt as number, -TREE_TILT_LIMIT, TREE_TILT_LIMIT) : 0;
}

export interface TreeGeometry {
  trunk: { radius: number; yMin: number; yMax: number };
  canopy: { baseRadius: number; yMin: number; yMax: number };
  /** 倾斜导致的树冠水平偏移上界（米，专家意见4 三-问题2）。 */
  horizontalOffset: number;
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

/**
 * 树：树干圆柱从地表 y 起，树冠圆锥底在 1.0*scale、顶在 4.4*scale。
 * 渲染宽度系数 width（0.7–1.3）与倾斜 tilt（±0.2 rad）同步纳入水平包围半径与倾斜偏移，
 * 使视觉树冠与碰撞包围体一致（专家意见4 三-问题2）。
 */
export function treeGeometry(
  tree: Pick<Tree, "y" | "scale"> & Partial<Pick<Tree, "width" | "tilt">>,
): TreeGeometry {
  const s = tree.scale;
  const width = treeVisualWidth(tree);
  const tilt = treeVisualTilt(tree);
  const canopyBottom = tree.y + TREE_CANOPY_BASE * s;
  const canopyTop = tree.y + (TREE_CANOPY_BASE + TREE_CANOPY_HEIGHT) * s;
  // 渲染时绕 x 轴 tilt*0.45、绕 z 轴 tilt 倾斜；取树冠顶部最大高度估算水平偏移上界。
  const topHeight = (TREE_CANOPY_BASE + TREE_CANOPY_HEIGHT) * s;
  const horizontalOffset = topHeight * (Math.sin(Math.abs(tilt)) + Math.sin(Math.abs(tilt) * 0.45));
  return {
    trunk: {
      radius: TREE_TRUNK_BOTTOM_RADIUS * s * width,
      yMin: tree.y,
      yMax: tree.y + TREE_TRUNK_HEIGHT * s,
    },
    canopy: {
      baseRadius: TREE_CANOPY_RADIUS * s * width,
      yMin: canopyBottom,
      yMax: canopyTop,
    },
    horizontalOffset,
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

/** 玩家胶囊与树在竖直方向有交叠时返回有效水平碰撞半径（含玩家半径、树宽与倾斜偏移）；否则返回 0。 */
export function treeCollisionRadius(
  tree: Pick<Tree, "x" | "y" | "z" | "scale"> & Partial<Pick<Tree, "width" | "tilt">>,
  capsule: PlayerCapsule,
): number {
  const geo = treeGeometry(tree);
  let radius = 0;
  if (overlaps(capsule.yMin, capsule.yMax, geo.trunk.yMin, geo.trunk.yMax)) {
    radius = Math.max(radius, geo.trunk.radius + geo.horizontalOffset);
  }
  if (overlaps(capsule.yMin, capsule.yMax, geo.canopy.yMin, geo.canopy.yMax)) {
    const lowest = Math.max(capsule.yMin, geo.canopy.yMin);
    const t = Math.max(0, Math.min(1, (geo.canopy.yMax - lowest) / (geo.canopy.yMax - geo.canopy.yMin)));
    radius = Math.max(radius, geo.canopy.baseRadius * t + geo.horizontalOffset);
  }
  return radius > 0 ? radius + capsule.radius : 0;
}

/** 玩家胶囊与岩石在竖直方向有交叠时返回有效水平碰撞半径（含玩家半径）；否则返回 0。 */
export function rockCollisionRadius(rock: Pick<Rock, "x" | "y" | "z" | "radius" | "scale">, capsule: PlayerCapsule): number {
  const geo = rockGeometry(rock);
  if (!overlaps(capsule.yMin, capsule.yMax, geo.yMin, geo.yMax)) return 0;
  return geo.horizontalRadius + capsule.radius;
}
