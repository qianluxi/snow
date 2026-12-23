import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  RAMP_LENGTH,
  RAMP_RIM_HEIGHT,
  RAMP_RIM_WIDTH,
  RAMP_ROWS,
  RAMP_SKIRT,
  RAMP_WIDTH,
  RIDGE_SPECS,
  SPRAY_FRAGMENT_SHADER,
  TERRAIN_GROOMED_BAND_FREQ,
  TERRAIN_STEP,
  TRAIL_CAPACITY,
  createTerrainNormalTexture,
  createTerrainRoughnessTexture,
  landingEffectSpec,
  landingMistCount,
  poseTargets,
  rampProfileHeight,
  rampSurfaceData,
  ridgeAerialPerspective,
  ridgeLayerGeometry,
  ridgeParallaxFactor,
  skiBindingSpec,
  skiBoardLayout,
  skiTipLayout,
  sprayFanCone,
  sprayTailOffset,
  sprayVisual,
  terrainGrainHeight,
  terrainSastrugiHeight,
  trailSamplesForStep,
} from "../src/view/renderer.ts";
import { TREE_ZONE_COUNTS, generateWorld, treeZoneFor } from "../src/world/mountain.ts";
import { MAX_SPEED, RAMP_TRIGGER_HEIGHT } from "../src/config.ts";

/**
 * 视觉验收（专家意见2 四-3）：把验收从纯函数参数扩展到最终渲染所用数据。
 * 材质：实际生成的法线/粗糙度贴图数据是否无缝、过滤是否正确、顶点色是否欠采样；
 * 动态：低帧率下滑痕是否连续、喷雪是否对称、落地雪雾与粒子消失是否自然；
 * 画面：山体是否有纵深、森林是否丰富、人物/雪板/跳台是否成形。
 * 真实 GPU 上的画面仍需人工复核（见专家意见2 四-1），此处只做命令行可执行的静态验收。
 */

test("材质验收：雪面贴图无接缝、过滤正确且顶点色不欠采样", () => {
  const size = 256;
  const normal = createTerrainNormalTexture(size, 0x7e44a1, 8);
  const rough = createTerrainRoughnessTexture(size, 0x51f15e, 8);
  for (const texture of [normal, rough]) {
    assert.equal(texture.magFilter, THREE.LinearFilter, "放大应使用线性过滤，避免远景闪烁");
    assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter, "缩小应使用三线性 mipmap，抑制摩尔纹");
    assert.equal(texture.generateMipmaps, true);
    assert.ok(texture.anisotropy >= 1 && texture.anisotropy <= 8);
    assert.equal(texture.wrapS, THREE.RepeatWrapping);
    assert.equal(texture.wrapT, THREE.RepeatWrapping);
  }

  // 贴图数据接缝：回绕处的相邻差分应与内部相邻差分同量级。
  const data = normal.image.data as Uint8Array;
  const channelAt = (x: number, y: number, channel: number): number =>
    data[(((y + size) % size) * size + ((x + size) % size)) * 4 + channel];
  let seam = 0;
  let inner = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const diff =
        Math.abs(channelAt(x + 1, y, 0) - channelAt(x, y, 0)) + Math.abs(channelAt(x + 1, y, 1) - channelAt(x, y, 1));
      if (x === size - 1) seam += diff;
      else inner += diff;
    }
  }
  const seamMean = seam / size;
  const innerMean = inner / (size * (size - 1));
  assert.ok(
    seamMean <= innerMean * 1.5 + 1e-6,
    `法线贴图回绕接缝不应异常：seam=${seamMean.toFixed(3)} inner=${innerMean.toFixed(3)}`,
  );

  // 构成高度场的每一层都严格周期：H(0,y)=H(N,y)、H(x,0)=H(x,N)。
  for (const y of [0, 17, 128, size - 1]) {
    assert.equal(terrainGrainHeight(0, y, size, 0x7e44a1), terrainGrainHeight(size, y, size, 0x7e44a1));
    assert.ok(Math.abs(terrainSastrugiHeight(0, y, size) - terrainSastrugiHeight(size, y, size)) < 1e-9);
  }
  for (const x of [0, 33, 200, size - 1]) {
    assert.equal(terrainGrainHeight(x, 0, size, 0x7e44a1), terrainGrainHeight(x, size, size, 0x7e44a1));
    assert.ok(Math.abs(terrainSastrugiHeight(x, 0, size) - terrainSastrugiHeight(x, size, size)) < 1e-9);
  }

  // 顶点色压雪带波长 ≥ 4×顶点间距，避免 2 m 网格上的条纹混叠。
  assert.ok((Math.PI * 2) / TERRAIN_GROOMED_BAND_FREQ >= 4 * TERRAIN_STEP);

  // 喷雪着色器不依赖逆向 smoothstep。
  const edges = [...SPRAY_FRAGMENT_SHADER.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)];
  assert.ok(edges.length >= 1);
  for (const match of edges) assert.ok(Number(match[1]) < Number(match[2]));
});

