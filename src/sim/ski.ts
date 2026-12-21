import {
  AIR_DRAG_QUAD,
  BOUNDS_INSET,
  BRAKE_RATE,
  COLLISION_SLOW,
  DRAG_QUAD,
  EDGE_RATE,
  FINISH_Z,
  GRAVITY,
  GRIP_BASE,
  GRIP_BRAKE_EXTRA,
  GRIP_EDGE,
  GRIP_WEIGHT,
  JUMP_VELOCITY,
  LAND_EPS,
  LAND_PENALTY,
  LAND_PENALTY_BASE,
  MAX_SPEED,
  RAMP_TRIGGER_HEIGHT,
  ROLL_RATE,
  START_Z,
  STUCK_SPEED,
  STUCK_TIME,
  TUCK_DRAG_FACTOR,
  TURN_K,
  TURN_SPEED_REF,
  WEIGHT_RATE,
} from "../config.ts";
import { corridorHalfWidth, heightAt, type Normal } from "./heightfield.ts";
import { playerCapsule, rockCollisionRadius, treeCollisionRadius } from "../world/geometry.ts";
import type { World } from "../world/mountain.ts";

export type JumpCause = "none" | "ollie" | "ramp";

export interface SkiInput {
  edge: number;
  weight: number;
  brake: boolean;
  jump: boolean;
  tuck: boolean;
}

export interface SkiState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  edge: number;
  weight: number;
  grounded: boolean;
  airTime: number;
  bestAirTime: number;
  jumpGuard: JumpCause;
  rampArmed: boolean;
  stuckTime: number;
  stuck: boolean;
  finished: boolean;
  time: number;
  jumpScore: number;
  landingPenalty: number;
  resets: number;
  landings: number;
  ollieJumps: number;
  rampJumps: number;
}

export interface StepOptions {
  terrain?: (x: number, z: number) => number;
  world?: World;
}

export type SkiTerrain = (x: number, z: number) => number;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function approach(current: number, target: number, maxDelta: number): number {
  const delta = target - current;
  if (Math.abs(delta) <= maxDelta) return target;
  return current + Math.sign(delta) * maxDelta;
}

function terrainNormal(terrain: SkiTerrain, x: number, z: number, eps = 0.25): Normal {
  const dhdx = (terrain(x + eps, z) - terrain(x - eps, z)) / (2 * eps);
  const dhdz = (terrain(x, z + eps) - terrain(x, z - eps)) / (2 * eps);
  const len = Math.hypot(-dhdx, 1, -dhdz);
  return { nx: -dhdx / len, ny: 1 / len, nz: -dhdz / len };
}

export function createSkiState(terrain: SkiTerrain = heightAt): SkiState {
  return {
    x: 0,
    y: terrain(0, START_Z),
    z: START_Z,
    vx: 0,
    vy: 0,
    vz: 0,
    heading: 0,
    edge: 0,
    weight: 0,
    grounded: true,
    airTime: 0,
    bestAirTime: 0,
    jumpGuard: "none",
    rampArmed: true,
    stuckTime: 0,
    stuck: false,
    finished: false,
    time: 0,
    jumpScore: 0,
    landingPenalty: 0,
    resets: 0,
    landings: 0,
    ollieJumps: 0,
    rampJumps: 0,
  };
}

export function resetSkiState(state: SkiState, terrain: SkiTerrain = heightAt): SkiState {
  const fresh = createSkiState(terrain);
  Object.assign(state, fresh);
  return state;
}

export function horizontalSpeed(state: SkiState): number {
  return Math.hypot(state.vx, state.vz);
}

export function speed3(state: SkiState): number {
  return Math.hypot(state.vx, state.vy, state.vz);
}

/** 机械能（单位质量），用于验证耗散系统不会凭空增能。 */
export function mechanicalEnergy(state: SkiState): number {
  return 0.5 * (state.vx * state.vx + state.vy * state.vy + state.vz * state.vz) + GRAVITY * state.y;
}

function enforceCorridor(state: SkiState, terrain: SkiTerrain): boolean {
  const hw = corridorHalfWidth(state.z);
  if (Math.abs(state.x) <= hw) return false;
  const sign = state.x >= 0 ? 1 : -1;
  state.x = sign * Math.max(0, hw - BOUNDS_INSET);
  state.z = Math.max(0, state.z);
  state.vx = 0;
  state.vz = 0;
  state.vy = 0;
  state.grounded = true;
  state.airTime = 0;
  state.jumpGuard = "none";
  state.rampArmed = true;
  state.stuckTime = 0;
  state.stuck = false;
  state.heading = 0;
  state.y = terrain(state.x, state.z);
  state.resets += 1;
  return true;
}

