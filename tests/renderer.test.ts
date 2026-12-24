import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import {
  FABRIC_WEAVE_REPEAT,
  FABRIC_WEAVE_SIZE,
  NEAR_TREE_DISTANCE,
  RAMP_LENGTH,
  RAMP_LIP_SCALE,
  RAMP_NET_END_PADDING,
  RAMP_NET_GRID_CELLS,
  RAMP_NET_PANEL_HEIGHT,
  RAMP_NET_POST_HEIGHT,
  RAMP_NET_SECTIONS,
  RAMP_NET_SIDE_OFFSET,
  RAMP_NET_START_RATIO,
  RAMP_NET_THREAD_WIDTH,
  RAMP_RIM_HEIGHT,
  RAMP_RIM_WIDTH,
  RAMP_ROWS,
  RAMP_SKIRT,
  RAMP_WIDTH,
  RIDGE_SPECS,
  SKIER_MATERIAL_SPECS,
  SKI_TAIL_Z,
  SKI_TIP_Z,
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  SNOW_FRAGMENT_SHADER,
  SPRAY_FRAGMENT_SHADER,
  TERRAIN_GROOMED_BAND_FREQ,
  TERRAIN_HEIGHT_OCTAVES,
  TERRAIN_MACRO_NORMAL_STRENGTH,
  TERRAIN_MACRO_SHADER_GLSL,
  TERRAIN_BANK_NORMAL_STRENGTH,
  TERRAIN_CORDUROY_LANES,
  TERRAIN_CORDUROY_RIB_AMPLITUDE,
  TERRAIN_CORDUROY_RIB_FREQ,
  TERRAIN_SKIRT_COLUMNS,
  TERRAIN_SKIRT_WIDTH,
  TERRAIN_STEP,
  TRAIL_CAPACITY,
  TRAIL_MARKER_END_Z,
  TRAIL_MARKER_START_Z,
  trailMarkerSpecs,
  TREE_VARIANTS,
  OUTDOOR_FOREST_COUNT,
  backdropWeatherHaze,
  buildOutdoorEnvironmentScene,
  cameraDipForAirTime,
  cameraRollTarget,
  cloudPuffSpecs,
  createBootGeometry,
  createFabricWeaveTextures,
  createSkiEdgeGeometry,
  createSkiGeometry,
  createTerrainHeightField,
  createTerrainNormalTexture,
  createTerrainRoughnessTexture,
  DISTANT_RANGE,
  DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR,
  DISTANT_GEOMETRY_NOISE,
  DISTANT_GRID_SPACING,
  DISTANT_MOUNTAIN_DETAIL_GLSL,
  applyDistantMountainDetailShader,
  applyRidgeDetailShader,
  createTorsoGeometry,
  deterministicReplayPoses,
  distantGeometryMinNoiseWavelength,
  distantMountainGeometry,
  distantMountainHeight,
  distantMountainNormal,
  distantMountainShade,
  disposeEnvironmentScene,
  landingCompressionForTimer,
  landingEffectSpec,
  landingMistCount,
  landingScaleForTimer,
  landingSprayCount,
  leanTarget,
  lerpWeatherHex,
  outdoorEnvironmentTokens,
  outdoorForestSpecs,
  polePlantDue,
  polePlantSide,
  poseTargets,
  rampProfileHeight,
  rampNetThreadAt,
  rampSafetyNetLayout,
  rampSurfaceData,
  resolveWeatherTokens,
  ridgeAerialPerspective,
  ridgeCliffFactor,
  ridgeColumnSpacing,
  ridgeFacetContrast,
  ridgeFacetLight,
  ridgeHeightAt,
  ridgeNoiseBandLimit,
  ridgePaintParams,
  ridgeLayerGeometry,
  ridgeMistSpecs,
  ridgeParallaxFactor,
  ridgeRockNoise,
  ridgeRowLayout,
  rockSnowCoverage,
  rockVariantIndex,
  roundedPanelGeometry,
  sceneryExtraSpecs,
  skiBindingSpec,
  skiBoardLayout,
  skiSectionAt,
  skiTipLayout,
  snowCapTintHex,
  snowParticleTint,
  trailWeatherPalette,
  skyCloudCoverage,
  skyCloudThreshold,
  skyGradientMix,
  snowStreakAngle,
  snowFbmFinestWavelength,
  snowSurfaceFbm,
  snowflakeDrift,
  sprayEmissionRate,
  sprayFanCone,
  sprayTailOffset,
  sprayTailSide,
  sprayVisual,
  sunOffsetForWeather,
  taperedLimbGeometry,
  applyTerrainSnowShader,
  fabricWeaveHeight,
  fabricWeaveNormalBytes,
  fabricWeaveRoughnessBytes,
  riderSecondaryMotion,
  terrainBankFactor,
  terrainColorFactors,
  terrainGrainHeight,
  terrainGroomedBand,
  terrainGroomedHeight,
  terrainGroomerLaneHeight,
  terrainMacroNoise,
  terrainNormalBytes,
  terrainRunFactor,
  terrainRoughnessBytes,
  terrainSastrugiHeight,
  terrainTextureFilter,
  tileValueNoise,
  torsoRadiusAt,
  trailCapacityFor,
  trailSamplesForStep,
  trailVisibilityForEdge,
  trailWidthForEdge,
  treeCorridorDistance,
  treeLodSpecs,
  treeVariantIndex,
} from "../src/view/renderer.ts";
import {
  ENV_LIGHT_TOKENS,
  LOW_LIGHT_TOKENS,
  LOW_TIER_LIGHT_BOOST,
  OVERCAST_TOKENS,
  SKY_PRESETS,
  SKY_WEATHER_PRESETS,
  STYLE,
  TIME_PRESETS,
  composeWeatherTokens,
  isSkyWeather,
  isTimePreset,
  isWeatherPreset,
  resolveSkySelection,
} from "../src/style.ts";
import { generateWorld, mulberry32 } from "../src/world/mountain.ts";
import { FINISH_Z, MAX_SPEED, START_Z } from "../src/config.ts";
import {
  HUD_MAX_SPEED_KMH,
  SPEED_GAUGE_HOT_PERCENT,
  courseProgressPercent,
  formatStartSummary,
  meterVisual,
  rampProgressTicks,
  speedGaugeHot,
  speedGaugePercent,
} from "../src/ui/hud.ts";
import type { SaveData } from "../src/persistence.ts";

test("leanTarget：e=0 回正，e>0（右转）绕 z 轴正向旋转，e<0 反号", () => {
  assert.equal(leanTarget(0), 0);
  assert.ok(leanTarget(1) > 0, `e=+1 leanTarget 应 > 0，实际 ${leanTarget(1)}`);
  assert.ok(leanTarget(-1) < 0, `e=-1 leanTarget 应 < 0，实际 ${leanTarget(-1)}`);
  assert.ok(Math.abs(leanTarget(1) + leanTarget(-1)) < 1e-12, "左右倾角应反对称");
  assert.ok(Math.abs(leanTarget(1) - 0.28) < 1e-12);
  assert.ok(leanTarget(0.5) > leanTarget(0.25), "倾角随 |edge| 单调增大");
});

test("poseTargets：直立/压刃/重心/腾空姿态参数符合方案", () => {
  const upright = poseTargets({ edge: 0, weight: 0, grounded: true }, 0);
  assert.equal(upright.lean, 0);
  assert.ok(Math.abs(upright.pitch - 0.06) < 1e-12);
  assert.ok(Math.abs(upright.scaleY - 1) < 1e-12);
  assert.ok(Math.abs(upright.skiRoll) < 1e-12);
  assert.ok(Math.abs(upright.upperLean) < 1e-12);
  assert.ok(Math.abs(upright.torsoPitch - 0.15) < 1e-12);

  const right = poseTargets({ edge: 1, weight: 0, grounded: true }, 0);
  assert.ok(Math.abs(right.lean - 0.42) < 1e-12);
  assert.ok(Math.abs(right.skiRoll - 0.42) < 1e-12);
  assert.ok(Math.abs(right.upperLean + 0.15) < 1e-12);
  assert.ok(Math.abs(right.scaleY - 0.96) < 1e-12);

  const left = poseTargets({ edge: -1, weight: 0, grounded: true }, 0);
  assert.ok(Math.abs(left.lean + 0.42) < 1e-12);
  assert.ok(Math.abs(left.skiRoll + 0.42) < 1e-12);
  assert.ok(Math.abs(left.upperLean - 0.15) < 1e-12);

  const crouched = poseTargets({ edge: 0, weight: 1, grounded: true }, 0);
  assert.ok(Math.abs(crouched.scaleY - 0.9) < 1e-12);
  assert.ok(Math.abs(crouched.pitch - 0.16) < 1e-12);
  assert.ok(Math.abs(crouched.torsoPitch - 0.4) < 1e-12);

  const air = poseTargets({ edge: 0.5, weight: 1, grounded: false }, 0);
  assert.ok(Math.abs(air.scaleY - 1.03) < 1e-12);
  assert.ok(Math.abs(air.pitch + 0.15) < 1e-12);
  assert.ok(Math.abs(air.torsoPitch + 0.25) < 1e-12);
});

test("雪痕压刃可见度：直滑较淡、左右满压刃最清晰且越界/非有限输入安全", () => {
  assert.ok(Math.abs(trailVisibilityForEdge(0) - 0.55) < 1e-12);
  assert.equal(trailVisibilityForEdge(1), 1);
  assert.equal(trailVisibilityForEdge(-1), 1);
  assert.equal(trailVisibilityForEdge(1), trailVisibilityForEdge(-1), "左右压刃可见度应对称");
  assert.ok(trailVisibilityForEdge(0.5) > trailVisibilityForEdge(0.2));
  assert.ok(trailVisibilityForEdge(0.2) > trailVisibilityForEdge(0));
  assert.equal(trailVisibilityForEdge(9), 1, "超界夹取");
  assert.equal(trailVisibilityForEdge(Number.NaN), 0.55, "非有限输入按 0 处理");
});

test("雪杖植杖手侧：右转收刃植左杖、左转收刃植右杖且非法输入安全", () => {
  assert.equal(polePlantSide(0.3, 0.04), -1);
  assert.equal(polePlantSide(-0.3, -0.04), 1);
  assert.equal(polePlantSide(0.3, 0.2), -1, "未过零时按原方向回落");
  assert.equal(polePlantSide(-0.3, -0.2), 1);
  assert.equal(polePlantSide(Number.NaN, Number.NaN), -1);
  const sides = [polePlantSide(0.4, 0), polePlantSide(-0.4, 0)];
  assert.notEqual(sides[0], sides[1], "两个方向的换刃应交替左右植杖");
});

test("雪板几何：侧切板腰、板尾上翘且分段连续（专家意见2 五-3 雪板几何）", () => {
  const board = skiBoardLayout();
  assert.ok(board.length >= 4, "板身应由多段组成");
  for (let i = 1; i < board.length; i++) {
    const previousEnd = board[i - 1].z + board[i - 1].length / 2;
    const start = board[i].z - board[i].length / 2;
    assert.ok(Math.abs(start - previousEnd) < 1e-9, `板身分段应首尾相接：${start} vs ${previousEnd}`);
    assert.ok(board[i].z > board[i - 1].z, "分段应从板尾排向板头");
  }
  const waist = board.reduce((narrowest, segment) => (segment.width < narrowest.width ? segment : narrowest));
  assert.ok(waist.width < board[0].width, "板腰应比板尾窄（侧切）");
  assert.ok(waist.width < board[board.length - 1].width, "板腰应比板头过渡段窄（侧切）");
  assert.ok(board[0].y > board[1].y, "板尾应略高于板身");
  assert.ok(board[0].rx !== 0, "板尾应带上翘角");
  for (const segment of board) {
    assert.ok(segment.width > 0 && segment.length > 0);
    assert.ok(Number.isFinite(segment.z + segment.y + segment.width + segment.length + segment.rx));
  }
  // 板头过渡段应与第一段弧形板头相接。
  const tip = skiTipLayout();
  const boardEnd = board[board.length - 1].z + board[board.length - 1].length / 2;
  assert.ok(Math.abs(boardEnd - (tip[0].z - tip[0].length / 2)) < 1e-9, "板身末端应接板头第一段");
});

test("滑雪者细节：四段弧形板头单调上翘收窄，固定器趾/跟锚点合法", () => {
  const tip = skiTipLayout();
  assert.equal(tip.length, 4);
  for (let i = 0; i < tip.length; i++) {
    const seg = tip[i];
    assert.ok(Number.isFinite(seg.z + seg.y + seg.rx + seg.length + seg.radiusScale));
    assert.ok(seg.length > 0 && seg.radiusScale > 0 && seg.radiusScale <= 1);
    if (i > 0) {
      assert.ok(seg.z > tip[i - 1].z, "板头分段应向前延伸");
      assert.ok(seg.y > tip[i - 1].y, "板头高度应单调上翘");
      assert.ok(seg.rx < tip[i - 1].rx, "板头仰角应逐渐增大");
      assert.ok(seg.radiusScale <= tip[i - 1].radiusScale, "板头宽度应逐渐收窄");
    }
  }
  const binding = skiBindingSpec();
  assert.ok(binding.toeZ > binding.heelZ, "固定器趾部应在跟部前方");
  assert.ok(binding.plateY > 0 && binding.leverY > binding.plateY);
  assert.ok(Number.isFinite(binding.toeZ + binding.heelZ + binding.plateY + binding.leverY));
});

test("滑雪者造型（参考 pinecrest-plow）：雪板平滑放样，侧切/连续上翘且法线与涂装有效", () => {
  const waist = skiSectionAt(0.02);
  const shoulder = skiSectionAt(0.66);
  const tail = skiSectionAt(-0.7);
  assert.ok(waist.halfWidth < shoulder.halfWidth, "板腰应比板头过渡段窄（侧切）");
  assert.ok(waist.halfWidth < tail.halfWidth, "板腰应比板尾段窄（侧切）");

  // 板头从 SKI_TIP_LIFT_START 起连续单调上翘，板尾端微翘。
  let previousLift = -1;
  for (let z = 0.86; z <= SKI_TIP_Z + 1e-9; z += 0.04) {
    const lift = skiSectionAt(Math.min(z, SKI_TIP_Z)).lift;
    assert.ok(lift >= previousLift - 1e-9, `板头高度应单调上翘（z=${z.toFixed(2)}）`);
    previousLift = lift;
  }
  assert.ok(skiSectionAt(SKI_TIP_Z).lift > 0.3, "板头末端应有明显上翘");
  assert.ok(skiSectionAt(SKI_TAIL_Z).lift > 0 && skiSectionAt(SKI_TAIL_Z).lift < 0.1, "板尾端应略上翘");
  // 相邻截面参数连续，不出现分段突跳。
  let previous = skiSectionAt(SKI_TAIL_Z);
  for (let z = SKI_TAIL_Z + 0.05; z <= SKI_TIP_Z + 1e-9; z += 0.05) {
    const current = skiSectionAt(z);
    assert.ok(Math.abs(current.halfWidth - previous.halfWidth) < 0.09, "板宽沿长度应连续变化");
    assert.ok(Math.abs(current.lift - previous.lift) < 0.12, "板头上翘应连续");
    assert.ok(current.thickness > 0.01);
    previous = current;
  }

  const geo = createSkiGeometry();
  const pos = geo.getAttribute("position");
  const color = geo.getAttribute("color");
  const normal = geo.getAttribute("normal");
  assert.ok(pos.count > 400, "单一平滑雪板应有足够截面细分");
  assert.ok(geo.index && geo.index.count > 1000);
  assert.ok(color && color.count === pos.count, "雪板应有顶点色涂装");
  assert.ok(normal && normal.count === pos.count);
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = -Infinity;
  let maxColorSpread = 0;
  let nonUnitNormals = 0;
  for (let i = 0; i < pos.count; i++) {
    minZ = Math.min(minZ, pos.getZ(i));
    maxZ = Math.max(maxZ, pos.getZ(i));
    maxY = Math.max(maxY, pos.getY(i));
    const len = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
    if (!Number.isFinite(len) || Math.abs(len - 1) > 0.05) nonUnitNormals++;
    maxColorSpread = Math.max(maxColorSpread, Math.abs(color.getX(i) - color.getY(i)));
  }
  assert.equal(nonUnitNormals, 0, "顶点法线应全部归一");
  assert.ok(Math.abs(minZ - SKI_TAIL_Z) < 1e-4 && Math.abs(maxZ - SKI_TIP_Z) < 1e-4, "雪板长度应覆盖原布局区间");
  assert.ok(maxY > 0.4, "雪板上翘板头应抬升超过 0.4 m");
  assert.ok(maxColorSpread > 0.2, "顶点色应包含撞色条与深色板面");
});

test("滑雪者造型（参考 pinecrest-plow）：旋转体/倒角几何平滑且材质具备 PBR 对比", () => {
  // 躯干旋转体：下摆与领口收窄、胸口最宽。
  assert.ok(torsoRadiusAt(0.14) > torsoRadiusAt(-0.47), "胸口应比下摆宽");
  assert.ok(torsoRadiusAt(0.14) > torsoRadiusAt(0.475), "肩颈应收窄");
  const torso = createTorsoGeometry();
  torso.computeBoundingBox();
  const tb = torso.boundingBox;
  assert.ok(tb && Math.abs(tb.max.x - tb.min.x - 0.746) < 0.03, "躯干横向宽度应来自旋转体剖面");
  assert.ok(tb && tb.max.z > 0.24 && tb.max.z < 0.28, "躯干 z 向压扁为椭圆截面");

  // 肢体：自关节向下延伸，两端收口，法线全部归一。
  const limb = taperedLimbGeometry(0.12, 0.08, 0.5, 14);
  limb.computeBoundingBox();
  const lb = limb.boundingBox;
  assert.ok(lb && Math.abs(lb.max.y) < 1e-6 && Math.abs(lb.min.y + 0.5) < 1e-6, "肢体应自 y=0 延伸至 y=-length");
  const limbNormal = limb.getAttribute("normal");
  for (let i = 0; i < limbNormal.count; i += 7) {
    const len = Math.hypot(limbNormal.getX(i), limbNormal.getY(i), limbNormal.getZ(i));
    assert.ok(Math.abs(len - 1) < 0.08, "旋转体法线应归一");
  }

  // 圆角面板与雪靴：倒角挤出后包围盒与尺寸匹配，平滑法线有效。
  const panel = roundedPanelGeometry(0.4, 0.3, 0.16, 0.06, 0.02);
  panel.computeBoundingBox();
  const pb = panel.boundingBox;
  assert.ok(pb && Math.abs(pb.max.x - pb.min.x - 0.4) < 0.01 && Math.abs(pb.max.z - pb.min.z - 0.16) < 0.02);
  const boot = createBootGeometry();
  boot.computeBoundingBox();
  const bb = boot.boundingBox;
  assert.ok(bb && bb.max.z > 0.2 && bb.min.z < -0.18, "雪靴应有鞋头到鞋跟的完整长度");
  assert.ok(bb && bb.max.y > 0.4, "雪靴应有高帮鞋舌");
  const bootNormal = boot.getAttribute("normal");
  let badNormals = 0;
  for (let i = 0; i < bootNormal.count; i++) {
    const len = Math.hypot(bootNormal.getX(i), bootNormal.getY(i), bootNormal.getZ(i));
    if (!Number.isFinite(len) || Math.abs(len - 1) > 0.05) badNormals++;
  }
  assert.equal(badNormals, 0, "雪靴倒角面法线应全部归一");

  // PBR 材质对比：织物哑光 + 绒面、头盔清漆、镜片低粗糙高反光、雪杖金属。
  const specs = Object.values(SKIER_MATERIAL_SPECS);
  assert.ok(specs.every((spec) => spec.roughness >= 0 && spec.roughness <= 1 && spec.metalness >= 0 && spec.metalness <= 1));
  assert.ok(SKIER_MATERIAL_SPECS.jacket.roughness >= 0.55 && SKIER_MATERIAL_SPECS.pants.roughness >= 0.6, "织物应为哑光");
  assert.ok(SKIER_MATERIAL_SPECS.jacket.sheen === true, "织物应启用绒面高光");
  assert.ok(SKIER_MATERIAL_SPECS.helmet.clearcoat >= 0.6, "头盔应有清漆层");
  assert.ok(SKIER_MATERIAL_SPECS.goggleLens.roughness <= 0.1 && SKIER_MATERIAL_SPECS.goggleLens.clearcoat >= 0.8, "镜片应低粗糙高反光");
  assert.ok(SKIER_MATERIAL_SPECS.pole.metalness >= 0.6, "雪杖应为金属材质");
  assert.equal(SKIER_MATERIAL_SPECS.ski.vertexColors, true, "雪板应启用顶点色涂装");
  const roughnessSpread = Math.max(...specs.map((s) => s.roughness)) - Math.min(...specs.map((s) => s.roughness));
  assert.ok(roughnessSpread > 0.5, "整套骑手材质应有明显粗糙度对比");
});