test("动态验收：低帧率滑痕连续、喷雪对称、落地雪雾与粒子消失自然", () => {
  for (const fps of [60, 30, 15, 10]) {
    const frames = Math.round(fps * 3);
    const emitted: { x: number; z: number }[] = [];
    let anchor = { x: 0, z: 0, heading: 0, edge: 0 };
    let carry = 0;
    for (let frame = 1; frame <= frames; frame++) {
      const current = { x: 0.3 * frame, z: (MAX_SPEED / fps) * frame, heading: 0.01 * frame, edge: 0 };
      const result = trailSamplesForStep({ last: anchor, current, carry });
      assert.equal(result.reset, false, `${fps} FPS 下不应触发瞬移重置`);
      emitted.push(...result.samples);
      carry = result.carry;
      anchor = current;
    }
    assert.ok(emitted.length >= Math.floor((MAX_SPEED * 3) / 0.75) - 1, `${fps} FPS 采样点数量不足`);
    for (let i = 1; i < emitted.length; i++) {
      const gap = Math.hypot(emitted[i].x - emitted[i - 1].x, emitted[i].z - emitted[i - 1].z);
      assert.ok(Math.abs(gap - 0.75) < 1e-6, `${fps} FPS 相邻滑痕间距应恒为 0.75 m，实际 ${gap}`);
    }
  }
  // 10 s 寿命内最大速度产生的双轨实例数不超过池容量。
  const lifetimeInstances = Math.ceil((MAX_SPEED * 10) / 0.75) * 2;
  assert.ok(TRAIL_CAPACITY >= lifetimeInstances, `容量 ${TRAIL_CAPACITY} 应覆盖 ${lifetimeInstances}`);

  for (const r of [0, 0.25, 0.5, 0.75, 1]) {
    const right = sprayFanCone(1, r);
    const left = sprayFanCone(-1, r);
    assert.ok(Math.abs(right.lateral + left.lateral) < 1e-12, "喷雪扇形左右应镜像");
    assert.ok(Math.abs(right.spread + left.spread) < 1e-12);
  }
  assert.ok(sprayTailOffset(0, 0) > 0 && sprayTailOffset(1, 0) < 0, "左右板尾应交替发射");
  assert.ok(landingMistCount(0) >= 4 && landingMistCount(10) <= 10, "落地雪雾粒数应有界");
  assert.ok(landingEffectSpec(1.2, 26).back >= landingEffectSpec(0.05, 4).back, "高滞空落地雪雾更强");
  assert.equal(sprayVisual(0, 1).opacity, 0, "粒子消失前透明度应归零，避免跳变");
  assert.ok(sprayVisual(0.5, 1).opacity > sprayVisual(0.1, 1).opacity, "透明度随寿命平滑变化");
});