function land(state: SkiState, terrain: SkiTerrain): void {
  const h = terrain(state.x, state.z);
  state.y = h;
  state.grounded = true;
  state.vy = 0;
  const speed = Math.hypot(state.vx, state.vz);
  let penalty = 0;
  if (speed > 1e-4) {
    const fx = Math.sin(state.heading);
    const fz = Math.cos(state.heading);
    const alignment = clamp((state.vx * fx + state.vz * fz) / speed, -1, 1);
    const angle = Math.acos(alignment);
    penalty = clamp(LAND_PENALTY_BASE + LAND_PENALTY * (angle / Math.PI), 0, 0.62);
    const factor = 1 - penalty;
    state.vx *= factor;
    state.vz *= factor;
  }
  state.landingPenalty = penalty;
  if (state.airTime > 0.08) {
    const causeBonus = state.jumpGuard === "ramp" ? 15 : 0;
    const speedBonus = 1 + Math.min(speed, 30) / 60;
    const gained = Math.round((state.airTime * 12 + causeBonus) * speedBonus);
    state.jumpScore += gained;
    state.bestAirTime = Math.max(state.bestAirTime, state.airTime);
    state.landings += 1;
  }
  state.airTime = 0;
  state.jumpGuard = "none";
}

function pushOutOfObstacle(
  state: SkiState,
  dx: number,
  dz: number,
  dist: number,
  minDist: number,
  terrain: SkiTerrain,
): void {
  const nx = dist > 1e-5 ? dx / dist : 1;
  const nz = dist > 1e-5 ? dz / dist : 0;
  const overlap = minDist - dist;
  state.x += nx * overlap;
  state.z += nz * overlap;
  const inward = state.vx * nx + state.vz * nz;
  if (inward < 0) {
    state.vx -= inward * nx * 1.2;
    state.vz -= inward * nz * 1.2;
  }
  state.vx *= COLLISION_SLOW;
  state.vz *= COLLISION_SLOW;
  if (state.grounded) state.y = terrain(state.x, state.z);
}

/** 三维碰撞：只有玩家胶囊与树/石在竖直方向有交叠时才推出并减速，腾空可飞越。 */
function resolveObstacles(state: SkiState, world: World, terrain: SkiTerrain): void {
  for (const rock of world.rocks) {
    const dz = state.z - rock.z;
    if (Math.abs(dz) > 4) continue;
    const minDist = rockCollisionRadius(rock, playerCapsule(state.y));
    if (minDist <= 0) continue;
    const dx = state.x - rock.x;
    const dist = Math.hypot(dx, dz);
    if (dist >= minDist) continue;
    pushOutOfObstacle(state, dx, dz, dist, minDist, terrain);
  }
  for (const tree of world.trees) {
    const dz = state.z - tree.z;
    if (Math.abs(dz) > 4) continue;
    const minDist = treeCollisionRadius(tree, playerCapsule(state.y));
    if (minDist <= 0) continue;
    const dx = state.x - tree.x;
    const dist = Math.hypot(dx, dz);
    if (dist >= minDist) continue;
    pushOutOfObstacle(state, dx, dz, dist, minDist, terrain);
  }
}

function updateStuck(state: SkiState, dt: number): void {
  if (state.grounded && horizontalSpeed(state) < STUCK_SPEED) {
    state.stuckTime += dt;
    state.stuck = state.stuckTime >= STUCK_TIME;
  } else {
    state.stuckTime = 0;
    state.stuck = false;
  }
}