test("滑雪者姿态细化：起跳收腿、落地膝缓冲、转弯雪杖自然摆动", () => {
  const grounded = poseTargets({ edge: 0.4, weight: 0, grounded: true }, 0.6);
  const air = poseTargets({ edge: 0.4, weight: 0, grounded: false }, 0.6);
  assert.ok(air.legL > grounded.legL && air.legR > grounded.legR, "腾空应比接地收腿更明显");

  const normal = poseTargets({ edge: 0, weight: 0, grounded: true }, 0);
  const landed = poseTargets({ edge: 0, weight: 0, grounded: true }, 0, 1);
  assert.ok(landed.legL > normal.legL && landed.legR > normal.legR, "落地应加深膝盖弯曲");
  assert.ok(landed.torsoPitch > normal.torsoPitch, "落地应增加躯干前倾缓冲");
  assert.ok(landed.forearmL < normal.forearmL && landed.forearmR < normal.forearmR);
  assert.deepEqual(poseTargets({ edge: 0, weight: 0, grounded: true }, 0, Number.NaN), normal, "非有限落地强度按 0 处理");

  const t1 = poseTargets({ edge: 0, weight: 0, grounded: true }, 0.6);
  const t2 = poseTargets({ edge: 0, weight: 0, grounded: true }, 1.8);
  assert.notEqual(t1.armL, t2.armL, "雪杖应随时间自然摆动");
  assert.ok(Math.abs((t1.armL - 0.35) + (t1.armR - 0.35)) < 1e-12, "左右雪杖摆动应反向对称");

  assert.equal(landingCompressionForTimer(0), 0);
  assert.equal(landingCompressionForTimer(-0.1), 0);
  assert.equal(landingCompressionForTimer(0.25), 1);
  assert.equal(landingCompressionForTimer(0.5), 1, "超出恢复时长按最大压缩夹取");
  assert.ok(Math.abs(landingCompressionForTimer(0.125) - 0.5) < 1e-12);
});

test("polePlantDue：仅接地且 edge 过零 ±0.05、间隔 ≥0.4 s 触发", () => {
  assert.equal(polePlantDue(0.3, 0.04, true, 5, -10), true);
  assert.equal(polePlantDue(-0.3, -0.04, true, 5, -10), true);
  assert.equal(polePlantDue(0.12, -0.08, true, 5, -10), true, "单帧跨过零附近窗口也应触发");
  assert.equal(polePlantDue(-0.12, 0.08, true, 5, -10), true, "反向跨过零附近窗口也应触发");
  assert.equal(polePlantDue(0.3, 0.04, true, 5.1, 5), false);
  assert.equal(polePlantDue(0.3, 0.2, true, 5, -10), false);
  assert.equal(polePlantDue(0.04, 0.0, true, 5, -10), false);
  assert.equal(polePlantDue(0.3, 0.0, false, 5, -10), false);
  assert.equal(polePlantDue(0.0, 0.0, true, 5, -10), false);
});

test("terrainColorFactors：多频雪包都在 [0,1] 且顶点色不再烘焙固定太阳方向（专家意见2 P1 方案A）", () => {
  let minMix = Infinity;
  let maxMix = -Infinity;
  for (let i = 0; i < 200; i++) {
    const x = -150 + i * 1.5;
    const z = 60 + i * 3;
    const f = terrainColorFactors(x, z, 0.9);
    for (const value of [f.steep, f.ripple, f.groomed, f.sastrugi, f.mix]) {
      assert.ok(Number.isFinite(value));
      assert.ok(value >= 0 && value <= 1);
    }
    minMix = Math.min(minMix, f.mix);
    maxMix = Math.max(maxMix, f.mix);
  }
  assert.ok(maxMix - minMix > 0.15, `雪面明暗混合范围应足够大，实际 ${minMix}..${maxMix}`);

  // 方案 A：顶点色不含固定迎光/背光项，方向性光照交给方向光/法线/阴影。
  const factors = terrainColorFactors(10, 100, 0.9);
  assert.ok(!("facing" in factors), "顶点色因子不应再包含固定太阳方向的迎光项");
  assert.equal(terrainColorFactors.length, 3, "不再接受法线方向参数，只保留坡度 ny");
  const source = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  assert.ok(!source.includes("SUN_DIRECTION"), "不应再内置固定太阳方向常量");

  // 坡度项仍随 ny 变化（陡峭处混入岩色），非有限输入安全回落。
  assert.ok(terrainColorFactors(10, 100, 0.5).steep > terrainColorFactors(10, 100, 1).steep);
  assert.equal(terrainColorFactors(10, 100, Number.NaN).steep, 0);
});

test("雪花运动方向与短线倾角：漂移分解确定、左右倾角对称且速度衰减", () => {
  const a = snowflakeDrift(Math.PI / 2, 0.8);
  assert.ok(Math.abs(a.driftX - 0.8) < 1e-12 && Math.abs(a.driftZ) < 1e-12);
  const b = snowflakeDrift(0, 0.5);
  assert.ok(Math.abs(b.driftX) < 1e-12 && Math.abs(b.driftZ - 0.5) < 1e-12);
  const bad = snowflakeDrift(Number.NaN, Number.NaN);
  assert.deepEqual(bad, { driftX: 0, driftZ: 0 });

  assert.equal(snowStreakAngle(0, 1.5), 0);
  const right = snowStreakAngle(0.6, 1.5);
  const left = snowStreakAngle(-0.6, 1.5);
  assert.ok(right < 0 && left > 0);
  assert.ok(Math.abs(right + left) < 1e-12, "左右漂移短线倾角应镜像");
  assert.ok(Math.abs(right) <= 0.6 && Math.abs(left) <= 0.6);
  assert.ok(Math.abs(snowStreakAngle(0.6, 3.0)) < Math.abs(right), "下落越快倾角越小");
  assert.ok(Number.isFinite(snowStreakAngle(Number.NaN, Number.POSITIVE_INFINITY)));
});

test("雪面 FBM 与风吹雪脊：确定、范围合法、非退化且有方向性变化", () => {
  for (let i = 0; i < 60; i++) {
    const x = -120 + i * 4.1;
    const z = 40 + i * 11.3;
    const a = snowSurfaceFbm(x, z);
    const b = snowSurfaceFbm(x, z);
    assert.equal(a, b, "FBM 应完全确定");
    assert.ok(Number.isFinite(a) && a >= 0 && a <= 1);
  }
  const bad = snowSurfaceFbm(Number.NaN, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(bad) && bad >= 0 && bad <= 1, "非有限坐标应安全回落");
  const samples = [0, 13.5, 27.1, 40.4, 58.8, 77.2, 91.6, 118.3].map((x) => snowSurfaceFbm(x, 123.4));
  assert.ok(Math.max(...samples) - Math.min(...samples) > 0.08, "FBM 应在空间中产生可见变化");
  const f = terrainColorFactors(10, 100, 1);
  assert.ok(Number.isFinite(f.sastrugi) && f.sastrugi >= 0 && f.sastrugi <= 1);
  assert.ok(Math.abs(f.sastrugi - terrainColorFactors(10, 100, 1).sastrugi) < 1e-12);
});

test("树雪/岩雪天气着色：白昼保持本色、黄昏偏暖、非法十六进制安全回落", () => {
  assert.equal(snowCapTintHex("#f4fbff", "#ffffff"), "#f4fbff");
  assert.equal(snowCapTintHex("#eef6fc", "#ffffff"), "#eef6fc");
  const dusk = snowCapTintHex("#f4fbff", "#ffe0c7");
  assert.notEqual(dusk, "#f4fbff");
  assert.match(dusk, /^#[0-9a-f]{6}$/);
  assert.ok(Number.parseInt(dusk.slice(1, 3), 16) > Number.parseInt(dusk.slice(5, 7), 16), "黄昏雪帽应偏暖");
  assert.equal(snowCapTintHex("#f4fbff", "bad"), "#f4fbff", "非法 tint 保持底色");
  assert.equal(snowCapTintHex("bad", "#ffe0c7"), "#ffffff", "非法 base 回落白色");
  assert.equal(snowCapTintHex("#F4FBFF", "#FFFFFF"), "#f4fbff", "输出小写规范十六进制");
});

test("雪粒/喷雪受光色：随黄昏太阳色偏暖、云量增厚回落灰白且非有限输入安全", () => {
  const hex = /^#[0-9a-f]{6}$/;
  const day = snowParticleTint("#ffffff", "#fff4e2", 0.18);
  const dusk = snowParticleTint("#ffe0c7", "#ffb27a", 0.18);
  const duskStorm = snowParticleTint("#ffe0c7", "#ffb27a", 0.88);
  for (const value of [day, dusk, duskStorm]) assert.match(value, hex);
  const channels = (value: string): [number, number, number] => [
    Number.parseInt(value.slice(1, 3), 16),
    Number.parseInt(value.slice(3, 5), 16),
    Number.parseInt(value.slice(5, 7), 16),
  ];
  const [dr, dg, db] = channels(dusk);
  assert.ok(dr > db && dr >= dg, `黄昏雪粒应偏暖：${dusk}`);
  const [sr, sg, sb] = channels(duskStorm);
  assert.ok(sr >= sb && sg >= sb, `黄昏暴雪雪粒仍略暖灰：${duskStorm}`);
  assert.ok(
    Math.abs(sr - sb) < Math.abs(dr - db),
    "云量增加应削弱太阳暖色对雪粒的染色",
  );
  const [dayR, dayG, dayB] = channels(day);
  assert.ok(dayR >= dayG && dayG >= dayB, `晴天雪粒应接近暖白：${day}`);
  // 非法/非有限输入安全回落为合法 hex（不抛错、不出现 NaN）。
  assert.match(snowParticleTint("bad", "#ffb27a", 0.2), hex);
  assert.match(snowParticleTint("#ffe0c7", "bad", Number.NaN), hex);
  assert.match(snowParticleTint("#ffe0c7", "#ffb27a", Number.POSITIVE_INFINITY), hex);
  assert.equal(
    snowParticleTint("#ffe0c7", "#ffb27a", Number.NaN),
    snowParticleTint("#ffe0c7", "#ffb27a", 0),
    "非有限云量按 0 处理",
  );
  // 天气过渡颜色插值：端点精确、t 夹取、线性空间插值与旧 Color.lerp 一致、非有限回落起点。
  assert.equal(lerpWeatherHex("#35578c", "#f4c7a3", 0), "#35578c");
  assert.equal(lerpWeatherHex("#35578c", "#f4c7a3", 1), "#f4c7a3");
  assert.equal(lerpWeatherHex("#35578c", "#f4c7a3", Number.NaN), "#35578c");
  assert.equal(lerpWeatherHex("#35578c", "#f4c7a3", -2), "#35578c");
  assert.equal(lerpWeatherHex("#35578c", "#f4c7a3", 5), "#f4c7a3");
  const expectedLinear = new THREE.Color("#35578c").lerp(new THREE.Color("#f4c7a3"), 0.5).getHexString();
  assert.equal(lerpWeatherHex("#35578c", "#f4c7a3", 0.5), `#${expectedLinear}`, "颜色插值应与原 Color.lerp 结果一致");
  const weatherSource = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  const lerpBody = weatherSource.slice(weatherSource.indexOf("export function lerpWeather("), weatherSource.indexOf("export interface SnowRendererStats"));
  assert.ok(lerpBody.includes("lerpWeatherHex(from.skyZenith"), "天气插值应复用 scratch Color");
  assert.equal((lerpBody.match(/new THREE\.Color/g) ?? []).length, 0, "天气过渡不应逐帧新建 Color 对象");
});

test("雪粒/喷雪天气接入：渲染材质 uColor 在 applyWeather 中同步天气受光色", () => {
  const source = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  assert.ok(source.includes("snowParticleTint(tokens.snowTint, tokens.sunColor, tokens.cloudCover)"));
  assert.ok(source.includes("this.snowMaterial.uniforms.uColor.value.set(particleColor)"));
  assert.ok(source.includes("this.sprayMaterial.uniforms.uColor.value.set(particleColor)"));
  // 滑痕为无光照 MeshBasicMaterial 实例色：必须随 snowTint 更新，否则黄昏/暴雪雪痕与雪面脱节。
  assert.ok(source.includes("trailWeatherPalette(tokens.snowTint)"));
  assert.ok(source.includes("this.trailTrackColor.set(trailPalette.track)"));
  assert.ok(source.includes("this.trailSnowColor.set(trailPalette.snow)"));
  const dayTrail = trailWeatherPalette("#ffffff");
  assert.equal(dayTrail.track, STYLE.snowTrack.toLowerCase(), "白天滑痕保持原始雪槽色");
  assert.equal(dayTrail.snow, STYLE.terrainSnowLight.toLowerCase(), "白天滑痕保持原始雪面色");
  const duskTrail = trailWeatherPalette("#ffe0c7");
  const ratio = (value: string): number =>
    Number.parseInt(value.slice(1, 3), 16) / Math.max(1, Number.parseInt(value.slice(5, 7), 16));
  assert.ok(ratio(duskTrail.track) > ratio(dayTrail.track), "黄昏雪槽应相对更暖（蓝通道占比下降）");
  const duskSnow = [1, 3, 5].map((i) => Number.parseInt(duskTrail.snow.slice(i, i + 2), 16));
  assert.ok(duskSnow[0] > duskSnow[1] && duskSnow[1] > duskSnow[2], `黄昏雪痕淡出应偏暖：${duskTrail.snow}`);
  assert.deepEqual(trailWeatherPalette("bad"), dayTrail, "非法雪面色应回落白天色");
  assert.deepEqual(trailWeatherPalette(undefined as unknown as string), dayTrail, "非字符串输入安全回落");
  // 线性→sRGB 输出链：uColor 经 THREE.Color 线性化后必须走 tone mapping + sRGB 编码，否则黄昏暖色粒子偏暗偏橙。
  for (const [name, shader] of [
    ["snow", SNOW_FRAGMENT_SHADER],
    ["spray", SPRAY_FRAGMENT_SHADER],
  ] as const) {
    assert.match(shader, /gl_FragColor\s*=\s*vec4\(uColor,\s*(?:outAlpha|alpha)\);/, `${name} 应输出粒子 RGBA`);
    assert.ok(shader.includes("#include <tonemapping_fragment>"), `${name} 应包含色调映射`);
    assert.ok(shader.includes("#include <colorspace_fragment>"), `${name} 应包含输出色彩空间转换`);
    assert.ok(
      shader.indexOf("#include <tonemapping_fragment>") < shader.indexOf("#include <colorspace_fragment>"),
      `${name} 应先 tone mapping 再 sRGB 编码`,
    );
  }
  assert.ok(source.includes("fragmentShader: SNOW_FRAGMENT_SHADER"), "雪粒材质应使用导出的片元着色器常量");
});

test("粗糙度 FBM：同种子确定、不同种子有差异且保持 0.78–0.96 范围", () => {
  const a = terrainRoughnessBytes(64, 0x654321);
  const b = terrainRoughnessBytes(64, 0x654321);
  const c = terrainRoughnessBytes(64, 0x123456);
  assert.deepEqual(Array.from(a), Array.from(b), "同种子粗糙度应完全确定");
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    assert.equal(a[i + 3], 255);
    assert.ok(a[i] >= Math.round(0.78 * 255) && a[i] <= Math.round(0.96 * 255));
    if (a[i] !== c[i]) diff += 1;
  }
  assert.ok(diff > 100, "不同种子应产生不同粗糙度纹理");
});

test("雪面法线纹理源：压雪条纹沿 x 变化、风吹雪脊沿斜向拉长", () => {
  const size = 64;
  assert.notEqual(terrainGroomedHeight(1, 10, size), terrainGroomedHeight(2, 10, size));
  assert.equal(terrainGroomedHeight(1, 10, size), terrainGroomedHeight(1, 37, size), "压雪条纹沿 y 方向不变");
  assert.ok(Math.abs(terrainSastrugiHeight(10, 10, size)) <= 0.016 + 1e-12);
  // 沿 (+2, -1) 方向移动时相位 x*0.5+y 不变，脊线应沿该斜向拉长。
  assert.ok(
    Math.abs(terrainSastrugiHeight(10 + 2, 10 - 1, size) - terrainSastrugiHeight(10, 10, size)) < 1e-9,
    "风吹雪脊应沿 (2,-1) 斜向拉长",
  );
  assert.ok(Math.abs(terrainSastrugiHeight(11, 10, size) - terrainSastrugiHeight(10, 10, size)) > 1e-6);
});