test("画面验收：山体有纵深、森林丰富、人物/雪板/跳台成形", () => {
  assert.equal(RIDGE_SPECS.length, 3);
  for (let layer = 1; layer < RIDGE_SPECS.length; layer++) {
    assert.ok(RIDGE_SPECS[layer].z > RIDGE_SPECS[layer - 1].z, "山层应逐层后退");
    assert.ok(RIDGE_SPECS[layer].minHeight > RIDGE_SPECS[layer - 1].minHeight, "越远层越高，形成层叠山体");
    assert.ok(ridgeParallaxFactor(layer).z > ridgeParallaxFactor(layer - 1).z, "越远层视差越弱");
    assert.ok(ridgeAerialPerspective(layer).haze > ridgeAerialPerspective(layer - 1).haze, "越远层雾化越强");
  }
  // 远山去面片感：远山 301×65 网格细分翻倍 + 片元级岩石/雪脊细节（不再靠把近景脊线分段翻倍拉高 MAE）。
  assert.ok(RIDGE_SPECS[0].segments >= 96 && RIDGE_SPECS[1].segments >= 72 && RIDGE_SPECS[2].segments >= 48);
  const geometries = RIDGE_SPECS.map((spec) => ridgeLayerGeometry(spec));
  assert.ok(geometries[0].columns > geometries[1].columns && geometries[1].columns > geometries[2].columns);
  assert.ok(geometries[0].rows > geometries[2].rows, "近景山体应比远景更精细");

  const world = generateWorld(20261219);
  assert.ok(world.trees.length >= 500, `森林应达到 500 棵以上，实际 ${world.trees.length}`);
  const zones = { edge: 0, near: 0, mid: 0, far: 0 };
  for (const tree of world.trees) zones[treeZoneFor(tree)] += 1;
  assert.ok(zones.near >= 120 && zones.mid >= 160 && zones.far >= 90, `森林分区应齐全：${JSON.stringify(zones)}`);
  assert.equal(new Set(world.trees.map((tree) => tree.variant)).size, 5, "应覆盖 5 种松树轮廓");
  assert.equal(
    TREE_ZONE_COUNTS.edge + TREE_ZONE_COUNTS.near + TREE_ZONE_COUNTS.mid + TREE_ZONE_COUNTS.far,
    600,
  );
  // 形态变化：宽度与倾斜不全相同（专家意见3 三-3）。
  assert.ok(new Set(world.trees.map((tree) => tree.width)).size > 20, "树冠宽度应有变化");
  assert.ok(new Set(world.trees.map((tree) => tree.tilt)).size > 100, "树体倾斜应有变化");

  const board = skiBoardLayout();
  const tip = skiTipLayout();
  const boardStart = board[0].z - board[0].length / 2;
  const boardEnd = board[board.length - 1].z + board[board.length - 1].length / 2;
  const tipEnd = tip[tip.length - 1].z + tip[tip.length - 1].length / 2;
  const skiLength = tipEnd - boardStart;
  assert.ok(skiLength > 1.8 && skiLength < 2.6, `雪板总长应合理，实际 ${skiLength}`);
  const binding = skiBindingSpec();
  assert.ok(binding.toeZ > binding.heelZ && binding.toeZ < boardEnd, "固定器应位于板身范围内");
  const carving = poseTargets({ edge: 1, weight: 0, grounded: true }, 0);
  const upright = poseTargets({ edge: 0, weight: 0, grounded: true }, 0);
  assert.ok(carving.lean > upright.lean && carving.skiRoll > upright.skiRoll, "压刃姿态应明显区别于直立");

  const ramp = rampSurfaceData({ x: 0, z: 200 }, () => 0, {
    width: RAMP_WIDTH,
    length: RAMP_LENGTH,
    kick: 3.6,
    rows: RAMP_ROWS,
    rimHeight: RAMP_RIM_HEIGHT,
    rimWidth: RAMP_RIM_WIDTH,
    skirt: RAMP_SKIRT,
  });
  assert.ok(ramp.colors[2] >= ramp.colors[0], "跳台表面应为雪色而非橙色甲板");
  assert.ok(rampProfileHeight(1, 3.6) < RAMP_TRIGGER_HEIGHT, "跳台唇口高度不应超过触发高度上限");
  assert.ok(ramp.heights[RAMP_ROWS] > ramp.heights[0], "跳台应从地面抬升到唇口");
});