export function stepSki(state: SkiState, input: SkiInput, dt: number, options: StepOptions = {}): SkiState {
  if (state.finished) return state;
  const terrain = options.terrain ?? heightAt;
  const world = options.world;
  const step = Math.min(Math.max(dt, 0), 0.05);
  if (step <= 0) return state;

  state.time += step;

  const edgeTarget = clamp(Number.isFinite(input.edge) ? input.edge : 0, -1, 1);
  const weightTarget = clamp(Number.isFinite(input.weight) ? input.weight : 0, -1, 1);
  state.edge = approach(state.edge, edgeTarget, EDGE_RATE * step);
  state.weight = approach(state.weight, weightTarget, WEIGHT_RATE * step);

  if (!state.grounded) {
    // 空中不换刃、不转向，只受重力与空气阻力。
    state.airTime += step;
    state.vy -= GRAVITY * step;
    const airSpeed = Math.hypot(state.vx, state.vy, state.vz);
    if (airSpeed > 1e-6) {
      const drag = Math.exp(-AIR_DRAG_QUAD * airSpeed * step);
      state.vx *= drag;
      state.vz *= drag;
    }
    state.x += state.vx * step;
    state.z += state.vz * step;
    state.y += state.vy * step;

    const hSpeed = Math.hypot(state.vx, state.vz);
    if (hSpeed > MAX_SPEED) {
      const k = MAX_SPEED / hSpeed;
      state.vx *= k;
      state.vz *= k;
    }

    if (enforceCorridor(state, terrain)) return state;

    if (state.z >= FINISH_Z) {
      state.finished = true;
      return state;
    }

    if (world) resolveObstacles(state, world, terrain);

    const ground = terrain(state.x, state.z);
    if (state.y <= ground + LAND_EPS && state.vy <= 0) {
      land(state, terrain);
    }
    updateStuck(state, step);
    return state;
  }

  // 地面：更新法线与朝向。
  const h = terrain(state.x, state.z);
  state.y = h;
  const n = terrainNormal(terrain, state.x, state.z);

  // 起跳：ollie 与跳台共用 jumpGuard，空中期间禁止再次触发。
  if (input.jump && state.jumpGuard === "none") {
    state.vx += n.nx * JUMP_VELOCITY;
    state.vz += n.nz * JUMP_VELOCITY;
    state.vy = n.ny * JUMP_VELOCITY;
    state.grounded = false;
    state.jumpGuard = "ollie";
    state.airTime = 0;
    state.ollieJumps += 1;
    return state;
  }

  if (world) {
    let inAnyRamp = false;
    for (const ramp of world.ramps) {
      if (Math.hypot(state.x - ramp.x, state.z - ramp.z) >= ramp.radius) continue;
      if (Math.abs(state.y - ramp.y) > RAMP_TRIGGER_HEIGHT) continue;
      inAnyRamp = true;
      if (state.rampArmed && state.jumpGuard === "none") {
        const speed = Math.hypot(state.vx, state.vz);
        state.vy = n.ny * (ramp.kick + speed * ramp.speedFactor);
        state.grounded = false;
        state.jumpGuard = "ramp";
        state.rampArmed = false;
        state.airTime = 0;
        state.rampJumps += 1;
        return state;
      }
    }
    if (!inAnyRamp) state.rampArmed = true;
  }

  const speedBefore = Math.hypot(state.vx, state.vz);

  // 换刃转向：空中已由上方分支排除。相机沿 +z 看，屏幕右 =-x，故 e>0 时 heading 减小（右转）。
  const turnScale = TURN_K * state.edge * (1 / (1 + speedBefore / TURN_SPEED_REF)) * (0.5 + 0.5 * state.weight);
  state.heading -= turnScale * step;
  if (state.heading > Math.PI) state.heading -= Math.PI * 2;
  if (state.heading < -Math.PI) state.heading += Math.PI * 2;

  // 重力投影到切平面后的水平分量。
  const aY = -GRAVITY;
  const gDotN = aY * n.ny;
  const ax = -n.nx * gDotN;
  const az = -n.nz * gDotN;
  state.vx += ax * step;
  state.vz += az * step;

  const fx = Math.sin(state.heading);
  const fz = Math.cos(state.heading);
  const rx = Math.cos(state.heading);
  const rz = -Math.sin(state.heading);

  let vPar = state.vx * fx + state.vz * fz;
  let vPerp = state.vx * rx + state.vz * rz;

  // 抓地：侧滑指数衰减；刻滑（|e| 大、重心靠前）更抓地。
  const brake = input.brake === true;
  const grip = clamp(
    GRIP_BASE + GRIP_EDGE * Math.abs(state.edge) + GRIP_WEIGHT * state.weight + (brake ? GRIP_BRAKE_EXTRA : 0),
    0.08,
    12,
  );
  vPerp *= Math.exp(-grip * step);

  // 沿板方向：滚动阻力/刹车 + 二次空气阻力 + 绝对上限。
  const speed = Math.hypot(vPar, vPerp);
  const dragQuad = !brake && input.tuck === true ? DRAG_QUAD * TUCK_DRAG_FACTOR : DRAG_QUAD;
  const decay = (brake ? BRAKE_RATE : ROLL_RATE) * step + dragQuad * speed * step;
  vPar *= Math.exp(-decay);

  state.vx = vPar * fx + vPerp * rx;
  state.vz = vPar * fz + vPerp * rz;

  const newSpeed = Math.hypot(state.vx, state.vz);
  if (newSpeed > MAX_SPEED) {
    const k = MAX_SPEED / newSpeed;
    state.vx *= k;
    state.vz *= k;
  }

  state.x += state.vx * step;
  state.z += state.vz * step;

  if (enforceCorridor(state, terrain)) return state;

  if (world) resolveObstacles(state, world, terrain);

  const ground = terrain(state.x, state.z);
  state.y = ground;
  state.vy = 0;
  state.airTime = 0;

  if (state.z >= FINISH_Z) {
    state.finished = true;
    state.stuck = false;
    return state;
  }

  updateStuck(state, step);
  return state;
}