test("顶点色压雪带限：波长 ≥ 4×顶点间距，高频条纹交给法线贴图（专家意见2 P1 采样混叠）", () => {
  const span = 400;
  const sampleStep = 0.1;
  let crossings = 0;
  let prev = terrainGroomedBand(0, 100) - 0.5;
  for (let x = sampleStep; x <= span; x += sampleStep) {
    const current = terrainGroomedBand(x, 100) - 0.5;
    if (prev < 0 && current >= 0) crossings += 1;
    prev = current;
  }
  const wavelength = span / crossings;
  assert.ok(
    wavelength >= 4 * TERRAIN_STEP,
    `顶点色压雪带波长应 ≥ 4×顶点间距（${4 * TERRAIN_STEP} m），实际 ${wavelength}`,
  );
  assert.ok(wavelength <= 40, `压雪带仍应保留可见的明暗起伏，实际波长 ${wavelength}`);
  assert.ok(
    Math.abs((Math.PI * 2) / TERRAIN_GROOMED_BAND_FREQ - wavelength) < 0.5,
    "实测波长应与频率常量一致",
  );

  // 顶点色压雪项直接取自该低频带；高频压雪条纹只存在于法线/粗糙度贴图层。
  assert.equal(terrainColorFactors(10, 100, 1).groomed, terrainGroomedBand(10, 100));
  assert.equal(terrainGroomedBand(Number.NaN, Number.NaN), terrainGroomedBand(0, 0), "非有限输入安全回落");
  for (let i = 0; i < 50; i++) {
    const value = terrainGroomedBand(-150 + i * 6.3, 60 + i * 13.7);
    assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
  // 法线贴图仍保留高频压雪条纹（每张贴图 40 个周期），承担近景细节。
  assert.notEqual(terrainGroomedHeight(1, 10, 64), terrainGroomedHeight(2, 10, 64));
});

test("喷雪粒子透明度：寿命归零时平滑衰减到 0，无消失跳变（专家意见2 P1）", () => {
  assert.equal(sprayVisual(0, 1).opacity, 0, "寿命结束时透明度必须为 0");
  assert.equal(sprayVisual(1, 1).opacity, 0.9, "满寿命保持原峰值透明度");
  assert.ok(sprayVisual(0.01, 1).opacity < 0.02, "寿命接近零时透明度应接近 0");
  assert.ok(sprayVisual(0.001, 1).opacity < 0.01, "消失前不应残留可见透明度");
  for (let t = 0; t < 1; t += 0.1) {
    assert.ok(sprayVisual(t + 0.1, 1).opacity > sprayVisual(t, 1).opacity, "透明度应随剩余寿命单调上升");
  }
  assert.equal(sprayVisual(0.5, 2).opacity, sprayVisual(0.25, 1).opacity, "按剩余寿命比例归一");
  assert.equal(sprayVisual(0, 1, 1.45).opacity, 0, "粒径缩放不应改变归零透明度");
  assert.equal(sprayVisual(Number.NaN, 1).opacity, 0, "非有限寿命按 0 处理");
});

test("喷雪 Shader：smoothstep 边界升序，不依赖 edge0>edge1 的未定义行为（专家意见2 P1）", () => {
  const edges = (source: string): [number, number][] =>
    [...source.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)].map((match) => [
      Number(match[1]),
      Number(match[2]),
    ]);

  const spray = edges(SPRAY_FRAGMENT_SHADER);
  assert.ok(spray.length >= 1, "喷雪片元着色器应包含 smoothstep 羽化");
  for (const [edge0, edge1] of spray) {
    assert.ok(edge0 < edge1, `smoothstep 边界应升序，实际 ${edge0} >= ${edge1}`);
  }
  assert.ok(
    SPRAY_FRAGMENT_SHADER.includes("(1.0 - smoothstep(0.08, 0.5, length(pc))) * vOpacity"),
    "喷雪透明度应使用升序边界并取反",
  );
  assert.ok(!/smoothstep\(\s*0\.5\s*,\s*0\.08\s*,/.test(SPRAY_FRAGMENT_SHADER), "不应保留逆向边界写法");

  // 全文件静态扫描：任何着色器都不允许 edge0 >= edge1 的 smoothstep。
  const source = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  const all = edges(source);
  assert.ok(all.length >= 5, `应扫描到全部 smoothstep 调用，实际 ${all.length}`);
  for (const [edge0, edge1] of all) {
    assert.ok(edge0 < edge1, `renderer.ts 中存在逆向 smoothstep：${edge0} >= ${edge1}`);
  }
});

test("滑痕实例池容量：由速度上限/间距/寿命/双板数推导（专家意见2 P1 容量）", () => {
  const needed = Math.ceil((MAX_SPEED * 10) / 0.75) * 2;
  assert.equal(needed, 1174, "44 m/s × 10 s / 0.75 m × 双板 = 1174 个实例");
  assert.equal(trailCapacityFor(MAX_SPEED, 0.75, 10, 2), 1216, "推导值向上取整到 64 的倍数");
  assert.equal(TRAIL_CAPACITY, trailCapacityFor(MAX_SPEED, 0.75, 10, 2));
  assert.ok(TRAIL_CAPACITY >= needed, `容量应覆盖最大速度下的完整双轨，实际 ${TRAIL_CAPACITY} < ${needed}`);
  assert.ok(TRAIL_CAPACITY >= 1200 && TRAIL_CAPACITY <= 1280, `专家建议 1200–1280，实际 ${TRAIL_CAPACITY}`);
  assert.ok(TRAIL_CAPACITY > 512, "应大于旧固定容量 512");

  // 更大速度/更长寿命 → 更大容量；非法输入安全回落。
  assert.ok(trailCapacityFor(60, 0.75, 10, 2) > TRAIL_CAPACITY);
  assert.ok(trailCapacityFor(44, 0.5, 10, 2) > TRAIL_CAPACITY);
  assert.equal(trailCapacityFor(Number.NaN, 0.75, 10, 2), 64, "非法速度回落最小容量");
  assert.equal(trailCapacityFor(44, Number.NaN, Number.NaN, Number.NaN), 1216, "非法间距/寿命/板数回落默认值");
  assert.equal(trailCapacityFor(44, 0.75, 10, 1), 640, "单板容量减半");
});

test("滑痕沿运动向量插值：低帧率/高速下连续不重叠（专家意见2 P1）", () => {
  const spacing = 0.75;
  const first = trailSamplesForStep({ last: null, current: { x: 0, z: 0, heading: 0, edge: 0 }, carry: 0 });
  assert.deepEqual(first, { samples: [], carry: 0, reset: true }, "无锚点时应重置且不生成滑痕");

  // 一帧跨多个间距（4 m）：采样点必须落在“上一帧 → 当前帧”连线上并按 spacing 均匀分布。
  const step = trailSamplesForStep({
    last: { x: 0, z: 0, heading: 0, edge: 0 },
    current: { x: 0, z: 4, heading: 0.4, edge: 1 },
    carry: 0,
    spacing,
  });
  assert.equal(step.reset, false);
  assert.equal(step.samples.length, Math.floor(4 / spacing));
  step.samples.forEach((sample, index) => {
    const along = (index + 1) * spacing;
    assert.ok(Math.abs(sample.z - along) < 1e-9, `采样点应沿连线插值，实际 z=${sample.z}`);
    assert.equal(sample.x, 0);
    assert.ok(Math.abs(sample.heading - 0.4 * (along / 4)) < 1e-9, "朝向应随插值位置过渡");
    assert.ok(Math.abs(sample.edge - along / 4) < 1e-9, "压刃强度应随插值位置过渡");
  });
  assert.ok(Math.abs(step.carry - (4 - step.samples.length * spacing)) < 1e-9);

  // 斜向移动：采样点仍落在连线段上。
  const diagonal = trailSamplesForStep({
    last: { x: 2, z: -3, heading: 0.2, edge: -0.5 },
    current: { x: 5, z: 1, heading: 0.2, edge: -0.5 },
    carry: 0.2,
    spacing,
  });
  for (const sample of diagonal.samples) {
    const t = (sample.x - 2) / 3;
    assert.ok(t >= 0 && t <= 1);
    assert.ok(Math.abs(sample.z - (-3 + 4 * t)) < 1e-9, "斜向采样点应共线");
  }

  // 10 FPS + 最大速度 44 m/s（每帧 4.4 m）：相邻采样点间距恒为 spacing，无重叠、无空缺。
  const emitted: { x: number; z: number }[] = [];
  let anchor = { x: 0, z: 0, heading: 0, edge: 0 };
  let carry = 0;
  const frames = 20;
  const frameDistance = 44 * 0.1;
  for (let frame = 1; frame <= frames; frame++) {
    const current = { x: 0.4 * frame, z: frameDistance * frame, heading: 0.02 * frame, edge: 0 };
    const result = trailSamplesForStep({ last: anchor, current, carry, spacing });
    assert.equal(result.reset, false);
    emitted.push(...result.samples);
    carry = result.carry;
    anchor = current;
  }
  assert.ok(emitted.length > 100, `应生成足量采样点，实际 ${emitted.length}`);
  for (let i = 1; i < emitted.length; i++) {
    const gap = Math.hypot(emitted[i].x - emitted[i - 1].x, emitted[i].z - emitted[i - 1].z);
    assert.ok(Math.abs(gap - spacing) < 1e-6, `相邻采样点间距应为 ${spacing}，实际 ${gap}`);
  }
  const tail = Math.hypot(anchor.x - emitted[emitted.length - 1].x, anchor.z - emitted[emitted.length - 1].z);
  assert.ok(tail < spacing + 1e-6, `最后一个采样点应紧跟当前帧，实际尾部距离 ${tail}`);
  assert.ok(Math.abs(emitted.length - (frameDistance * frames) / spacing) <= 1);

  // 位移超限（瞬移/重置）：不跨帧连线。
  const teleport = trailSamplesForStep({
    last: { x: 0, z: 0, heading: 0, edge: 0 },
    current: { x: 0, z: 40, heading: 0, edge: 0 },
    carry: 0.5,
    spacing,
  });
  assert.deepEqual(teleport, { samples: [], carry: 0, reset: true });

  // 原地不动与非有限输入安全。
  const still = trailSamplesForStep({
    last: { x: 1, z: 1, heading: 0, edge: 0 },
    current: { x: 1, z: 1, heading: 0, edge: 0 },
    carry: 0.3,
    spacing,
  });
  assert.deepEqual(still, { samples: [], carry: 0.3, reset: false });
  const bad = trailSamplesForStep({
    last: { x: 0, z: 0, heading: 0, edge: 0 },
    current: { x: Number.NaN, z: 1, heading: 0, edge: 0 },
    carry: 0,
    spacing,
  });
  assert.deepEqual(bad, { samples: [], carry: 0, reset: true });
  const badSpacing = trailSamplesForStep({
    last: { x: 0, z: 0, heading: 0, edge: 0 },
    current: { x: 0, z: 3, heading: 0, edge: 0 },
    carry: Number.NaN,
    spacing: Number.NaN,
  });
  assert.equal(badSpacing.samples.length, Math.floor(3 / 0.75), "非法 spacing/carry 应回落到默认值");
});

test("山体次级山峰与分叉：叠加不规则次峰后峰谷更丰富（专家意见2 三-1）", () => {
  const spec = { minHeight: 60, maxHeight: 108, seed: 0x1a2b3c, peaks: 4 };
  const sample = (target: typeof spec & { secondary?: number }): number[] => {
    const out: number[] = [];
    for (let x = -900; x <= 900; x += 6) out.push(ridgeHeightAt(x, target));
    return out;
  };
  const withSecondary = sample(spec);
  const without = sample({ ...spec, secondary: 0 });
  assert.deepEqual(withSecondary, sample(spec), "剖面应完全确定");
  const delta = withSecondary.map((value, index) => value - without[index]);
  assert.ok(delta.some((value) => value > 1), "次级山峰应抬高剖面");
  assert.ok(delta.every((value) => value >= -1e-9), "次级山峰只叠加在主峰包络之上");
  const localMaxima = (values: number[]): number =>
    values.filter((value, index) => index > 0 && index < values.length - 1 && value > values[index - 1] && value >= values[index + 1])
      .length;
  assert.ok(
    localMaxima(withSecondary) > localMaxima(without),
    `次级山峰应增加局部峰顶数量：${localMaxima(withSecondary)} vs ${localMaxima(without)}`,
  );
  assert.notDeepEqual(delta, [...delta].reverse(), "次级山峰左右不对称（山脊分叉）");
  // 次级山峰宽度不小于 3 个列间距：各层按自身分段数采样仍能还原次峰幅度（不欠采样）。
  for (const spec of RIDGE_SPECS) {
    const fine: number[] = [];
    const sampled: number[] = [];
    const base: number[] = [];
    for (let x = -900; x <= 900; x += 1) {
      fine.push(ridgeHeightAt(x, spec) - ridgeHeightAt(x, { ...spec, secondary: 0 }));
    }
    const step = 1800 / spec.segments;
    for (let c = 0; c <= spec.segments; c++) {
      const x = -900 + c * step;
      sampled.push(ridgeHeightAt(x, spec) - ridgeHeightAt(x, { ...spec, secondary: 0 }));
      base.push(ridgeHeightAt(x, spec));
    }
    assert.ok(
      Math.max(...sampled) > Math.max(...fine) * 0.5,
      `${spec.z} 层按 ${spec.segments} 段采样应保留次峰幅度：${Math.max(...sampled)} vs ${Math.max(...fine)}`,
    );
    assert.ok(Math.max(...base) <= spec.maxHeight + 1e-9);
  }
});

test("山体裸岩按噪声分布：确定、有界且不再使用按列正弦条纹（专家意见2 三-1）", () => {
  const seed = 0x1a2b3c;
  const columns = 97;
  const values: number[] = [];
  for (let c = 0; c < columns; c++) values.push(ridgeRockNoise(-900 + c * (1800 / (columns - 1)), seed));
  for (const value of values) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  assert.equal(ridgeRockNoise(-900, seed), ridgeRockNoise(-900, seed), "裸岩噪声应完全确定");
  assert.ok(Math.max(...values) - Math.min(...values) > 0.3, "裸岩分布应有明显疏密变化");
  let different = 0;
  for (let c = 0; c < columns; c++) {
    const stripe = 0.5 + 0.5 * Math.sin(c * 0.83 + (seed % 97) * 0.17);
    if (Math.abs(values[c] - stripe) > 0.02) different += 1;
  }
  assert.ok(different > columns / 2, `裸岩分布不应再是按列正弦条纹，不同列数 ${different}/${columns}`);
  assert.notEqual(ridgeRockNoise(-100, 1), ridgeRockNoise(-100, 2), "不同种子应产生不同分布");
  assert.equal(ridgeRockNoise(Number.NaN, Number.NaN), ridgeRockNoise(0, 0), "非有限输入安全回落");
});

test("跳台雪面曲面：前段平缓、中段弧形、尾段上翘且单调（专家意见2 三-3）", () => {
  assert.equal(rampProfileHeight(0, 3), 0, "起点应贴地");
  assert.ok(Math.abs(rampProfileHeight(1, 3) - 3 * RAMP_LIP_SCALE) < 1e-12, "唇口高度 = kick × 系数");
  let previous = -1;
  for (let i = 0; i <= 100; i++) {
    const height = rampProfileHeight(i / 100, 3);
    assert.ok(height >= previous, "高度应单调不减");
    previous = height;
  }
  const slope = (t0: number, t1: number): number =>
    (rampProfileHeight(t1, 3) - rampProfileHeight(t0, 3)) / ((t1 - t0) * RAMP_LENGTH);
  const front = slope(0, 0.3);
  const mid = slope(0.35, 0.7);
  const tail = slope(0.8, 1);
  assert.ok(front < 0.06, `前段应平缓，实际斜率 ${front}`);
  assert.ok(mid > front && tail > mid, `斜率应逐段增大：${front} < ${mid} < ${tail}`);
  assert.ok(tail > 0.3, `唇口应明显上翘，实际斜率 ${tail}`);
  assert.ok(rampProfileHeight(1, 3.6) > rampProfileHeight(1, 2.8), "kick 越大唇口越高");
  assert.equal(rampProfileHeight(Number.NaN, Number.NaN), 0, "非有限输入安全回落");
  assert.equal(rampProfileHeight(5, 3), rampProfileHeight(1, 3), "t 越界应夹取");
  assert.equal(rampProfileHeight(-1, 3), 0);
});

test("跳台几何：雪面顶面 + 两侧积雪切面 + 边缘雪脊轮廓，物理规则不变（专家意见2 三-3）", () => {
  const data = rampSurfaceData({ x: 0, z: 200 }, () => 0, {
    width: RAMP_WIDTH,
    length: RAMP_LENGTH,
    kick: 3,
    rows: RAMP_ROWS,
    rimHeight: RAMP_RIM_HEIGHT,
    rimWidth: RAMP_RIM_WIDTH,
    skirt: RAMP_SKIRT,
  });
  const vertexCount = (RAMP_ROWS + 1) * 8;
  assert.equal(data.positions.length, vertexCount * 3);
  assert.equal(data.colors.length, vertexCount * 3);
  assert.equal(data.uvs.length, vertexCount * 2);
  assert.equal(data.heights.length, RAMP_ROWS + 1);
  for (const value of data.positions) assert.ok(Number.isFinite(value));
  assert.equal(data.heights[0], 0, "起点贴地");
  assert.ok(data.heights[RAMP_ROWS] > 1, "唇口应明显高于地面");
  for (let i = 1; i < data.heights.length; i++) assert.ok(data.heights[i] > data.heights[i - 1], "顶面应逐行抬升");

  const topY = (row: number, col: number): number => data.positions[(row * 8 + col) * 3 + 1];
  const bottomY = (row: number, col: number): number => data.positions[(row * 8 + 4 + col) * 3 + 1];
  const xOf = (row: number, col: number): number => data.positions[(row * 8 + col) * 3];
  const zOf = (row: number, col: number): number => data.positions[(row * 8 + col) * 3 + 2];
  const float32Tolerance = 1e-5;
  assert.equal(topY(0, 1), 0);
  assert.ok(Math.abs(topY(RAMP_ROWS, 1) - data.heights[RAMP_ROWS]) < float32Tolerance);
  assert.ok(
    Math.abs(topY(RAMP_ROWS, 0) - (data.heights[RAMP_ROWS] + RAMP_RIM_HEIGHT)) < float32Tolerance,
    "外侧列应带雪脊轮廓",
  );
  assert.ok(Math.abs(bottomY(0, 0) + RAMP_SKIRT) < float32Tolerance, "积雪切面应落到地面以下");
  assert.ok(Math.abs(bottomY(RAMP_ROWS, 3) + RAMP_SKIRT) < float32Tolerance);
  assert.ok(Math.abs(xOf(0, 3) - xOf(0, 0) - RAMP_WIDTH) < float32Tolerance, "宽度应与原甲板一致");
  assert.ok(Math.abs(zOf(RAMP_ROWS, 0) - zOf(0, 0) - RAMP_LENGTH) < float32Tolerance, "长度应与原甲板一致");
  assert.equal(data.indices.length, RAMP_ROWS * 30 + 36, "顶面/两侧切面/两端面索引数量");
  for (const index of data.indices) assert.ok(index < vertexCount);
  assert.ok(data.colors[2] >= data.colors[0], "顶面应为偏冷雪色而非橙色甲板");

  // 只改渲染几何：跳台触发半径与物理参数不变。
  const world = generateWorld(20261219);
  assert.equal(world.ramps.length, 4);
  for (const ramp of world.ramps) {
    assert.equal(ramp.radius, 4.4, "触发半径不变");
    assert.ok(ramp.kick >= 2.8 && ramp.kick <= 3.6);
  }
});

test("雪道旗门标记：实例化规格贴地、左右对称、红蓝交替，渲染侧仅 2 个 InstancedMesh", () => {
  const specs = trailMarkerSpecs();
  assert.deepEqual(specs, trailMarkerSpecs(), "旗门规格应固定确定");
  const countPerSide = Math.floor((TRAIL_MARKER_END_Z - TRAIL_MARKER_START_Z) / 40) + 1;
  assert.equal(specs.length, countPerSide * 2);
  for (const spec of specs) {
    assert.ok(Number.isFinite(spec.x + spec.y + spec.z));
    assert.ok(Math.abs(spec.x) > 1, "旗杆应位于雪道两侧边界");
    assert.ok(spec.y <= 0 && spec.y > -400, "旗杆应贴合 heightAt 地面高度");
    const left = specs.find((entry) => entry.side === -1 && entry.z === spec.z);
    const right = specs.find((entry) => entry.side === 1 && entry.z === spec.z);
    assert.ok(left && right && Math.abs(left.x + right.x) < 1e-9, "左右旗门应镜像对称");
  }
  const reds = specs.filter((spec) => spec.red).length;
  assert.ok(reds > 0 && reds < specs.length, "红蓝分段应交替出现");
  const source = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  assert.ok(source.includes('poles.name = "course-poles"'));
  assert.ok(source.includes('flags.name = "course-flags"'));
  assert.ok(source.includes("new THREE.InstancedMesh(poleGeo, poleMat, specs.length)"));
  assert.ok(source.includes("new THREE.InstancedMesh(flagGeo, flagMat, specs.length)"));
  assert.ok(source.includes("poles.setColorAt(index, color)"), "旗杆红蓝分段应通过实例色保留");
});

test("跳台安全网布局：覆盖唇口落地缓冲、左右对称、位于滑行面外侧（参考雪公园设施）", () => {
  const layout = rampSafetyNetLayout();
  assert.equal(layout.posts.length, 2 * (RAMP_NET_SECTIONS + 1), "每侧应有 N+1 根立柱");
  assert.equal(layout.panels.length, 2 * RAMP_NET_SECTIONS, "每侧应有 N 段网面");
  assert.ok(RAMP_NET_SIDE_OFFSET > 0 && RAMP_NET_POST_HEIGHT > RAMP_NET_PANEL_HEIGHT);
  assert.ok(RAMP_NET_PANEL_HEIGHT >= 0.8 && RAMP_NET_PANEL_HEIGHT <= 1.4, "网面高度应到腰胸之间");

  const expectedX = RAMP_WIDTH / 2 + RAMP_NET_SIDE_OFFSET;
  const spanStart = -RAMP_LENGTH * RAMP_NET_START_RATIO;
  const spanEnd = RAMP_LENGTH / 2 + RAMP_NET_END_PADDING;
  for (const side of [-1, 1] as const) {
    const posts = layout.posts.filter((post) => post.side === side).sort((a, b) => a.z - b.z);
    assert.equal(posts.length, RAMP_NET_SECTIONS + 1);
    for (const post of posts) {
      assert.ok(Math.abs(post.x - side * expectedX) < 1e-12, "立柱应在跳台两侧之外，不侵入滑行面");
      assert.equal(post.height, RAMP_NET_POST_HEIGHT);
      assert.ok(post.width > 0 && post.width < RAMP_NET_POST_HEIGHT, "立柱截面应细于高度");
    }
    assert.ok(Math.abs(posts[0].z - spanStart) < 1e-9, "安全网应从跳台后半段开始");
    assert.ok(Math.abs(posts[posts.length - 1].z - spanEnd) < 1e-9, "安全网应延伸到唇口外落地缓冲");
    assert.ok(posts[posts.length - 1].z > RAMP_LENGTH / 2, "安全网应越过唇口覆盖落地");
    const panels = layout.panels.filter((panel) => panel.side === side).sort((a, b) => a.z - b.z);
    assert.equal(panels.length, RAMP_NET_SECTIONS);
    for (let i = 0; i < panels.length; i++) {
      assert.equal(panels[i].height, RAMP_NET_PANEL_HEIGHT);
      assert.ok(Math.abs(panels[i].x - side * expectedX) < 1e-12);
      assert.ok(Math.abs(panels[i].z - (posts[i].z + posts[i + 1].z) / 2) < 1e-9, "网面居中于相邻立柱之间");
      assert.ok(Math.abs(panels[i].width - (spanEnd - spanStart) / RAMP_NET_SECTIONS) < 1e-9, "网面横向跨度应衔接");
    }
  }
  // 左右镜像对称且确定。
  assert.deepEqual(layout, rampSafetyNetLayout());
  for (const panel of layout.panels) {
    const mirror = layout.panels.find((entry) => entry.side === -panel.side && entry.z === panel.z);
    assert.ok(mirror && Math.abs(mirror.x + panel.x) < 1e-12, "左右安全网应镜像对称");
  }
  // 非法参数回退默认布局，避免 NaN 扩散。
  assert.deepEqual(rampSafetyNetLayout(Number.NaN, -1, 0), layout);
  const custom = rampSafetyNetLayout(6, 10, 2);
  assert.equal(custom.posts.length, 6);
  assert.equal(custom.panels.length, 4);
  // 渲染接入使用共享 InstancedMesh（避免每个立柱/网面单独 draw call）。
  const source = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  assert.ok(source.includes('postMesh.name = "ramp-safety-posts"'));
  assert.ok(source.includes('netMesh.name = "ramp-safety-nets"'));
  assert.ok(source.includes("new THREE.InstancedMesh(postGeo, postMat"));
  assert.ok(source.includes("new THREE.InstancedMesh(netGeo, netMat"));
  assert.ok(source.includes('entryPoles.name = "ramp-entry-poles"'));
  assert.ok(source.includes('entryFlags.name = "ramp-entry-flags"'));
  assert.ok(source.includes("new THREE.InstancedMesh(entryPoleGeo, entryMat, entryCount)"));
  assert.ok(source.includes("new THREE.InstancedMesh(entryFlagGeo, entryMat, entryCount)"));
  assert.ok(source.includes("applyTerrainSnowShader(snowMat)"), "跳台雪面应复用地形宏观雪面 Shader");
  const rampMat = new THREE.MeshStandardMaterial();
  applyTerrainSnowShader(rampMat);
  assert.equal(rampMat.customProgramCacheKey(), "terrain-snow-macro-v1", "跳台与地形共享同一着色器缓存键");

  // 菱形网面纹理：网线按 ±45° 周期分布、贴图边界连续、透空区域保留，避免整块半透明色板。
  assert.ok(RAMP_NET_GRID_CELLS >= 2 && RAMP_NET_THREAD_WIDTH > 0 && RAMP_NET_THREAD_WIDTH < 0.45);
  let threads = 0;
  let total = 0;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      total += 1;
      if (rampNetThreadAt((x + 0.5) / 64, (y + 0.5) / 64)) threads += 1;
    }
  }
  const coverage = threads / total;
  assert.ok(coverage > 0.2 && coverage < 0.7, `网线覆盖率应适中（保留菱形透空）：${coverage}`);
  assert.equal(
    rampNetThreadAt(0, 0.37),
    rampNetThreadAt(1, 0.37),
    "网线贴图 x 边界应周期连续",
  );
  assert.equal(
    rampNetThreadAt(0.37, 0),
    rampNetThreadAt(0.37, 1),
    "网线贴图 y 边界应周期连续",
  );
  assert.equal(rampNetThreadAt(Number.NaN, Number.NaN), rampNetThreadAt(0, 0), "非有限坐标安全回落");
  assert.equal(rampNetThreadAt(0.5, 0.5, 0, -1), rampNetThreadAt(0.5, 0.5), "非法网格参数回退默认");
  assert.ok(source.includes("createSafetyNetTexture()"));
  assert.ok(source.includes("alphaTest: netTexture ? 0.35 : 0"));
});

test("山体着色参数：雪线、噪声裸岩、受光与分层对比度可测（专家意见2 三-1 第2轮）", () => {
  const near = RIDGE_SPECS[0];
  const mid = RIDGE_SPECS[1];
  const high = ridgePaintParams(near, 0, -300, near.maxHeight, 0.6, 1);
  assert.ok(high.snow > 0.9, `高耸峰线雪线应接近 1，实际 ${high.snow}`);
  assert.equal(ridgePaintParams(near, 0, -300, near.minHeight * 0.45, 0.6, 1).snow, 0, "谷底雪线为 0");
  for (const params of [high, ridgePaintParams(near, 0, 0, 80, -0.6, 0.45)]) {
    assert.ok(params.snow >= 0 && params.snow <= 1);
    assert.ok(params.rockMix >= 0 && params.rockMix <= 1);
    assert.ok(params.facet >= 0 && params.facet <= 1);
    assert.ok(params.shadow >= 0 && params.shadow <= 0.5);
  }

  // 裸岩按噪声分布：同一层不同横向位置差异明显，且受 spec.rock 调制。
  const left = ridgePaintParams(near, 0, -600, 80, 0, 1).rockMix;
  const right = ridgePaintParams(near, 0, 600, 80, 0, 1).rockMix;
  assert.notEqual(left, right, "裸岩分布应随位置变化");
  assert.ok(
    ridgePaintParams(mid, 1, 0, 100, 0, 1).rockMix > ridgePaintParams(near, 0, 0, 100, 0, 1).rockMix,
    "中景层裸岩比例应高于近景层",
  );

  // 明暗面：受光坡更亮、背光坡更暗；近景对比度最强。
  const lit = ridgePaintParams(near, 0, 0, 80, 0.6, 1);
  const shaded = ridgePaintParams(near, 0, 0, 80, -0.6, 1);
  assert.ok(lit.facet > shaded.facet && lit.shadow < shaded.shadow, "受光面应亮于背光面");
  assert.ok(ridgeFacetContrast(0) > ridgeFacetContrast(1) && ridgeFacetContrast(1) > ridgeFacetContrast(2));
  assert.equal(ridgePaintParams(near, 0, 0, 80, 0.6, 1).shadow, (1 - lit.facet) * ridgeFacetContrast(0));

  // 天气联动：太阳高度变化改变受光比例。
  assert.notEqual(
    ridgePaintParams(near, 0, 0, 80, 0.6, 1).facet,
    ridgePaintParams(near, 0, 0, 80, 0.6, 0.45).facet,
  );

  // 夹取与非有限输入。
  assert.equal(ridgeFacetContrast(99), ridgeFacetContrast(2));
  assert.equal(ridgeFacetContrast(-3), ridgeFacetContrast(0));
  assert.equal(ridgeFacetContrast(Number.NaN), ridgeFacetContrast(0));
  const bad = ridgePaintParams(near, Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN);
  assert.equal(bad.snow, 0);
  assert.ok(Number.isFinite(bad.rockMix + bad.facet + bad.shadow));
});

test("山体网格绘制顺序：只绘制前坡各带，背面雾色带不再覆盖天空（专家意见2 三-1 / 专家意见3 三-1）", () => {
  for (const spec of RIDGE_SPECS) {
    const geometry = ridgeLayerGeometry(spec);
    const rows = geometry.rows;
    assert.equal(
      geometry.indices.length,
      (geometry.columns - 1) * (rows - 2) * 6,
      "三角形数量应只包含前坡带（不含后坡背面带）",
    );
    for (const index of geometry.indices) assert.ok(index < geometry.columns * rows, "索引应在顶点范围内");
    // 前坡各带按 base → crest 自下而上输出，不再引用最后一行（后坡底/背面）。
    for (let t = 0; t < geometry.indices.length / 3; t++) {
      const band = Math.floor(t / ((geometry.columns - 1) * 2));
      for (let k = 0; k < 3; k++) {
        const index = geometry.indices[t * 3 + k];
        const row = index % rows;
        assert.ok(row === band || row === band + 1, `z=${spec.z} 第 ${t} 个三角形应属于前坡带 ${band}，实际行 ${row}`);
      }
    }
  }
});

test("山体明暗面：受光比例随峰线坡度与天气太阳方向变化（专家意见2 三-1）", () => {
  // 太阳在 -x 侧：向 +x 抬升的坡面受光，向 -x 抬升的坡面背光。
  assert.ok(ridgeFacetLight(0.6, 1) > 0.5, "朝太阳一侧应更亮");
  assert.ok(ridgeFacetLight(-0.6, 1) < 0.5, "背太阳一侧应更暗");
  assert.equal(ridgeFacetLight(0, 1), 0.5, "平缓峰线无明暗差");
  // 天气改变太阳高度 → 明暗面比例随之变化（与地形方向光一致）。
  assert.notEqual(ridgeFacetLight(0.6, 1), ridgeFacetLight(0.6, 0.45));
  assert.ok(ridgeFacetLight(0.6, 0.45) > ridgeFacetLight(0.6, 1), "太阳更低斜时受光面更集中");
  assert.equal(ridgeFacetLight(Number.NaN, Number.NaN), 0.5, "非有限输入安全回落");
  assert.ok(ridgeFacetLight(100, 1) <= 1 && ridgeFacetLight(-100, 1) >= 0, "坡度夹取");
});

test("山体噪声带限：按列间距降频后相邻列不再逐列跳变（专家意见2 三-1 第3轮）", () => {
  // 列间距与带限系数。
  assert.ok(Math.abs(ridgeColumnSpacing(96) - 1800 / 96) < 1e-9);
  assert.ok(Math.abs(ridgeColumnSpacing(Number.NaN) - 1800 / 64) < 1e-9, "非有限输入按 64 段回落");
  assert.ok(Math.abs(ridgeColumnSpacing(1) - 900) < 1e-9, "分段数下限为 2");
  assert.equal(ridgeNoiseBandLimit(0, 0.1), 1, "无列间距时不限制");
  assert.equal(ridgeNoiseBandLimit(Number.NaN, 0.1), 1);
  assert.equal(ridgeNoiseBandLimit(18.75, 0), 1, "频率非有限时不限制");
  assert.ok(ridgeNoiseBandLimit(18.75, 0.099, 3, 4) < ridgeNoiseBandLimit(9, 0.099, 3, 4), "列越疏降频越多");
  assert.ok(ridgeNoiseBandLimit(18.75, 0.099, 3, 4) <= 1 && ridgeNoiseBandLimit(1, 0.0001, 1, 1) === 1);

  // 三层山体：带限后相邻列的裸岩/悬崖强度跳变显著小于未带限（混叠）版本。
  for (const spec of RIDGE_SPECS) {
    const spacing = ridgeColumnSpacing(spec.segments);
    const deltas = (limited: boolean): { rock: number; cliff: number } => {
      let rock = 0;
      let cliff = 0;
      let prevRock = ridgeRockNoise(-900, spec.seed, limited ? spacing : 0);
      let prevCliff = ridgeCliffFactor(-900, spec.seed, limited ? spacing : 0);
      for (let c = 1; c <= spec.segments; c++) {
        const x = -900 + c * spacing;
        const nextRock = ridgeRockNoise(x, spec.seed, limited ? spacing : 0);
        const nextCliff = ridgeCliffFactor(x, spec.seed, limited ? spacing : 0);
        rock += Math.abs(nextRock - prevRock);
        cliff += Math.abs(nextCliff - prevCliff);
        prevRock = nextRock;
        prevCliff = nextCliff;
      }
      return { rock: rock / spec.segments, cliff: cliff / spec.segments };
    };
    const aliased = deltas(false);
    const limited = deltas(true);
    assert.ok(
      limited.rock < aliased.rock * 0.5,
      `z=${spec.z} 裸岩相邻列平均跳变应至少减半：${limited.rock} vs ${aliased.rock}`,
    );
    assert.ok(
      limited.cliff < aliased.cliff * 0.5,
      `z=${spec.z} 悬崖相邻列平均跳变应至少减半：${limited.cliff} vs ${aliased.cliff}`,
    );

    // 带限后仍保留疏密变化与成段悬崖/平缓雪坡。
    const rocks: number[] = [];
    let cliffs = 0;
    let smooth = 0;
    for (let c = 0; c <= spec.segments; c++) {
      const x = -900 + c * spacing;
      rocks.push(ridgeRockNoise(x, spec.seed, spacing));
      const factor = ridgeCliffFactor(x, spec.seed, spacing);
      if (factor > 0.6) cliffs += 1;
      if (factor < 0.2) smooth += 1;
    }
    assert.ok(Math.max(...rocks) - Math.min(...rocks) > 0.2, `z=${spec.z} 裸岩仍应有明显疏密变化`);
    assert.ok(cliffs >= 5 && smooth >= 5, `z=${spec.z} 应同时保留悬崖段与平缓段：${cliffs}/${smooth}`);
  }

  // 着色参数按 spec.segments 带限；不带 segments 的旧式调用保持未带限行为。
  const near = RIDGE_SPECS[0];
  const spacing = ridgeColumnSpacing(near.segments);
  assert.equal(
    ridgePaintParams(near, 0, 120, 80, 0, 1).rockMix,
    Math.min(1, Math.max(0, near.rock * (0.3 + 1.25 * ridgeRockNoise(120, near.seed, spacing)))),
    "带 segments 的着色应使用带限裸岩噪声",
  );
  assert.notEqual(
    ridgePaintParams(near, 0, 120, 80, 0, 1).rockMix,
    ridgePaintParams({ ...near, segments: undefined }, 0, 120, 80, 0, 1).rockMix,
    "带限后裸岩混合比例应与未带限不同",
  );
  assert.ok(spacing > 0);
});

test("山体局部悬崖：只在部分区段出现岩壁（专家意见2 三-1）", () => {
  const seed = 0x1a2b3c;
  let cliffs = 0;
  let smooth = 0;
  for (let c = 0; c <= 96; c++) {
    const factor = ridgeCliffFactor(-900 + c * (1800 / 96), seed);
    assert.ok(Number.isFinite(factor) && factor >= 0 && factor <= 1);
    if (factor > 0.6) cliffs += 1;
    if (factor < 0.2) smooth += 1;
  }
  assert.ok(cliffs >= 5, `应存在成段悬崖，实际 ${cliffs} 列`);
  assert.ok(smooth >= 5, `应保留平缓雪坡区段，实际 ${smooth} 列`);
  assert.equal(ridgeCliffFactor(0, seed), ridgeCliffFactor(0, seed), "悬崖分布应完全确定");
  assert.equal(ridgeCliffFactor(Number.NaN, Number.NaN), ridgeCliffFactor(0, 0), "非有限输入安全回落");
});

test("山体分层几何：近景最密并含悬崖带，峰线与剖面一致（专家意见2 三-1）", () => {
  const [near, mid, far] = RIDGE_SPECS;
  assert.ok(near.segments > mid.segments && mid.segments > far.segments, "近中远横向分段数应递减");
  const geometries = RIDGE_SPECS.map((spec) => ridgeLayerGeometry(spec));
  assert.equal(geometries[0].columns, near.segments + 1);
  assert.ok(
    geometries[0].rows > geometries[1].rows && geometries[1].rows > geometries[2].rows,
    "近景行数最多、远景最简",
  );
  assert.equal(geometries[2].rows, 4, "远景保持四行简化网格");

  RIDGE_SPECS.forEach((spec, layerIndex) => {
    const geometry = geometries[layerIndex];
    const layout = ridgeRowLayout(spec.detail);
    assert.equal(geometry.rows, layout.length);
    assert.equal(layout[0].role, "base");
    assert.equal(layout[layout.length - 1].role, "back");
    assert.equal(layout[layout.length - 2].role, "crest");
    assert.equal(geometry.positions.length, geometry.columns * geometry.rows * 3);
    assert.equal(geometry.indices.length, (geometry.columns - 1) * (geometry.rows - 2) * 6);
    for (const value of geometry.positions) assert.ok(Number.isFinite(value));
    const crestRow = layout.findIndex((row) => row.role === "crest");
    for (let c = 0; c < geometry.columns; c++) {
      const offset = (c * geometry.rows + crestRow) * 3;
      const x = geometry.positions[offset];
      assert.ok(Math.abs(geometry.positions[offset + 1] - ridgeHeightAt(x, spec)) < 1e-3, "峰线高度应与剖面函数一致");
      assert.ok(Math.abs(geometry.positions[offset + 2] - spec.z) < 1e-9, "峰线应位于该层 z");
    }
    const backOffset = (geometry.rows - 1) * 3;
    assert.ok(Math.abs(geometry.positions[backOffset + 2] - (spec.z + spec.depth)) < 1e-6, "后坡底行应位于山体后方");
  });

  // 近景悬崖带：崖底/崖顶在悬崖区段应形成陡壁（高差远大于进深），平缓区段则保持雪坡。
  const nearGeometry = geometries[0];
  const nearLayout = ridgeRowLayout(near.detail);
  const baseRow = nearLayout.findIndex((row) => row.role === "cliffBase");
  const topRow = nearLayout.findIndex((row) => row.role === "cliffTop");
  assert.ok(baseRow >= 0 && topRow > baseRow, "近景应包含悬崖底/崖顶行");
  let steep = 0;
  let gentle = 0;
  for (let c = 0; c < nearGeometry.columns; c++) {
    const yBase = nearGeometry.positions[(c * nearGeometry.rows + baseRow) * 3 + 1];
    const yTop = nearGeometry.positions[(c * nearGeometry.rows + topRow) * 3 + 1];
    const zBase = nearGeometry.positions[(c * nearGeometry.rows + baseRow) * 3 + 2];
    const zTop = nearGeometry.positions[(c * nearGeometry.rows + topRow) * 3 + 2];
    const ratio = (yTop - yBase) / Math.max(1e-6, Math.abs(zTop - zBase));
    if (ratio > 5) steep += 1;
    else gentle += 1;
  }
  assert.ok(steep >= 5, `近景应存在陡峭悬崖带，实际 ${steep} 列`);
  assert.ok(gentle >= 5, `悬崖应只是局部，实际平缓 ${gentle} 列`);
});

test("顶点色细节权重：裙边按 15 m 列间距采样时衰减高频项（专家意见2 P1 第2轮）", () => {
  const skirtStep = TERRAIN_SKIRT_WIDTH / TERRAIN_SKIRT_COLUMNS;
  const wavelength = (Math.PI * 2) / TERRAIN_GROOMED_BAND_FREQ;
  assert.ok(skirtStep > wavelength / 2, `裙边列间距 ${skirtStep} m 大于半波长 ${wavelength / 2} m，必须衰减高频顶点色项`);

  const full = terrainColorFactors(10, 100, 0.9, 1);
  const faded = terrainColorFactors(10, 100, 0.9, 0);
  assert.equal(full.groomed, terrainGroomedBand(10, 100), "地形网格（2 m）保留完整压雪带");
  assert.equal(faded.groomed, 0, "裙边外缘不再叠加压雪带");
  assert.equal(faded.sastrugi, 0, "裙边外缘不再叠加雪脊");
  assert.equal(full.ripple, faded.ripple, "低频起伏不受细节权重影响");
  assert.equal(full.steep, faded.steep);

  // 混合项：权重只缩放细节项，不引入额外偏置。
  const lowFrequency = 0.28 + 0.5 * full.ripple - 0.15 * full.steep;
  assert.ok(Math.abs(faded.mix - lowFrequency) < 1e-12, "权重为 0 时混合项只剩低频起伏与坡度");
  const detailed =
    lowFrequency + 0.08 * (terrainGroomedBand(10, 100) - 0.5) + 0.05 * (full.sastrugi - 0.5);
  assert.ok(Math.abs(full.mix - detailed) < 1e-12, "权重为 1 时混合项应包含压雪带与雪脊");

  // 权重夹取与非有限输入。
  assert.equal(terrainColorFactors(10, 100, 0.9, 5).groomed, full.groomed, "权重上限夹取 1");
  assert.equal(terrainColorFactors(10, 100, 0.9, -1).groomed, 0, "权重下限夹取 0");
  assert.equal(terrainColorFactors(10, 100, 0.9, Number.NaN).groomed, full.groomed, "非有限权重按 1 处理");
  const half = terrainColorFactors(10, 100, 0.9, 0.5);
  assert.ok(Math.abs(half.groomed - full.groomed * 0.5) < 1e-12, "半权重按比例缩放");
});

test("雪面高度场周期连续：细颗粒与风吹雪脊在贴图边界回绕（专家意见2 P0-问题二）", () => {
  const size = 64;
  const seed = 0x7e44a1;
  for (const y of [0, 7, 31, 63]) {
    assert.equal(terrainGrainHeight(0, y, size, seed), terrainGrainHeight(size, y, size, seed), "H(0,y)=H(N,y)");
    assert.equal(
      terrainGrainHeight(-1, y, size, seed),
      terrainGrainHeight(size - 1, y, size, seed),
      "负坐标同样按周期回绕",
    );
  }
  for (const x of [0, 5, 40, 63]) {
    assert.equal(terrainGrainHeight(x, 0, size, seed), terrainGrainHeight(x, size, size, seed), "H(x,0)=H(x,N)");
  }
  const grain = terrainGrainHeight(3, 9, size, seed);
  assert.equal(grain, terrainGrainHeight(3, 9, size, seed), "细颗粒应完全确定");
  assert.notEqual(grain, terrainGrainHeight(4, 9, size, seed), "逐像素细节仍应存在");
  assert.ok(Math.abs(grain) <= 0.04 + 1e-12, `细颗粒幅度应保持 ±0.04，实际 ${grain}`);
  assert.equal(
    terrainGrainHeight(Number.NaN, 9, size, seed),
    terrainGrainHeight(0, 9, size, seed),
    "非有限坐标安全回落",
  );

  for (const y of [0, 13, 63]) {
    assert.ok(
      Math.abs(terrainSastrugiHeight(0, y, size) - terrainSastrugiHeight(size, y, size)) < 1e-9,
      "风吹雪脊 x 向边界应连续",
    );
  }
  for (const x of [0, 21, 63]) {
    assert.ok(
      Math.abs(terrainSastrugiHeight(x, 0, size) - terrainSastrugiHeight(x, size, size)) < 1e-9,
      "风吹雪脊 y 向边界应连续",
    );
  }
  assert.ok(
    Math.abs(terrainGroomedHeight(0, 0, size) - terrainGroomedHeight(size, 0, size)) < 1e-9,
    "压雪条纹 x 向边界应连续",
  );

  // 高度场只能由周期层构成：用导出的周期层独立重建，应与实现逐值一致（无逐像素非周期随机项）。
  const rng = mulberry32(seed);
  const expected = new Float32Array(size * size);
  let total = 0;
  for (const [period, amp] of TERRAIN_HEIGHT_OCTAVES) {
    const noise = tileValueNoise(size, period, rng);
    for (let i = 0; i < expected.length; i++) expected[i] += noise[i] * amp;
    total += amp;
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      expected[i] =
        expected[i] / total +
        terrainGroomedHeight(x, y, size) +
        terrainGroomerLaneHeight(x, y, size) +
        terrainSastrugiHeight(x, y, size) +
        terrainGrainHeight(x, y, size, seed);
    }
  }
  const field = createTerrainHeightField(size, seed);
  assert.deepEqual(Array.from(field), Array.from(expected), "高度场应由周期噪声层构成");
});

test("压雪机行道与细棱：双尺度压雪法线、周期无缝且只影响渲染贴图", () => {
  const size = 64;
  assert.equal(TERRAIN_CORDUROY_LANES, 2);
  assert.equal(TERRAIN_CORDUROY_RIB_FREQ, 80);
  assert.ok(TERRAIN_CORDUROY_RIB_AMPLITUDE > 0 && TERRAIN_CORDUROY_RIB_AMPLITUDE < 0.02);
  // 行道沿 y 有深浅变化（区别于单一均质平行条纹），细棱沿 x 变化。
  assert.notEqual(
    terrainGroomerLaneHeight(10, 10, size),
    terrainGroomerLaneHeight(10, 32, size),
    "压雪机行道应沿 y 变化",
  );
  assert.notEqual(
    terrainGroomerLaneHeight(10, 10, size),
    terrainGroomerLaneHeight(11, 10, size),
    "压雪细棱应沿 x 变化",
  );
  for (const y of [0, 13, 63]) {
    assert.ok(
      Math.abs(terrainGroomerLaneHeight(0, y, size) - terrainGroomerLaneHeight(size, y, size)) < 1e-9,
      "压雪行道 x 向边界应连续",
    );
  }
  for (const x of [0, 11, 63]) {
    assert.ok(
      Math.abs(terrainGroomerLaneHeight(x, 0, size) - terrainGroomerLaneHeight(x, size, size)) < 1e-9,
      "压雪行道 y 向边界应连续",
    );
  }
  let maxAbs = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = terrainGroomerLaneHeight(x, y, size);
      assert.ok(Number.isFinite(value));
      maxAbs = Math.max(maxAbs, Math.abs(value));
    }
  }
  assert.ok(maxAbs <= TERRAIN_CORDUROY_RIB_AMPLITUDE + 1e-12, `细棱幅度应有界：${maxAbs}`);
  assert.equal(
    terrainGroomerLaneHeight(Number.NaN, Number.NaN, size),
    terrainGroomerLaneHeight(0, 0, size),
    "非有限坐标安全回落",
  );
  assert.equal(terrainGroomerLaneHeight(3, 4, Number.NaN), terrainGroomerLaneHeight(3, 4, 1), "非法尺寸按 1 处理");
});

test("程序化雪面贴图：高度场确定、法线/粗糙度字节范围合法", () => {
  const size = 64;
  const a = createTerrainHeightField(size, 0x123456);
  const b = createTerrainHeightField(size, 0x123456);
  assert.equal(a.length, size * size);
  assert.deepEqual(Array.from(a.subarray(0, 32)), Array.from(b.subarray(0, 32)));
  for (const value of a) {
    assert.ok(Number.isFinite(value));
    assert.ok(value >= -0.1 && value <= 1.1, `高度值越界: ${value}`);
  }

  const normal = terrainNormalBytes(a, size, 18);
  assert.equal(normal.length, size * size * 4);
  for (let i = 0; i < normal.length; i += 4) {
    assert.equal(normal[i + 3], 255);
    assert.ok(normal[i + 2] > 127, "法线 z 分量应指向表面外侧");
  }

  const rough = terrainRoughnessBytes(size, 0x654321);
  assert.equal(rough.length, size * size * 4);
  for (let i = 0; i < rough.length; i += 4) {
    assert.equal(rough[i], rough[i + 1]);
    assert.equal(rough[i], rough[i + 2]);
    assert.ok(rough[i] >= Math.round(0.78 * 255) && rough[i] <= Math.round(0.96 * 255));
  }
});

test("雪面贴图过滤：线性放大 + 三线性 mipmap + 各向异性（专家意见2 P0-问题一）", () => {
  const plain = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
  assert.equal(plain.magFilter, THREE.NearestFilter, "DataTexture 默认放大过滤为最近邻（问题根因）");
  assert.equal(plain.minFilter, THREE.NearestFilter, "DataTexture 默认缩小过滤为最近邻（问题根因）");
  assert.equal(plain.generateMipmaps, false, "DataTexture 默认不生成 mipmap（问题根因）");

  const filter = terrainTextureFilter(16);
  assert.equal(filter.magFilter, THREE.LinearFilter);
  assert.equal(filter.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(filter.generateMipmaps, true);
  assert.equal(filter.anisotropy, 8, "各向异性应封顶 8");
  assert.equal(terrainTextureFilter(2).anisotropy, 2, "设备上限低于 8 时按设备能力");
  assert.equal(terrainTextureFilter(0).anisotropy, 1, "下限夹取 1");
  assert.equal(terrainTextureFilter(-4).anisotropy, 1);
  assert.equal(terrainTextureFilter(Number.NaN).anisotropy, 1, "非有限输入按 1 处理");

  const normal = createTerrainNormalTexture(64, 0x7e44a1, 16);
  assert.equal(normal.image.width, 64);
  assert.equal(normal.image.height, 64);
  assert.equal(normal.magFilter, THREE.LinearFilter);
  assert.equal(normal.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(normal.generateMipmaps, true);
  assert.equal(normal.anisotropy, 8);
  assert.equal(normal.wrapS, THREE.RepeatWrapping);
  assert.equal(normal.wrapT, THREE.RepeatWrapping);
  assert.deepEqual([normal.repeat.x, normal.repeat.y], [21, 90]);

  const rough = createTerrainRoughnessTexture(64, 0x1234, 4);
  assert.equal(rough.image.width, 64);
  assert.equal(rough.magFilter, THREE.LinearFilter);
  assert.equal(rough.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(rough.generateMipmaps, true);
  assert.equal(rough.anisotropy, 4);
  assert.deepEqual([rough.repeat.x, rough.repeat.y], [21, 90]);
});

test("特效/相机/落地纯函数：雪痕宽度、喷雪发射率与爆发、滚转、下沉、落地压缩", () => {
  assert.ok(Math.abs(trailWidthForEdge(0) - 0.1) < 1e-12);
  assert.ok(Math.abs(trailWidthForEdge(1) - 0.24) < 1e-12);
  assert.ok(Math.abs(trailWidthForEdge(-1) - 0.24) < 1e-12);
  assert.ok(Math.abs(trailWidthForEdge(5) - 0.24) < 1e-12, "edge 越界应夹取");

  assert.equal(sprayEmissionRate(0, 1, 1), 0);
  assert.ok(Math.abs(sprayEmissionRate(10, 1, 0) - 9) < 1e-12);
  assert.ok(Math.abs(sprayEmissionRate(30, 1, 1) - 34.5) < 1e-12);
  assert.equal(sprayEmissionRate(1000, 1, 1), 150, "发射率上限 150");
  assert.equal(sprayEmissionRate(20, -1, -1), 18, "负 weight 不计入，|edge| 生效");

  assert.equal(landingSprayCount(0.2), 14);
  assert.equal(landingSprayCount(0.21), 28);

  assert.ok(Math.abs(cameraRollTarget(1, true) + 0.045) < 1e-12);
  assert.ok(Math.abs(cameraRollTarget(1, false) + 0.02) < 1e-12);
  assert.ok(Math.abs(cameraRollTarget(-1, true) - 0.045) < 1e-12);
  assert.equal(cameraRollTarget(0, true), 0);

  assert.ok(Math.abs(cameraDipForAirTime(0) - 0.08) < 1e-12);
  assert.ok(Math.abs(cameraDipForAirTime(1) - 0.2) < 1e-12);
  assert.equal(cameraDipForAirTime(5), 0.22);
  assert.ok(Math.abs(cameraDipForAirTime(-1) - 0.08) < 1e-12);

  assert.equal(landingScaleForTimer(0), 1);
  assert.equal(landingScaleForTimer(-0.1), 1);
  assert.ok(Math.abs(landingScaleForTimer(0.25) - 0.86) < 1e-12);
  assert.ok(Math.abs(landingScaleForTimer(0.125) - 0.93) < 1e-12);
  assert.ok(Math.abs(landingScaleForTimer(0.5) - 0.86) < 1e-12, "超出恢复时长的输入按起始压缩夹取");
});

test("天气预设：时间 × 天气拆分后可独立组合，旧版四预设仍兼容（专家意见3 七）", () => {
  const hex = /^#[0-9a-f]{6}$/i;
  assert.equal(isWeatherPreset("day"), true);
  assert.equal(isWeatherPreset("dusk"), true);
  assert.equal(isWeatherPreset("dawn"), true);
  assert.equal(isWeatherPreset("snow"), true);
  assert.equal(isWeatherPreset("clear"), false);
  assert.equal(isWeatherPreset("rain"), false);
  assert.equal(isWeatherPreset(null), false);
  assert.equal(isTimePreset("day"), true);
  assert.equal(isTimePreset("dawn"), true);
  assert.equal(isTimePreset("dusk"), true);
  assert.equal(isTimePreset("snow"), false);
  assert.equal(isSkyWeather("clear"), true);
  assert.equal(isSkyWeather("flurries"), true);
  assert.equal(isSkyWeather("storm"), true);
  assert.equal(isSkyWeather("snow"), false);

  for (const preset of ["day", "dusk", "dawn", "snow"] as const) {
    const tokens = SKY_PRESETS[preset];
    for (const key of ["skyZenith", "skyHorizon", "skyNadir", "hemiSky", "hemiGround", "sunColor", "fillColor", "fogColor"] as const) {
      assert.match(tokens[key], hex, `${preset}.${key} 应为 sRGB hex`);
    }
    assert.ok(tokens.hemiIntensity > 0 && tokens.sunIntensity > 0 && tokens.fillIntensity >= 0);
    assert.ok(tokens.fogNear > 0 && tokens.fogFar > tokens.fogNear);
    assert.ok(tokens.snowOpacity > 0 && tokens.snowOpacity <= 1);
    assert.ok(tokens.snowSizeScale > 0);
    assert.ok(tokens.snowDensity >= 0 && tokens.snowDensity <= 1, `${preset}.snowDensity 应在 [0,1]`);
    assert.ok(tokens.sunHeightScale > 0.25 && tokens.sunHeightScale <= 1.5, `${preset}.sunHeightScale 越界`);
    assert.ok(tokens.cloudCover >= 0 && tokens.cloudCover <= 1, `${preset}.cloudCover 应在 [0,1]`);
    assert.ok(tokens.horizonGlowStrength >= 0 && tokens.horizonGlowStrength <= 1);
  }

  // 时间与天气拆成两个维度：三时间段 × 三天气均可组合，且不互相覆盖对方主导的参数。
  for (const time of ["day", "dawn", "dusk"] as const) {
    for (const weather of ["clear", "flurries", "storm"] as const) {
      const tokens = composeWeatherTokens(time, weather, "med");
      assert.match(tokens.skyZenith, hex);
      assert.match(tokens.fogColor, hex);
      assert.equal(tokens.cloudCover, SKY_WEATHER_PRESETS[weather].cloudCover);
      assert.equal(tokens.sunHeightScale, TIME_PRESETS[time].sunHeightScale, "太阳高度只由时间段决定");
      assert.equal(tokens.snowDensity, SKY_WEATHER_PRESETS[weather].snowDensity, "雪粒密度只由天气决定");
    }
  }
  const dayClear = composeWeatherTokens("day", "clear", "med");
  const dayStorm = composeWeatherTokens("day", "storm", "med");
  const duskClear = composeWeatherTokens("dusk", "clear", "med");
  const duskStorm = composeWeatherTokens("dusk", "storm", "med");
  assert.equal(duskClear.skyZenith, TIME_PRESETS.dusk.skyZenith, "黄昏晴天保持暖色天空");
  assert.match(duskStorm.skyZenith, hex, "黄昏暴雪仍为合法 hex");
  const redOf = (value: string): number => Number.parseInt(value.slice(1, 3), 16);
  assert.ok(redOf(duskStorm.skyHorizon) > redOf(dayStorm.skyHorizon), "黄昏暴雪天空仍保留暖色基调");
  assert.ok(dayStorm.cloudCover > dayClear.cloudCover, "暴雪云量应高于晴天");
  assert.ok(dayStorm.sunIntensity < dayClear.sunIntensity, "暴雪太阳被云层削弱");
  assert.ok(dayStorm.hemiIntensity > dayClear.hemiIntensity, "暴雪漫射补光增强");
  assert.ok(dayStorm.fogFar < dayClear.fogFar, "暴雪能见度收紧");
  // 阴天混色发生在暴雪：天空/雾/雪面色向 OVERCAST_TOKENS 偏移，但不会完全变成灰色。
  assert.notEqual(dayStorm.fogColor, dayClear.fogColor);
  assert.notEqual(dayStorm.fogColor, OVERCAST_TOKENS.skyHorizon, "overcast<1 时保留部分时间基调");
  assert.ok(dayStorm.horizonGlowStrength < dayClear.horizonGlowStrength, "阴天暖光带减弱");

  // 低档白天沿用 LOW_LIGHT_TOKENS 补偿间接光；旧版四预设映射兼容。
  const dayLow = resolveWeatherTokens("day", "low");
  assert.equal(dayLow.hemiIntensity, LOW_LIGHT_TOKENS.hemiIntensity);
  assert.equal(dayLow.sunIntensity, LOW_LIGHT_TOKENS.sunIntensity);
  assert.equal(dayLow.fillIntensity, LOW_LIGHT_TOKENS.fillIntensity);
  assert.equal(dayLow.hemiSky, LOW_LIGHT_TOKENS.hemiSky);
  assert.equal(dayLow.snowDensity, SKY_WEATHER_PRESETS.clear.snowDensity, "旧版 day = 白天 + 晴朗");
  const dayMed = resolveWeatherTokens("day", "med");
  assert.equal(dayMed.hemiIntensity, ENV_LIGHT_TOKENS.hemiIntensity);
  assert.equal(dayMed.fogColor, STYLE.skyHorizon);
  assert.equal(dayMed.snowOpacity, SKY_WEATHER_PRESETS.clear.snowOpacity);

  // 旧版 snow = 白天 + 暴雪（保持雾距/雪粒参数）。
  const snowLow = resolveWeatherTokens("snow", "low");
  assert.equal(snowLow.fogNear, 30);
  assert.equal(snowLow.fogFar, 190);
  assert.equal(snowLow.sunIntensity, LOW_LIGHT_TOKENS.sunIntensity * SKY_WEATHER_PRESETS.storm.sunIntensityScale);
  assert.equal(snowLow.hemiIntensity, LOW_LIGHT_TOKENS.hemiIntensity * SKY_WEATHER_PRESETS.storm.hemiIntensityScale);
  assert.equal(snowLow.snowOpacity, 0.95);
  assert.equal(snowLow.snowSizeScale, 1.25);

  const dusk = resolveWeatherTokens("dusk", "high");
  assert.equal(dusk.fogFar, 300);
  assert.equal(dusk.sunIntensity, 1.7);
  const dawn = resolveWeatherTokens("dawn", "high");
  assert.equal(dawn.sunIntensity, 1.8);
  assert.equal(dawn.fogFar, 320);

  // URL 解析：新式 time/weather、旧式 weather 均可。
  assert.deepEqual(resolveSkySelection({}), { time: "day", weather: "clear" });
  assert.deepEqual(resolveSkySelection({ weather: "dusk" }), { time: "dusk", weather: "clear" });
  assert.deepEqual(resolveSkySelection({ weather: "snow" }), { time: "day", weather: "storm" });
  assert.deepEqual(resolveSkySelection({ time: "dawn", weather: "flurries" }), { time: "dawn", weather: "flurries" });
  assert.deepEqual(resolveSkySelection({ time: "bogus", weather: "storm" }), { time: "day", weather: "storm" });
  assert.deepEqual(resolveSkySelection({ time: "dusk", weather: "bogus" }), { time: "dusk", weather: "clear" });
});

test("天气组合全矩阵与 low 档全时段补偿（专家意见4 五）", () => {
  const hex = /^#[0-9a-f]{6}$/i;
  for (const time of ["day", "dawn", "dusk"] as const) {
    for (const weather of ["clear", "flurries", "storm"] as const) {
      for (const quality of ["low", "med", "high"] as const) {
        const tokens = composeWeatherTokens(time, weather, quality);
        for (const key of ["skyZenith", "skyHorizon", "skyNadir", "hemiSky", "hemiGround", "sunColor", "fillColor", "fogColor", "snowTint"] as const) {
          assert.match(tokens[key], hex, `${time}/${weather}/${quality}.${key}`);
        }
        assert.ok(tokens.hemiIntensity > 0 && tokens.sunIntensity > 0 && tokens.fillIntensity >= 0);
        assert.ok(tokens.fogNear > 0 && tokens.fogFar > tokens.fogNear);
        assert.ok(Number.isFinite(tokens.snowDensity + tokens.cloudCover + tokens.horizonGlowStrength));
      }
    }
  }
  // 专家意见4 五特别点名的未覆盖组合：清晨晴天、白天飘雪、黄昏暴雪、清晨暴雪。
  assert.ok(composeWeatherTokens("dawn", "clear", "med").skyHorizon !== composeWeatherTokens("day", "clear", "med").skyHorizon);
  assert.ok(composeWeatherTokens("day", "flurries", "high").snowDensity > SKY_WEATHER_PRESETS.clear.snowDensity);
  assert.ok(composeWeatherTokens("dusk", "storm", "low").fogFar < composeWeatherTokens("dusk", "clear", "low").fogFar);
  assert.ok(composeWeatherTokens("dawn", "storm", "med").cloudCover > composeWeatherTokens("dawn", "clear", "med").cloudCover);

  // low 档无 PMREM：清晨/黄昏也叠加与白天同等强度的灯光补偿，同时保留时间色调。
  for (const time of ["dawn", "dusk"] as const) {
    const base = TIME_PRESETS[time];
    const low = composeWeatherTokens(time, "clear", "low");
    const med = composeWeatherTokens(time, "clear", "med");
    assert.ok(Math.abs(low.hemiIntensity - (base.hemiIntensity + LOW_TIER_LIGHT_BOOST.hemiIntensity)) < 1e-12);
    assert.ok(Math.abs(low.sunIntensity - (base.sunIntensity + LOW_TIER_LIGHT_BOOST.sunIntensity)) < 1e-12);
    assert.ok(Math.abs(low.fillIntensity - (base.fillIntensity + LOW_TIER_LIGHT_BOOST.fillIntensity)) < 1e-12);
    assert.ok(low.hemiIntensity > med.hemiIntensity, `${time} low 档应补偿间接光`);
    assert.ok(low.sunIntensity > med.sunIntensity);
    assert.ok(low.fillIntensity > med.fillIntensity);
    assert.equal(low.hemiSky, base.hemiSky, "low 档应保留时间基色");
    assert.equal(low.sunColor, base.sunColor);
    assert.equal(low.fogColor, base.fogColor);
    assert.equal(low.sunHeightScale, med.sunHeightScale);
    assert.equal(low.snowDensity, med.snowDensity);
  }
  assert.ok(LOW_TIER_LIGHT_BOOST.hemiIntensity > 0 && LOW_TIER_LIGHT_BOOST.fillIntensity > 0);
});

test("天气太阳高度：白天最高、黄昏最低斜、暴雪不改变时间主导的太阳高度且偏移夹取安全", () => {
  const day = resolveWeatherTokens("day", "med");
  const dusk = resolveWeatherTokens("dusk", "high");
  const dawn = resolveWeatherTokens("dawn", "high");
  const snow = resolveWeatherTokens("snow", "high");
  assert.ok(dusk.sunHeightScale < day.sunHeightScale, "黄昏太阳应更低斜");
  assert.ok(dawn.sunHeightScale < day.sunHeightScale && dawn.sunHeightScale > dusk.sunHeightScale);
  assert.equal(snow.sunHeightScale, day.sunHeightScale, "暴雪（白天）不改太阳高度；低斜由时间段决定");
  const snowDuskHeight = composeWeatherTokens("dusk", "storm", "high").sunHeightScale;
  assert.equal(snowDuskHeight, dusk.sunHeightScale, "黄昏暴雪仍是黄昏太阳高度");
  const dayOffset = sunOffsetForWeather(day.sunHeightScale);
  const duskOffset = sunOffsetForWeather(dusk.sunHeightScale);
  assert.deepEqual(dayOffset, { x: -70, y: 140, z: -50 });
  assert.ok(duskOffset.y < dayOffset.y);
  assert.equal(duskOffset.x, dayOffset.x);
  assert.equal(duskOffset.z, dayOffset.z);
  assert.equal(sunOffsetForWeather(Number.NaN).y, 140, "非法缩放按 1 处理");
  assert.equal(sunOffsetForWeather(99).y, 210, "上限夹取 1.5");
  assert.equal(sunOffsetForWeather(-1).y, 35, "下限夹取 0.25");
});

test("暴雪天气雪粒密度：暴雪最密、晴朗几乎无雪粒，密度只由天气决定（专家意见3 七）", () => {
  const dayClear = composeWeatherTokens("day", "clear", "med");
  const dayFlurries = composeWeatherTokens("day", "flurries", "med");
  const dayStorm = composeWeatherTokens("day", "storm", "med");
  const duskClear = composeWeatherTokens("dusk", "clear", "high");
  assert.equal(dayStorm.snowDensity, 1, "暴雪应保留全部雪粒");
  assert.ok(dayStorm.snowDensity > dayFlurries.snowDensity && dayFlurries.snowDensity > dayClear.snowDensity);
  assert.ok(dayClear.snowDensity <= 0.12, `晴朗白天几乎没有雪粒，实际 ${dayClear.snowDensity}`);
  assert.equal(duskClear.snowDensity, dayClear.snowDensity, "时间不改变雪粒密度");
  assert.equal(dayStorm.snowDensity, SKY_WEATHER_PRESETS.storm.snowDensity);
  assert.ok(dayStorm.snowOpacity > dayClear.snowOpacity && dayStorm.snowSizeScale > dayClear.snowSizeScale);
  assert.notEqual(resolveWeatherTokens("day", "low").snowDensity, undefined);
});

test("山体空气透视：越远雾化越强、峰顶/背光对比越低且夹取安全", () => {
  const near = ridgeAerialPerspective(0);
  const mid = ridgeAerialPerspective(1);
  const far = ridgeAerialPerspective(2);
  assert.ok(far.haze > mid.haze && mid.haze > near.haze, "越远与地平线混合越多");
  assert.ok(far.crestContrast < mid.crestContrast && mid.crestContrast < near.crestContrast, "越远峰顶对比越低");
  assert.ok(far.shade < mid.shade && mid.shade < near.shade, "越远阴影越淡");
  for (const p of [near, mid, far]) {
    assert.ok(p.haze > 0 && p.haze < 0.6);
    assert.ok(p.crestContrast > 0.3 && p.crestContrast <= 0.6);
    assert.ok(p.shade > 0.15 && p.shade <= 0.35);
  }
  assert.deepEqual(ridgeAerialPerspective(99), far, "超界按最远层夹取");
  assert.deepEqual(ridgeAerialPerspective(-5), near);
  assert.deepEqual(ridgeAerialPerspective(Number.NaN), near);
});

test("山体分层视差：越远层越随相机保持远距，输入夹取安全", () => {
  const near = ridgeParallaxFactor(0);
  const mid = ridgeParallaxFactor(1);
  const far = ridgeParallaxFactor(2);
  assert.ok(far.x > mid.x && mid.x > near.x);
  assert.ok(far.y > mid.y && mid.y > near.y);
  assert.ok(far.z > mid.z && mid.z > near.z);
  for (const f of [near, mid, far]) {
    assert.ok(f.x > 0 && f.x < 1 && f.y > 0 && f.y < 1 && f.z > 0 && f.z < 1);
  }
  assert.deepEqual(ridgeParallaxFactor(9), far);
  assert.deepEqual(ridgeParallaxFactor(-3), near);
  assert.deepEqual(ridgeParallaxFactor(Number.NaN), near);
});

test("背景纵向锚定：视差 y 接近 1，山体前坡行展开到山脚避免雾色横带（专家意见3 三-1）", () => {
  // 雪道全程下降数百米：y 视差系数若明显小于 1，相机下降后山体相对抬升，山脚与地形之间会露出水平雾带。
  for (let layer = 0; layer <= 2; layer++) {
    const factor = ridgeParallaxFactor(layer);
    assert.ok(factor.y >= 0.95 && factor.y < 1, `第 ${layer} 层 y 视差应接近 1，实际 ${factor.y}`);
  }
  // 前坡岩带/雪坡行应覆盖山体的主要高度（不再全部挤在峰顶下方几十米、下方只剩一块雾色裙边）。
  for (const spec of RIDGE_SPECS) {
    const geometry = ridgeLayerGeometry(spec);
    const layout = ridgeRowLayout(spec.detail);
    const crestRow = layout.findIndex((row) => row.role === "crest");
    const slopeRow = layout.findIndex((row) => row.role === "slope");
    assert.ok(crestRow > slopeRow && slopeRow > 0, "应为 base→slope→…→crest 布局");
    let lowestBody = Number.POSITIVE_INFINITY;
    for (let c = 0; c < geometry.columns; c++) {
      const y = geometry.positions[(c * geometry.rows + slopeRow) * 3 + 1];
      const crestY = geometry.positions[(c * geometry.rows + crestRow) * 3 + 1];
      lowestBody = Math.min(lowestBody, y);
      assert.ok(y < crestY - spec.minHeight * 0.5, "slope 行应明显低于峰线，前坡有足够高度承载岩带/雪坡");
    }
    assert.ok(lowestBody < 0, `z=${spec.z} 前坡最低行应落到 0 m 以下，实际 ${lowestBody.toFixed(2)}`);
  }
});

test("背景天气能见度：晴天无衰减、阴天薄雾、暴雪远山融入雾色（专家意见3 七）", () => {
  assert.equal(backdropWeatherHaze(0.18, 900), 0, "晴天云量 0.18 时背景不衰减");
  const flurries = backdropWeatherHaze(0.5, 600);
  const stormNear = backdropWeatherHaze(0.88, 520);
  const stormFar = backdropWeatherHaze(0.88, 900);
  assert.ok(flurries > 0 && flurries < 0.4, `少量飘雪应为薄雾，实际 ${flurries}`);
  assert.ok(stormNear > 0.5 && stormNear < 0.8, `暴雪近层应明显雾化但保留轮廓，实际 ${stormNear}`);
  assert.ok(stormFar > stormNear && stormFar <= 0.92, "暴雪远山衰减应更强且有上限");
  assert.ok(backdropWeatherHaze(0.88, 1400) >= backdropWeatherHaze(0.88, 600), "越远衰减越强");
  assert.equal(backdropWeatherHaze(Number.NaN, Number.NaN), 0, "非有限输入安全回落");
  assert.ok(backdropWeatherHaze(5, 2000) <= 0.92, "云量超界夹取");
});

test("远景山体剖面：多峰确定性、峰谷差明显且随峰数/层高变化", () => {
  const spec = { minHeight: 60, maxHeight: 108, seed: 0x1a2b3c, peaks: 4 };
  const samples: number[] = [];
  for (let x = -900; x <= 900; x += 12) samples.push(ridgeHeightAt(x, spec));
  assert.deepEqual(samples, samples.map((_, i) => ridgeHeightAt(-900 + i * 12, spec)));
  let peaks = 0;
  let valleys = 0;
  for (let i = 1; i < samples.length - 1; i++) {
    if (samples[i] > samples[i - 1] && samples[i] >= samples[i + 1] && samples[i] > spec.minHeight * 0.8) peaks += 1;
    if (samples[i] < samples[i - 1] && samples[i] <= samples[i + 1] && samples[i] < spec.minHeight * 1.15) valleys += 1;
  }
  assert.ok(peaks >= 3, `应形成至少 3 座可辨识峰顶，实际 ${peaks}`);
  assert.ok(valleys >= 2, `峰间应有山谷，实际 ${valleys}`);
  const peakHeight = Math.max(...samples);
  const valleyHeight = Math.min(...samples);
  assert.ok(peakHeight - valleyHeight > 25, `峰谷落差应明显: peak=${peakHeight} valley=${valleyHeight}`);
  assert.ok(Math.max(...samples) <= spec.maxHeight + 1e-9);
  assert.ok(Math.min(...samples) >= spec.minHeight * 0.45 - 1e-9);
  const far = { minHeight: 110, maxHeight: 195, seed: 0x3c4d5e, peaks: 5 };
  let farMax = 0;
  for (let x = -900; x <= 900; x += 12) farMax = Math.max(farMax, ridgeHeightAt(x, far));
  assert.ok(farMax > Math.max(...samples), "更远层应更高，形成层叠山体");
});

test("雪面材质：压雪方向性纹理在 x 向变化强于 z 向，粗糙度仍受界", () => {
  const size = 64;
  const field = createTerrainHeightField(size, 0x123456);
  let dx = 0;
  let dy = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size - 1; x++) {
      dx += Math.abs(field[y * size + x + 1] - field[y * size + x]);
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size; x++) {
      dy += Math.abs(field[(y + 1) * size + x] - field[y * size + x]);
    }
  }
  assert.ok(dx > dy * 1.1, `压雪条纹应主要沿 x 方向起伏: dx=${dx} dy=${dy}`);
  const rough = terrainRoughnessBytes(size, 0x654321);
  const row: number[] = [];
  for (let x = 0; x < size; x++) row.push(rough[x * 4]);
  assert.ok(new Set(row).size > 4, "粗糙度图应含压雪条纹变化而不只是常量");
});

test("树木/岩石变体：5 种松树轮廓均在共享碰撞包络内，群落变体可复现", () => {
  assert.equal(TREE_VARIANTS.length, 5);
  const shapes = new Set<string>();
  let layered = 0;
  for (const tiers of TREE_VARIANTS) {
    assert.ok(tiers.length >= 1);
    if (tiers.length >= 3) layered += 1;
    for (const tier of tiers) {
      assert.ok(tier.radius <= 1.35 + 1e-9, `树冠半径 ${tier.radius} 超出碰撞包络`);
      assert.ok(tier.base >= 1.0 - 1e-9, `树冠底 ${tier.base} 低于碰撞包络底`);
      assert.ok(tier.base + tier.height <= 4.4 + 1e-9, `树冠顶 ${tier.base + tier.height} 超出碰撞包络顶`);
    }
    shapes.add(JSON.stringify(tiers));
  }
  assert.equal(shapes.size, 5, "5 种松树轮廓应互不相同");
  assert.ok(layered >= 3, "至少 3 种松树具有分层树冠");
  for (const variant of [-1, 0, 4, 9, 5.7]) {
    const index = treeVariantIndex({ variant, tone: 0 });
    assert.ok(index >= 0 && index < TREE_VARIANTS.length);
  }
  assert.equal(rockVariantIndex({ variant: 2, tone: 0 }), 2);
  assert.equal(rockVariantIndex({ tone: 0.99 }), 2);

  const world = generateWorld(20261219);
  const treeVariants = new Set(world.trees.map((tree) => tree.variant));
  const rockVariants = new Set(world.rocks.map((rock) => rock.variant));
  assert.equal(treeVariants.size, 5, "世界布置应覆盖 5 种松树轮廓");
  assert.equal(rockVariants.size, 3, "世界布置应覆盖 3 种岩石形状");
  for (const tree of world.trees) {
    const variant = treeVariantIndex(tree);
    const top = Math.max(...TREE_VARIANTS[variant].map((tier) => tier.base + tier.height));
    assert.ok(top <= 4.4 + 1e-9, "世界树木变体不应超出碰撞树冠高度");
  }
});

test("树木远近 LOD：近景保留分层与更大轮廓，中远景合并单层且包络一致", () => {
  for (const tiers of TREE_VARIANTS) {
    const near = treeLodSpecs(tiers, 4, true);
    assert.equal(near.detailed, true);
    assert.equal(near.specs.length, tiers.length, "近景应保留全部分层树冠");
    const far = treeLodSpecs(tiers, NEAR_TREE_DISTANCE + 0.01, true);
    const low = treeLodSpecs(tiers, 0, false);
    for (const lod of [far, low]) {
      assert.equal(lod.detailed, false);
      assert.equal(lod.specs.length, 1, "中远景/低画质应合并为单层轮廓");
      const base = Math.min(...tiers.map((t) => t.base));
      const top = Math.max(...tiers.map((t) => t.base + t.height));
      const radius = Math.max(...tiers.map((t) => t.radius));
      assert.ok(Math.abs(lod.specs[0].base - base) < 1e-12);
      assert.ok(Math.abs(lod.specs[0].base + lod.specs[0].height - top) < 1e-12, "合并轮廓应保持树冠顶高");
      assert.ok(Math.abs(lod.specs[0].radius - radius) < 1e-12, "合并轮廓应保持最大树冠半径");
    }
    const bad = treeLodSpecs(tiers, Number.NaN, true);
    assert.equal(bad.detailed, false, "非有限距离按远景处理");
  }
  assert.ok(treeCorridorDistance({ x: 0, z: 0 }) < 0, "雪道内树距离为负");
  assert.ok(treeCorridorDistance({ x: 1000, z: 0 }) > NEAR_TREE_DISTANCE, "远树距离应超过近景阈值");
  const world = generateWorld(20261219);
  const nearEdge = world.trees.filter((tree) => treeCorridorDistance(tree) <= NEAR_TREE_DISTANCE);
  assert.ok(nearEdge.length > 10, "世界应含足够近景树");
  assert.ok(nearEdge.every((tree) => tree.scale >= 1.15 - 1e-9), "近景雪道边缘树应有更大轮廓");
});

test("岩石积雪覆盖率：随 tone/变体变化且积雪岩与裸露岩并存", () => {
  for (let i = 0; i < 30; i++) {
    const tone = i / 30;
    const coverage = rockSnowCoverage({ variant: i % 3, tone });
    assert.ok(Number.isFinite(coverage) && coverage >= 0.25 && coverage <= 1);
  }
  assert.ok(rockSnowCoverage({ variant: 0, tone: 0.9 }) > rockSnowCoverage({ variant: 0, tone: 0.05 }), "高 tone 岩石雪覆盖更厚");
  const bad = rockSnowCoverage({ variant: 5, tone: Number.NaN });
  assert.ok(Number.isFinite(bad) && bad >= 0.25 && bad <= 1, "非有限输入应安全回落");
  const world = generateWorld(20261219);
  const covers = world.rocks.map((rock) => rockSnowCoverage(rock));
  assert.ok(Math.max(...covers) - Math.min(...covers) > 0.25, "世界岩石应同时包含厚雪覆盖与较裸露个体");
  assert.ok(covers.some((c) => c >= 0.8) && covers.some((c) => c <= 0.6));
});

test("确定性滑行回放轨迹：连续换刃转弯、单调前进、滑痕可累积", () => {
  const a = deterministicReplayPoses(4, 1 / 60);
  const b = deterministicReplayPoses(4, 1 / 60);
  assert.deepEqual(a, b);
  assert.ok(a.length > 200);
  assert.ok(a.every((pose) => pose.grounded && Number.isFinite(pose.x + pose.z + pose.heading + pose.edge)));
  for (let i = 1; i < a.length; i++) {
    assert.ok(a[i].z > a[i - 1].z, "回放轨迹应沿下坡方向持续前进");
    assert.ok(a[i].speed >= 10 && a[i].speed <= 20);
  }
  assert.ok(Math.min(...a.map((p) => p.x)) < -2, "应有左转刻滑段");
  assert.ok(Math.max(...a.map((p) => p.x)) > 2, "应有右转刻滑段");
  assert.ok(a.some((p) => p.edge > 0.5) && a.some((p) => p.edge < -0.5), "edge 应覆盖左右两侧");
});

test("特效增强：落地雪雾粒数、刻滑扇形喷雪参数与天气雪面色调", () => {
  assert.equal(landingMistCount(0), 4);
  assert.equal(landingMistCount(10), 10);
  assert.ok(landingMistCount(0.5) >= 4 && landingMistCount(0.5) <= 10);
  for (let r = 0; r < 1; r += 0.2) {
    const right = sprayFanCone(1, r);
    const left = sprayFanCone(-1, r);
    assert.ok(right.lateral > 0 && left.lateral < 0);
    assert.ok(Math.abs(right.spread) <= 0.8 + 1e-9);
    assert.ok(Math.abs(left.lateral + right.lateral) < 1e-12, "左右扇形应反对称");
    const center = sprayFanCone(0, r);
    assert.equal(center.lateral, 0);
  }
  const hex = /^#[0-9a-f]{6}$/i;
  for (const preset of ["day", "dusk", "dawn", "snow"] as const) {
    assert.match(SKY_PRESETS[preset].snowTint, hex, `${preset}.snowTint 应为 sRGB hex`);
  }
  assert.notEqual(SKY_PRESETS.day.snowTint, SKY_PRESETS.dusk.snowTint);
  assert.notEqual(SKY_PRESETS.day.snowTint, SKY_PRESETS.snow.snowTint);
  assert.equal(resolveWeatherTokens("day", "low").snowTint, SKY_PRESETS.day.snowTint);
});

test("远山薄云：云团数量/位置确定性、横向覆盖远山且位于山脊之上", () => {
  const a = cloudPuffSpecs();
  const b = cloudPuffSpecs(0x5c10d);
  assert.deepEqual(a, b);
  assert.equal(a.length, 7);
  for (const puff of a) {
    assert.ok(Number.isFinite(puff.x + puff.y + puff.z + puff.sx + puff.sy + puff.sz));
    assert.ok(puff.x >= -830 && puff.x <= 830, `云团 x 超出远山范围: ${puff.x}`);
    assert.ok(puff.y >= 118 && puff.y <= 176, `云团应位于远山山脊上方: ${puff.y}`);
    assert.ok(puff.z >= 730 && puff.z <= 760);
    assert.ok(puff.sx > puff.sy * 4, "云团应为横向压扁的低多边形薄云");
  }
  const xs = a.map((puff) => puff.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 1200, "云层应横向铺开覆盖远山");
});

test("山脊顶部薄雾：8 条扁长雾带确定、覆盖山脊且位于山体上方", () => {
  const a = ridgeMistSpecs();
  const b = ridgeMistSpecs(0x6d157);
  assert.deepEqual(a, b);
  assert.equal(a.length, 8);
  for (const puff of a) {
    assert.ok(Number.isFinite(puff.x + puff.y + puff.z + puff.sx + puff.sy + puff.sz));
    assert.ok(puff.x >= -900 && puff.x <= 900);
    assert.ok(puff.y >= 82 && puff.y <= 140, "薄雾应贴山脊顶部区间");
    assert.ok(puff.z >= 620 && puff.z <= 690);
    assert.ok(puff.sx > puff.sy * 5, "雾带应为扁长条状");
  }
  const xs = a.map((p) => p.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 1300, "薄雾应横向覆盖山脊");
  assert.notDeepEqual(a, ridgeMistSpecs(7));
});

test("开局成绩摘要：无记录显示占位，有记录显示最佳用时与分数", () => {
  const base: SaveData = {
    version: 2,
    seed: 1,
    track: "t",
    tuningVersion: 1,
    bestTime: null,
    bestScore: 0,
    bestDistance: 0,
  };
  const empty = formatStartSummary({ seed: 1, save: base });
  assert.match(empty, /--:--\.-/);
  assert.match(empty, /0/);
  const full = formatStartSummary({ seed: 1, save: { ...base, bestTime: 75.4, bestScore: 1234.6 } });
  assert.ok(full.includes("01:15.4"), full);
  assert.ok(full.includes("1235"), full);
  const bad = formatStartSummary({ seed: 1, save: { ...base, bestTime: Number.NaN, bestScore: Number.NaN } });
  assert.match(bad, /--:--\.-/);
  assert.ok(bad.includes("0"));
});

test("HUD 动态仪表映射：换刃/重心数值、左右填充位置与正负色标", () => {
  assert.deepEqual(meterVisual(0), { width: 0, left: 50, sign: "pos", label: "0" });
  assert.deepEqual(meterVisual(1), { width: 50, left: 50, sign: "pos", label: "100" });
  assert.deepEqual(meterVisual(-1), { width: 50, left: 0, sign: "neg", label: "-100" });
  assert.deepEqual(meterVisual(0.4), { width: 20, left: 50, sign: "pos", label: "40" });
  assert.deepEqual(meterVisual(-0.4), { width: 20, left: 30, sign: "neg", label: "-40" });
  assert.deepEqual(meterVisual(5), meterVisual(1), "超界应夹取到 +1");
  assert.deepEqual(meterVisual(-9), meterVisual(-1), "超界应夹取到 -1");
  assert.deepEqual(meterVisual(Number.NaN), meterVisual(0), "非有限值应按 0 处理");
  assert.deepEqual(meterVisual(Number.POSITIVE_INFINITY), meterVisual(0));
});

test("HUD 速度仪表与赛道进度：按限速/终点换算并夹取", () => {
  assert.ok(Math.abs(HUD_MAX_SPEED_KMH - MAX_SPEED * 3.6) < 1e-9, "速度仪表满量程应等于物理限速 km/h");
  assert.equal(speedGaugePercent(0), 0);
  assert.ok(Math.abs(speedGaugePercent(HUD_MAX_SPEED_KMH) - 100) < 1e-12);
  assert.ok(Math.abs(speedGaugePercent(HUD_MAX_SPEED_KMH / 2) - 50) < 1e-12);
  assert.equal(speedGaugePercent(HUD_MAX_SPEED_KMH * 2), 100, "超速应夹取到 100%");
  assert.equal(speedGaugePercent(-12), 0, "负速度按 0 处理");
  assert.equal(speedGaugePercent(Number.NaN), 0, "非有限速度按 0 处理");
  assert.ok(Math.abs(speedGaugePercent(50, 0) - (50 / HUD_MAX_SPEED_KMH) * 100) < 1e-12, "非法满量程回退默认");
  assert.equal(courseProgressPercent(START_Z), 0);
  assert.ok(Math.abs(courseProgressPercent(FINISH_Z) - 100) < 1e-12);
  assert.ok(Math.abs(courseProgressPercent((START_Z + FINISH_Z) / 2) - 50) < 1e-12);
  assert.equal(courseProgressPercent(FINISH_Z + 100), 100, "越过终点夹取到 100%");
  assert.equal(courseProgressPercent(START_Z - 50), 0, "起点前夹取到 0%");
  assert.equal(courseProgressPercent(Number.NaN), 0, "非有限 z 回退起点");
  // 高速警示区：达到 80% 触发暖色渐变，阈值上下与非法输入安全。
  assert.equal(SPEED_GAUGE_HOT_PERCENT, 80);
  const hotThresholdKmh = HUD_MAX_SPEED_KMH * (SPEED_GAUGE_HOT_PERCENT / 100);
  assert.equal(speedGaugeHot(hotThresholdKmh - 0.1), false);
  assert.equal(speedGaugeHot(hotThresholdKmh), true);
  assert.equal(speedGaugeHot(HUD_MAX_SPEED_KMH * 2), true);
  assert.equal(speedGaugeHot(Number.NaN), false);
  const hudSourceHot = readFileSync(new URL("../src/ui/hud.ts", import.meta.url), "utf8");
  assert.ok(hudSourceHot.includes('classList.toggle("hot", gaugeHot)'), "高速区应切换速度仪表 hot 样式类");
  assert.ok(readFileSync(new URL("../index.html", import.meta.url), "utf8").includes(".hud-speed-gauge > span.hot"));
  // 静态性能证据：仪表更新先比较数值缓存再调用 toFixed/写 style，避免每帧重复分配字符串与样式写入。
  const hudSource = readFileSync(new URL("../src/ui/hud.ts", import.meta.url), "utf8");
  assert.ok(hudSource.includes("lastGaugePercent"));
  assert.ok(hudSource.includes("lastProgressPercent"));
  assert.ok(hudSource.includes("if (gaugePercent !== this.lastGaugePercent)"));
  assert.ok(hudSource.includes("if (progressPercent !== this.lastProgressPercent)"));
  assert.ok(hudSource.includes("if (progressRounded !== this.lastProgressRounded)"));
  // 进度条跳台/旗门刻度：来自世界跳台位置，按赛道进度换算，非法项过滤。
  const tickWorld = generateWorld(20261219);
  const ticks = rampProgressTicks(tickWorld.ramps);
  assert.equal(ticks.length, tickWorld.ramps.length, "每个跳台应有对应进度刻度");
  for (const value of ticks) assert.ok(Number.isFinite(value) && value > 0 && value < 100, `跳台刻度应在起点与终点之间：${value}`);
  assert.deepEqual(rampProgressTicks(tickWorld.ramps), ticks, "刻度计算应确定");
  assert.deepEqual(rampProgressTicks([{ z: Number.NaN }, { z: FINISH_Z }]), [100], "非法 z 过滤且终点夹取到 100%");
  assert.deepEqual(rampProgressTicks(null), []);
  assert.deepEqual(rampProgressTicks([]), []);
  assert.ok(hudSource.includes("rampKey !== this.lastRampKey"), "刻度应按赛道配置变化缓存重建，避免每帧写 DOM");
  assert.ok(hudSource.includes("info.ramps !== this.lastRampsRef") || hudSource.includes("ramps !== this.lastRampsRef"), "同一 ramps 引用应短路，避免每帧 map/join 分配");
  assert.ok(hudSource.includes('const ramps = info.ramps ?? null;'), "空 ramps 应规范化为 null，首次后稳定短路");
  assert.ok(hudSource.includes('const rampKey = ramps ? ramps.map((ramp) => Math.round(ramp.z)).join(",") : "";'));
  assert.ok(hudSource.includes('tick.className = "hud-progress-tick"'));
  // 其余 HUD 文本/仪表同样按数值缓存更新，避免直道/匀速时每帧写 DOM 或格式化字符串。
  for (const key of [
    "lastDistanceM",
    "lastDropM",
    "lastTimeTenths",
    "lastScore",
    "lastAirTenths",
    "lastSeed",
    "lastBestTime",
    "lastEdgeMeter",
    "lastWeightMeter",
  ]) {
    assert.ok(hudSource.includes(key), `HUD 应有 ${key} 更新缓存`);
  }
  assert.ok(hudSource.includes("if (info.seed !== this.lastSeed)"));
  assert.ok(hudSource.includes("if (timeTenths !== this.lastTimeTenths)"));
  assert.ok(hudSource.includes("if (state.edge !== this.lastEdgeMeter)"));
  assert.ok(hudSource.includes("!Object.is(info.save.bestTime, this.lastBestTime)"));
});

test("落地雪爆参数：随滞空与落地速度增强并向安全边界夹取", () => {
  const small = landingEffectSpec(0.05, 4);
  const big = landingEffectSpec(1.2, 26);
  assert.equal(small.radial, landingSprayCount(0.05));
  assert.equal(small.mist, landingMistCount(0.05));
  assert.equal(big.radial, landingSprayCount(1.2));
  assert.equal(big.mist, landingMistCount(1.2));
  assert.ok(big.back > small.back, "高滞空/高速落地应有更多后喷雪粉");
  assert.ok(big.back >= 4 && big.back <= 12);
  assert.ok(big.backSpeed > small.backSpeed);
  assert.ok(big.lateralSpread >= small.lateralSpread && big.lateralSpread <= 1);
  assert.ok(small.lateralSpread >= 0.55 && small.lateralSpread <= 1);
  const bad = landingEffectSpec(Number.NaN, Number.POSITIVE_INFINITY);
  assert.ok(Number.isFinite(bad.back + bad.backSpeed + bad.lateralSpread));
  assert.ok(bad.back >= 4 && bad.back <= 12 && bad.lateralSpread <= 1);
});

test("喷雪粒子雪粉视觉：随寿命衰减缩小变淡，非有限输入安全", () => {
  const full = sprayVisual(1, 1);
  const mid = sprayVisual(0.5, 1);
  const low = sprayVisual(0.01, 1);
  const dead = sprayVisual(0, 1);
  assert.ok(full.size > mid.size && mid.size > low.size && low.size >= dead.size, "粒子应随寿命缩小");
  assert.ok(full.opacity > mid.opacity && mid.opacity > low.opacity && low.opacity >= dead.opacity, "粒子应随寿命变淡");
  assert.ok(full.size <= 0.4 + 1e-12 && full.opacity <= 0.9 + 1e-12);
  assert.deepEqual(sprayVisual(0.5, 0), sprayVisual(0.5, 1), "非法 maxLife 按 1 处理");
  assert.deepEqual(sprayVisual(Number.NaN, 1), dead);
  assert.equal(sprayVisual(5, 1).opacity, full.opacity, "超出 maxLife 应夹取");
});

test("喷雪路径粒径缩放：雪雾大于扇形细粉，scale 夹取且非法值回落", () => {
  const fan = sprayVisual(1, 1, 0.78);
  const burst = sprayVisual(1, 1, 1);
  const mist = sprayVisual(1, 1, 1.45);
  assert.ok(mist.size > burst.size && burst.size > fan.size, "雪雾粒径应大于刻滑雪粉");
  assert.equal(mist.opacity, burst.opacity, "缩放不应改变透明度曲线");
  assert.equal(sprayVisual(1, 1, Number.NaN).size, burst.size, "非法 scale 应按 1 处理");
  assert.equal(sprayVisual(1, 1, 99).size, sprayVisual(1, 1, 2).size, "scale 上限夹取到 2");
  assert.equal(sprayVisual(1, 1, 0.01).size, sprayVisual(1, 1, 0.4).size, "scale 下限夹取到 0.4");
});

test("刻滑喷雪扇形：同一 r 下左右严格镜像对称，r 独立驱动 ±0.8 扇面", () => {
  for (let r = 0; r <= 1; r += 0.25) {
    const right = sprayFanCone(1, r);
    const left = sprayFanCone(-1, r);
    const rightDir = right.lateral + right.spread;
    const leftDir = left.lateral + left.spread;
    assert.ok(rightDir > 0 && leftDir < 0);
    assert.ok(Math.abs(rightDir + leftDir) < 1e-12, `同一 r 下左右扇形应点对点镜像: r=${r}`);
    assert.ok(Math.abs(right.spread + left.spread) < 1e-12, "扩散项应随 edge 符号翻转");
  }
  const r0 = sprayFanCone(1, 0);
  const r1 = sprayFanCone(1, 1);
  assert.ok(Math.abs(r1.lateral + r1.spread - (r0.lateral + r0.spread) - 1.6) < 1e-12, "扇面全宽应为 1.6");
  assert.equal(sprayFanCone(0, 0.75).lateral, 0);
  assert.deepEqual(sprayFanCone(Number.NaN, Number.NaN), { lateral: 0, spread: 0 });
});

test("喷雪左右板尾交替：序号跨帧连续交替，压刃偏置随 edge 翻转", () => {
  assert.equal(sprayTailSide(0), 1);
  assert.equal(sprayTailSide(1), -1);
  assert.equal(sprayTailSide(2), 1);
  assert.equal(sprayTailSide(-1), -1);
  assert.equal(sprayTailSide(Number.NaN), 1);
  assert.ok(sprayTailOffset(0, 0) > 0 && sprayTailOffset(1, 0) < 0, "相邻序号应交替左右板尾");
  assert.ok(Math.abs(sprayTailOffset(0, 0) + sprayTailOffset(1, 0)) < 1e-12);
  for (let seq = 0; seq < 8; seq++) {
    assert.ok(sprayTailOffset(seq, 1) > sprayTailOffset(seq, -1), "edge=+1 相对 edge=-1 应整体偏向另一侧");
  }
  assert.ok(sprayTailOffset(2, 1) > 0 && sprayTailOffset(3, 1) < 0, "连续两粒应分别来自左右板尾");
  assert.equal(sprayTailOffset(0, Number.NaN), sprayTailOffset(0, 0));
});

test("裸露岩壁与小型雪堆：固定种子确定性、全部位于雪道外侧、尺寸有限", () => {
  const a = sceneryExtraSpecs(20261219);
  const b = sceneryExtraSpecs(20261219);
  assert.deepEqual(a, b);
  assert.equal(a.walls.length, 12);
  assert.equal(a.mounds.length, 16);
  for (const wall of a.walls) {
    assert.ok(Number.isFinite(wall.x + wall.y + wall.z + wall.sx + wall.sy + wall.sz + wall.rot + wall.tone));
    assert.ok(wall.sx > 0 && wall.sy > 0 && wall.sz > 0);
    assert.ok(Math.abs(wall.x) > 8, "岩壁应位于雪道外侧");
  }
  for (const mound of a.mounds) {
    assert.ok(Number.isFinite(mound.x + mound.y + mound.z + mound.sx + mound.sy + mound.sz + mound.rot));
    assert.ok(mound.sx > 0 && mound.sy > 0 && mound.sz > 0);
    assert.ok(mound.sy < mound.sx, "雪堆应为扁平低矮轮廓");
  }
  const other = sceneryExtraSpecs(7);
  assert.notDeepEqual(a, other, "不同种子应产生不同布置");
});

test("天空 Shader：连续渐变/太阳光晕/高空薄云，不再依赖顶点色插值（专家意见3 三-1）", () => {
  // 着色器结构：按方向在片元中计算，含连续渐变、太阳光晕与 FBM 薄云，并走统一色调映射链路。
  assert.match(SKY_VERTEX_SHADER, /vDir\s*=\s*normalize\(position\)/);
  assert.match(SKY_FRAGMENT_SHADER, /uniform vec3 uZenith/);
  assert.match(SKY_FRAGMENT_SHADER, /uniform vec3 uHorizon/);
  assert.match(SKY_FRAGMENT_SHADER, /uniform vec3 uSunDir/);
  assert.match(SKY_FRAGMENT_SHADER, /mix\(uHorizon,\s*uZenith,\s*pow\(up,\s*0\.85\)\)/);
  assert.match(SKY_FRAGMENT_SHADER, /smoothstep\(0\.0,\s*0\.85,\s*max\(h,\s*0\.0\)\)/);
  assert.match(SKY_FRAGMENT_SHADER, /pow\(s,\s*6\.0\)\s*\*\s*0\.34/);
  assert.match(SKY_FRAGMENT_SHADER, /pow\(s,\s*40\.0\)\s*\*\s*0\.22/, "太阳窄核与宽晕应加强");
  assert.match(SKY_FRAGMENT_SHADER, /cloudFbm\(uv\)/);
  assert.match(SKY_FRAGMENT_SHADER, /uvCirrus/, "应增加独立方向/尺度的高空卷云层");
  assert.match(SKY_FRAGMENT_SHADER, /vec2\(1\.0,\s*2\.4\)/, "卷云应沿单一方向拉伸成细长条带");
  assert.match(SKY_FRAGMENT_SHADER, /cirrusFade[\s\S]*smoothstep\(0\.16,\s*0\.42,\s*h\)/, "卷云应只保留在高空，避免占满画面");
  assert.match(SKY_FRAGMENT_SHADER, /mix\(uCloudShade,\s*uCloudColor,\s*cirrusLit\)/);
  assert.match(SKY_FRAGMENT_SHADER, /scatter[\s\S]*pow\(1\.0\s*-\s*max\(h,\s*0\.0\),\s*3\.0\)/, "应增强低空大气散射");
  assert.match(SKY_FRAGMENT_SHADER, /uCloudCover/);
  assert.match(SKY_FRAGMENT_SHADER, /#include <tonemapping_fragment>/);
  assert.match(SKY_FRAGMENT_SHADER, /#include <colorspace_fragment>/);
  assert.doesNotMatch(SKY_FRAGMENT_SHADER, /vertexColors/, "天空不再使用顶点色插值");
  // 所有 smoothstep 边界必须升序（避免依赖驱动对倒序边界的未定义行为）。
  const edges = [...SKY_FRAGMENT_SHADER.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)];
  assert.ok(edges.length >= 3);
  for (const match of edges) assert.ok(Number(match[1]) < Number(match[2]), `smoothstep 边界应升序：${match[0]}`);

  // 高度渐变权重：0→1 单调递增并夹取；非有限输入安全回落。
  assert.equal(skyGradientMix(0), 0);
  assert.ok(Math.abs(skyGradientMix(0.85) - 1) < 1e-12);
  assert.equal(skyGradientMix(2), 1);
  assert.equal(skyGradientMix(-1), 0);
  assert.equal(skyGradientMix(Number.NaN), 0);
  let previous = -1;
  for (let i = 0; i <= 20; i++) {
    const value = skyGradientMix(i / 20);
    assert.ok(value >= previous, "渐变权重应随高度单调递增");
    assert.ok(value >= 0 && value <= 1);
    previous = value;
  }

  // 薄云覆盖度：夹取安全；覆盖度越高阈值越低（云越密），且上下界始终留出羽化宽度。
  assert.equal(skyCloudCoverage(Number.NaN), 0);
  assert.equal(skyCloudCoverage(-2), 0);
  assert.equal(skyCloudCoverage(4), 1);
  const clear = skyCloudThreshold(0.18);
  const storm = skyCloudThreshold(0.88);
  assert.ok(storm.low < clear.low && storm.high < clear.high, "覆盖度越高云阈值越低");
  for (const cover of [0, 0.18, 0.5, 0.88, 1]) {
    const range = skyCloudThreshold(cover);
    assert.ok(range.high - range.low >= 0.04, "羽化区间不应退化为硬边");
  }
});

test("户外环境贴图：程序化天空/太阳/雪山/雪地场景替代 RoomEnvironment（专家意见3 六）", () => {
  const tokens = composeWeatherTokens("dusk", "clear", "med");
  const palette = outdoorEnvironmentTokens(tokens);
  const hex = /^#[0-9a-f]{6}$/i;
  for (const key of ["zenith", "horizon", "ground", "mountain", "sunColor"] as const) {
    assert.match(palette[key], hex, `palette.${key} 应为 hex`);
  }
  assert.equal(palette.zenith, tokens.skyZenith, "天顶色取自当前天气");
  assert.equal(palette.horizon, tokens.skyHorizon);
  assert.notEqual(palette.mountain, palette.horizon, "远山轮廓应比地平线雾更深");
  assert.ok(Number.isFinite(palette.sunDir.y) && palette.sunDir.y > 0, "太阳方向应在地平线以上");

  const scene = buildOutdoorEnvironmentScene(tokens);
  const sky = scene.getObjectByName("env-sky") as THREE.Mesh | undefined;
  const ground = scene.getObjectByName("env-ground") as THREE.Mesh | undefined;
  const mountains = scene.getObjectByName("env-mountains") as THREE.Group | undefined;
  assert.ok(sky && ground && mountains, "环境场景应包含天空、雪地与远山");
  assert.ok(sky.material instanceof THREE.ShaderMaterial && sky.material.side === THREE.BackSide, "环境天空应为内视渐变穹顶");
  assert.equal(sky.material.fragmentShader, SKY_FRAGMENT_SHADER, "环境天空应复用实际游戏天空 Shader");
  assert.equal(sky.material.uniforms.uCloudCover?.value, tokens.cloudCover, "环境天空云量应随天气变化");
  const expectedSunStrength = Math.min(1.1, Math.max(0.35, 0.55 + (1 - tokens.sunHeightScale) * 0.55)) * (1 - tokens.cloudCover * 0.35);
  assert.ok(
    Math.abs(sky.material.uniforms.uSunStrength.value - expectedSunStrength) < 1e-9,
    "环境天空太阳光晕强度应与实际游戏 applySkyUniforms 一致",
  );
  assert.ok(
    sky.material.uniforms.uCloudColor.value instanceof THREE.Color &&
      sky.material.uniforms.uCloudShade.value instanceof THREE.Color &&
      !sky.material.uniforms.uCloudColor.value.equals(new THREE.Color(STYLE.ridgeSnowCrest)),
    "环境天空云色应随天气/太阳色混合，而非固定雪白",
  );
  assert.equal(ground.userData.surface, "snowfield-heightAt", "环境雪面应来自 heightAt 采样");
  const groundPos = ground.geometry.getAttribute("position");
  assert.ok(groundPos.count >= 200 && ground.geometry.getAttribute("color"), "环境雪面应有起伏采样与顶点着色");
  let minSnowY = Number.POSITIVE_INFINITY;
  let maxSnowY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < groundPos.count; i++) {
    minSnowY = Math.min(minSnowY, groundPos.getY(i));
    maxSnowY = Math.max(maxSnowY, groundPos.getY(i));
  }
  assert.ok(maxSnowY - minSnowY > 0.05, "环境雪面应体现真实高度场起伏");
  assert.ok(mountains.children.length >= 4, "环状远山应覆盖全方向");
  const envSun = scene.getObjectByName("env-sun") as THREE.Mesh | undefined;
  assert.ok(envSun && envSun.material instanceof THREE.MeshBasicMaterial, "环境场景应含太阳圆盘");
  assert.ok(envSun.position.length() > 30 && envSun.position.y > 0, "太阳应位于天空上方远处");
  const envForest = scene.getObjectByName("env-forest") as THREE.Group | undefined;
  assert.ok(envForest && envForest.children.length === 2, "环境场景应含环绕松林与雪帽两组实例");
  const canopyMesh = envForest.getObjectByName("env-forest-canopy") as THREE.InstancedMesh | undefined;
  const capMesh = envForest.getObjectByName("env-forest-snowcap") as THREE.InstancedMesh | undefined;
  assert.ok(canopyMesh && capMesh, "松林应使用 InstancedMesh");
  assert.equal(canopyMesh.count, OUTDOOR_FOREST_COUNT);
  assert.equal(capMesh.count, OUTDOOR_FOREST_COUNT);
  assert.equal(canopyMesh.geometry, capMesh.geometry, "树冠与雪帽应共享同一锥体几何");
  const forestSpecs = outdoorForestSpecs();
  assert.equal(forestSpecs.length, OUTDOOR_FOREST_COUNT);
  assert.deepEqual(forestSpecs, outdoorForestSpecs(), "环绕松林规格应固定种子可复现");
  for (const spec of forestSpecs) {
    assert.ok(spec.radius >= 27 && spec.radius <= 32.5, "松林应分布在环绕半径带内");
    assert.ok(spec.height >= 2.6 && spec.height <= 5.1, "松林高度应有变化且有界");
    assert.ok(spec.width >= 0.85 && spec.width <= 1.4, "松林宽度应有变化且有界");
    assert.ok(Number.isFinite(spec.angle + spec.tone + spec.yaw));
  }
  const mountainMeshes = mountains.children.map((child) => child as THREE.Mesh);
  const sharedRangeGeometry = mountainMeshes[0].geometry;
  const rotations = new Set<number>();
  for (const mesh of mountainMeshes) {
    const pos = mesh.geometry.getAttribute("position");
    assert.equal(pos.count, DISTANT_RANGE.columns * DISTANT_RANGE.rows, "应复用实际远景二维山体网格");
    assert.ok(mesh.geometry.getAttribute("color"), "远山应继承按坡度/海拔/太阳方向的着色");
    assert.equal(mesh.geometry, sharedRangeGeometry, "四向远山应共享同一几何，避免重复构建");
    rotations.add(mesh.rotation.y);
  }
  assert.equal(rotations.size, 4, "四向远山应通过旋转实例覆盖全方向");
  const sharedGeometryDispose = sharedRangeGeometry.dispose.bind(sharedRangeGeometry);
  let sharedDisposeCount = 0;
  sharedRangeGeometry.dispose = () => {
    sharedDisposeCount += 1;
    sharedGeometryDispose();
  };
  const sharedTreeGeometry = canopyMesh.geometry;
  const sharedTreeDispose = sharedTreeGeometry.dispose.bind(sharedTreeGeometry);
  let sharedTreeDisposeCount = 0;
  sharedTreeGeometry.dispose = () => {
    sharedTreeDisposeCount += 1;
    sharedTreeDispose();
  };
  const rockCount = scene.children.length;
  assert.ok(rockCount >= 3);
  disposeEnvironmentScene(scene);
  assert.equal(sharedDisposeCount, 1, "共享远山几何在 dispose 时应按引用去重只释放一次");
  assert.equal(sharedTreeDisposeCount, 1, "共享松林锥体几何在 dispose 时应按引用去重只释放一次");
  assert.equal(scene.children.length, 0, "dispose 后场景应清空");
});

test("远景二维山体：高度场有纵深/峰谷、法线由真实坡度计算、着色随海拔与太阳变化（专家意见3 三-2）", () => {
  // 确定性 + 有界。
  const zMid = 1050;
  const xs: number[] = [];
  for (let x = DISTANT_RANGE.minX; x <= DISTANT_RANGE.maxX; x += 15) xs.push(distantMountainHeight(x, zMid));
  assert.deepEqual(xs, xs.map((_, i) => distantMountainHeight(DISTANT_RANGE.minX + i * 15, zMid)));
  for (const value of xs) assert.ok(Number.isFinite(value) && value >= -10 && value <= 430);
  // 沿 x 有多座峰与谷（不是单峰/平面）。
  let peaks = 0;
  let valleys = 0;
  for (let i = 1; i < xs.length - 1; i++) {
    if (xs[i] > xs[i - 1] && xs[i] >= xs[i + 1] && xs[i] > 140) peaks += 1;
    if (xs[i] < xs[i - 1] && xs[i] <= xs[i + 1] && xs[i] < 110) valleys += 1;
  }
  assert.ok(peaks >= 4, `远景应有多座可辨识山峰，实际 ${peaks}`);
  assert.ok(valleys >= 3, `峰间应有谷地，实际 ${valleys}`);
  assert.ok(Math.max(...xs) > 230, `远景主峰应有足够体量，实际 ${Math.max(...xs)}`);

  // 沿纵深变化：同一 x 在 z 变化时高度不是常数（二维高度场，而非沿 x 的剪影）。
  let depthVariation = 0;
  for (let z = DISTANT_RANGE.minZ; z <= DISTANT_RANGE.maxZ; z += 15) {
    depthVariation += Math.abs(distantMountainHeight(0, z) - distantMountainHeight(0, z - 15));
  }
  assert.ok(depthVariation > 200, `山体应沿纵深显著变化，实际累计 ${depthVariation}`);
  // 前缘山脚低、纵深腹地高（与近景山脊衔接）。
  let frontMax = 0;
  let backMax = 0;
  for (let x = DISTANT_RANGE.minX; x <= DISTANT_RANGE.maxX; x += 30) {
    frontMax = Math.max(frontMax, distantMountainHeight(x, DISTANT_RANGE.minZ));
    backMax = Math.max(backMax, distantMountainHeight(x, zMid));
  }
  assert.ok(backMax > frontMax * 1.6, `前缘山脚应明显低于山体，front=${frontMax} back=${backMax}`);

  // 法线：由中心差分得到，ny>0；非有限输入安全回落。
  const normal = distantMountainNormal(120, zMid);
  assert.ok(Number.isFinite(normal.nx) && Number.isFinite(normal.ny) && Number.isFinite(normal.nz));
  assert.ok(normal.ny > 0 && normal.ny <= 1);
  assert.ok(normal.slope >= 0);
  const fallbackNormal = distantMountainNormal(Number.NaN, Number.NaN);
  assert.ok(Number.isFinite(fallbackNormal.nx + fallbackNormal.ny + fallbackNormal.nz));

  // 着色：雪+岩互补；受光因子随太阳高度变化；高海拔缓坡比陡坡更多积雪。
  const shade = distantMountainShade(120, zMid, 1);
  assert.ok(Math.abs(shade.snow + shade.rock - 1) < 1e-12);
  assert.ok(shade.light >= 0 && shade.light <= 1 && shade.altitude >= 0 && shade.altitude <= 1);
  let litDiff = 0;
  let steepSnow = 0;
  let gentleSnow = 0;
  let steepCount = 0;
  let gentleCount = 0;
  for (let x = -900; x <= 900; x += 45) {
    for (let z = DISTANT_RANGE.minZ + 60; z <= 1150; z += 60) {
      const high = distantMountainShade(x, z, 1);
      const low = distantMountainShade(x, z, 0.45);
      litDiff += Math.abs(high.light - low.light);
      if (high.slope > 1.1) {
        steepSnow += high.snow;
        steepCount += 1;
      } else if (high.slope < 0.55) {
        gentleSnow += high.snow;
        gentleCount += 1;
      }
    }
  }
  assert.ok(litDiff > 1, "太阳高度降低应改变远景山体受光分布");
  assert.ok(gentleCount > 0 && steepCount > 0);
  assert.ok(gentleSnow / gentleCount > steepSnow / steepCount, "缓坡应比陡坡覆盖更多积雪");
  const bad = distantMountainShade(Number.NaN, Number.NaN, Number.NaN);
  assert.ok(Number.isFinite(bad.snow + bad.rock + bad.light + bad.slope + bad.altitude));

  // 网格：二维行列、索引完整、从后向前输出（首三角形属于最后两行，保证前坡遮挡后坡）。
  const geometry = distantMountainGeometry();
  assert.equal(geometry.columns, DISTANT_RANGE.columns);
  assert.equal(geometry.rows, DISTANT_RANGE.rows);
  assert.equal(geometry.positions.length, geometry.columns * geometry.rows * 3);
  assert.equal(geometry.indices.length, (geometry.columns - 1) * (geometry.rows - 1) * 6);
  for (const value of geometry.positions) assert.ok(Number.isFinite(value));
  const firstRow = Math.floor(geometry.indices[0] / geometry.columns);
  assert.equal(firstRow, geometry.rows - 2, "应从最后一行（最远处）开始输出三角形");
  const zMin = geometry.positions[2];
  const zMax = geometry.positions[(geometry.columns * geometry.rows - 1) * 3 + 2];
  assert.ok(Math.abs(zMin - DISTANT_RANGE.minZ) < 1e-6 && Math.abs(zMax - DISTANT_RANGE.maxZ) < 1e-6);

  // 专家意见4 三-问题1 / 本轮：远山网格细分相比基线 151×33 翻倍（301×65，间距 7.5 m），
  // 几何噪声最细波长仍 ≥ 4×网格间距；更细岩石/雪脊交给片元 Shader。
  assert.ok(Math.abs(DISTANT_GRID_SPACING - 7.5) < 1e-9, `远山网格间距应为 7.5 m，实际 ${DISTANT_GRID_SPACING}`);
  assert.ok(DISTANT_RANGE.columns >= 301 && DISTANT_RANGE.rows >= 65, "远山网格细分应至少翻倍，减轻折纸面片感");
  const minWavelength = distantGeometryMinNoiseWavelength();
  assert.ok(
    minWavelength >= DISTANT_GRID_SPACING * DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR,
    `几何噪声最细波长 ${minWavelength.toFixed(1)} m 应 ≥ ${DISTANT_GRID_SPACING * DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR} m`,
  );
  for (const layer of Object.values(DISTANT_GEOMETRY_NOISE)) {
    for (const frequency of [layer.fx, layer.fz]) {
      const wavelength = snowFbmFinestWavelength(frequency, layer.octaves);
      assert.ok(wavelength >= DISTANT_GRID_SPACING * DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR);
    }
  }
  assert.equal(snowFbmFinestWavelength(0, 3), 0);
  assert.equal(snowFbmFinestWavelength(Number.NaN, 3), 0);
  assert.ok(DISTANT_MOUNTAIN_DETAIL_GLSL.includes("distantDetailFbm"));
  const detailMat = new THREE.MeshBasicMaterial();
  applyDistantMountainDetailShader(detailMat);
  assert.equal(detailMat.customProgramCacheKey(), "distant-mountain-detail-v1");
  const detailShader = {
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\n#include <color_fragment>",
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  detailMat.onBeforeCompile(detailShader, {} as unknown as THREE.WebGLRenderer);
  assert.ok(detailShader.vertexShader.includes("vDistantWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;"));
  assert.ok(detailShader.fragmentShader.includes("distantDetailFbm(vDistantWorld.xz * 0.095)"));
  assert.ok(detailShader.fragmentShader.includes("mix(0.91, 1.09, distantFine)"));
  assert.ok(detailShader.fragmentShader.includes("distantRock * 0.16"), "远景裸岩纹理保持克制，避免拉高 z350/z140 基线 MAE");
  // 近景山脊片元细节：3-octave fBm + uRidgeFinish 由相机沿程驱动（不再依赖易误判的世界 z），仅保留局部坐标 varying。
  const ridgeMat = new THREE.MeshBasicMaterial();
  applyRidgeDetailShader(ridgeMat);
  assert.equal(ridgeMat.customProgramCacheKey(), "ridge-detail-forest-v1");
  assert.equal((ridgeMat.userData.ridgeFinishUniform as { value: number }).value, 0);
  const ridgeShader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\n#include <color_fragment>",
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  ridgeMat.onBeforeCompile(ridgeShader, {} as unknown as THREE.WebGLRenderer);
  assert.ok(ridgeShader.vertexShader.includes("vRidgeLocal = position.xy;"));
  assert.ok(!ridgeShader.vertexShader.includes("vRidgeWorld"), "应移除未使用的世界坐标 varying");
  assert.ok(ridgeShader.fragmentShader.includes("uniform float uRidgeFinish;"));
  assert.ok(ridgeShader.fragmentShader.includes("float ridgeFinish = uRidgeFinish;"));
  assert.ok(ridgeShader.fragmentShader.includes("ridgeDetailFbm"), "山脊应使用多倍频 fBm 岩雪纹理");
  assert.ok(ridgeShader.fragmentShader.includes("ridgeForestPatch"), "终点段山脚林带应随终点进度渐入");
});

test("雪面四层材质：低频雪包打破重复、雪道两侧积雪堆积且中心平整、只改着色不改物理高度（专家意见3 四）", () => {
  // 低频二维雪包噪声：确定、有界、变化尺度远大于贴图重复单元 16 m。
  const samples: number[] = [];
  for (let z = 100; z <= 380; z += 20) samples.push(terrainMacroNoise(10, z));
  assert.deepEqual(samples, samples.map((_, i) => terrainMacroNoise(10, 100 + i * 20)));
  for (const value of samples) assert.ok(value >= 0 && value <= 1);
  assert.ok(Math.max(...samples) - Math.min(...samples) > 0.08, "低频雪包应有可见起伏");
  const nearDiff = Math.abs(terrainMacroNoise(10, 100) - terrainMacroNoise(10, 102));
  const farDiff = Math.abs(terrainMacroNoise(10, 100) - terrainMacroNoise(10, 150));
  assert.ok(farDiff > nearDiff, "雪包应为低频：50 m 变化应大于 2 m 变化");
  assert.ok(Number.isFinite(terrainMacroNoise(Number.NaN, Number.NaN)));

  // 两侧雪堆：中心为 0、靠近雪道边缘达到峰值、向外衰减；左右对称；非有限输入安全。
  // 雪道半宽 z=415 时约 55 m（40→70 线性）。
  const hw = 40 + (30 * 415) / 830;
  assert.equal(terrainBankFactor(0, 415), 0, "雪道中心相对平整，无堆积");
  assert.equal(terrainBankFactor(hw * 0.4, 415), 0, "雪道内侧中线区不应有雪堆");
  const edge = terrainBankFactor(hw * 0.95, 415);
  assert.ok(edge > 0.75, `雪道边缘应形成积雪堆积，实际 ${edge}`);
  assert.ok(terrainBankFactor(hw * 1.5, 415) < edge, "越过雪道向外应衰减");
  assert.ok(Math.abs(terrainBankFactor(hw * 0.95, 415) - terrainBankFactor(-hw * 0.95, 415)) < 1e-12);
  assert.ok(Number.isFinite(terrainBankFactor(Number.NaN, Number.NaN)));

  // 压雪区系数：中心 1（平整压雪），道外 0（自然雪面）。
  assert.equal(terrainRunFactor(0, 415), 1);
  assert.equal(terrainRunFactor(hw * 1.4, 415), 0);
  assert.ok(terrainRunFactor(hw * 0.9, 415) > 0 && terrainRunFactor(hw * 0.9, 415) < 1);
  assert.ok(Number.isFinite(terrainRunFactor(Number.NaN, Number.NaN)));
  assert.ok(TERRAIN_MACRO_NORMAL_STRENGTH > 0 && TERRAIN_BANK_NORMAL_STRENGTH > 0);

  // Shader 片段：世界坐标低频噪声 + 两侧雪堆 + 雪道压平，且走廊常量与配置同步。
  assert.ok(TERRAIN_MACRO_SHADER_GLSL.includes("terrainSnowMacro"));
  assert.ok(TERRAIN_MACRO_SHADER_GLSL.includes("terrainSnowBank"));
  assert.ok(TERRAIN_MACRO_SHADER_GLSL.includes("terrainSnowRun"));
  assert.ok(TERRAIN_MACRO_SHADER_GLSL.includes("40.0") && TERRAIN_MACRO_SHADER_GLSL.includes("70.0"));
  assert.ok(TERRAIN_MACRO_SHADER_GLSL.includes("830.0"));

  // 材质注入：顶点着色器写世界坐标 varying，片元按 color/roughness/normal 三处注入。
  const material = new THREE.MeshStandardMaterial();
  applyTerrainSnowShader(material);
  assert.equal(material.customProgramCacheKey(), "terrain-snow-macro-v1");
  const shader = {
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader:
      "#include <common>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>",
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as unknown as THREE.WebGLRenderer);
  assert.ok(shader.vertexShader.includes("varying vec3 vSnowWorld;"));
  assert.ok(shader.vertexShader.includes("vSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;"));
  assert.ok(shader.fragmentShader.includes("varying vec3 vSnowWorld;"));
  assert.ok(shader.fragmentShader.includes("terrainMacroValue = terrainSnowMacro(vSnowWorld.xz)"));
  assert.ok(shader.fragmentShader.includes("roughnessFactor + (terrainMacroValue - 0.5)"));
  assert.ok(shader.fragmentShader.includes("float ripples = terrainSnowFbm"), "应叠加细微风吹雪纹");
  assert.ok(shader.fragmentShader.includes("mix(0.92, 1.08, terrainMacroValue)"), "宏观雪包明暗保持基线 ±8% 并叠加细微雪纹");
  assert.ok(shader.fragmentShader.includes("mix(1.0, 1.12, terrainBankValue)"), "两侧雪堆亮度保持基线 +12%");
  assert.ok(shader.fragmentShader.includes("terrainIceValue"), "应增加局部冰雪区域差异");
  assert.ok(TERRAIN_MACRO_NORMAL_STRENGTH >= 26 && TERRAIN_BANK_NORMAL_STRENGTH >= 3.6);
  assert.ok(shader.fragmentShader.includes("terrainSnowGradient"));
  assert.ok(shader.fragmentShader.includes("viewMatrix * vec4(terrainSnowGradient"));
  // 物理高度场不受材质细节影响。
  assert.equal(readFileSync(new URL("../src/sim/heightfield.ts", import.meta.url), "utf8").includes("terrainSnowMacro"), false);
});

test("骑手材质细节：织物法线/粗糙度可平铺、雪板金属板刃、压刃次级跟随（专家意见3 五）", () => {
  // 织物交织高度：周期可无缝平铺、确定、有界。
  const size = FABRIC_WEAVE_SIZE;
  for (let i = 0; i < 12; i++) {
    const x = (i * 7) % size;
    const y = (i * 11) % size;
    const h = fabricWeaveHeight(x, y, size);
    assert.ok(h >= 0 && h <= 1);
    assert.equal(h, fabricWeaveHeight(x + size, y, size), "织物高度沿 x 应周期平铺");
    assert.equal(h, fabricWeaveHeight(x, y + size, size), "织物高度沿 y 应周期平铺");
    assert.equal(h, fabricWeaveHeight(x, y, size));
  }
  assert.ok(Number.isFinite(fabricWeaveHeight(Number.NaN, Number.NaN, Number.NaN)));

  // 法线贴图字节：RG 围绕 0.5 小幅摆动（极细微）、B 接近 1（法线朝外）。
  const normal = fabricWeaveNormalBytes(size);
  assert.equal(normal.length, size * size * 4);
  let rgDeviation = 0;
  let blueMin = 255;
  for (let i = 0; i < normal.length; i += 4) {
    rgDeviation = Math.max(rgDeviation, Math.abs(normal[i] - 128), Math.abs(normal[i + 1] - 128));
    blueMin = Math.min(blueMin, normal[i + 2]);
    assert.equal(normal[i + 3], 255);
  }
  assert.ok(rgDeviation > 2 && rgDeviation < 90, `织物法线应细微可见，实际最大偏移 ${rgDeviation}`);
  assert.ok(blueMin > 150, "法线 B 通道应保持朝外");
  // 粗糙度字节：G 通道 0.78–0.99，有细微变化。
  const rough = fabricWeaveRoughnessBytes(size);
  assert.equal(rough.length, size * size * 4);
  let roughMin = 255;
  let roughMax = 0;
  for (let i = 0; i < rough.length; i += 4) {
    assert.equal(rough[i], rough[i + 1]);
    roughMin = Math.min(roughMin, rough[i]);
    roughMax = Math.max(roughMax, rough[i]);
  }
  assert.ok(roughMin >= Math.floor(0.78 * 255) && roughMax <= Math.floor(0.99 * 255) + 1);
  assert.ok(roughMax - roughMin > 4, "织物粗糙度应有细微起伏");

  const textures = createFabricWeaveTextures(Number.NaN);
  assert.equal(textures.normal.wrapS, THREE.RepeatWrapping);
  assert.equal(textures.roughness.wrapT, THREE.RepeatWrapping);
  assert.equal(textures.normal.repeat.x, FABRIC_WEAVE_REPEAT);
  assert.equal(textures.roughness.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(textures.normal.generateMipmaps, true);

  // 雪板金属板刃：覆盖全长、位于板侧外缘、左右对称、法线朝外。
  for (const side of [-1, 1]) {
    const edge = createSkiEdgeGeometry(side);
    const pos = edge.getAttribute("position") as THREE.BufferAttribute;
    const nrm = edge.getAttribute("normal") as THREE.BufferAttribute;
    assert.ok(pos.count > 60);
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      assert.ok(Number.isFinite(x + y + z));
      assert.ok(side > 0 ? x === 0 || x > 0 : x === 0 || x < 0, "板刃应位于对应侧");
      zMin = Math.min(zMin, z);
      zMax = Math.max(zMax, z);
      assert.ok(side > 0 ? nrm.getX(i) > 0.5 : nrm.getX(i) < -0.5, "板刃法线应朝板侧外方");
    }
    assert.ok(zMin < -1 && zMax > 1.25, "板刃应覆盖板尾到板头");
  }

  // 压刃次级跟随：幅度克制、随 edge 镜像、落地与腾空前压/抬起、非有限输入安全。
  const upright = riderSecondaryMotion(0, true);
  assert.equal(upright.packRoll, 0);
  assert.equal(upright.packPitch, 0);
  assert.equal(upright.jacketRoll, 0);
  const carve = riderSecondaryMotion(1, true);
  const carveOpposite = riderSecondaryMotion(-1, true);
  assert.ok(carve.packRoll < -0.08 && carve.packRoll > -0.25, "背包侧倾应轻微可辨");
  assert.ok(carve.jacketRoll < 0 && Math.abs(carve.jacketRoll) < Math.abs(carve.packRoll), "雪服扭转应小于背包跟随");
  assert.ok(carve.packPitch < 0, "压刃时背包略前压");
  assert.equal(carveOpposite.packRoll, -carve.packRoll);
  assert.equal(carveOpposite.jacketRoll, -carve.jacketRoll);
  const air = riderSecondaryMotion(0, false);
  assert.ok(air.packPitch > 0, "腾空时背包略抬起");
  const landed = riderSecondaryMotion(1, true, 1);
  assert.ok(landed.packPitch > carve.packPitch, "落地压缩时背包进一步前压");
  const bad = riderSecondaryMotion(Number.NaN, true, Number.NaN);
  assert.ok(Number.isFinite(bad.packRoll + bad.packPitch + bad.jacketRoll));
});
