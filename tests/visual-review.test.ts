import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import {
  POSTFX_CONFIG,
  POSTFX_GRADE_FRAGMENT_SHADER,
  gradeDisplaySpace,
  gradeLinearHdrLegacy,
  maskBackdropFromGtao,
  postfxPassOrder,
  resolvePostfxPlan,
} from "../src/view/postfx.ts";
import {
  DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR,
  DISTANT_GRID_SPACING,
  DISTANT_RANGE,
  FINISH_BANNER_CHECKERS_X,
  FINISH_BANNER_CHECKERS_Y,
  FINISH_BANNER_ANISOTROPY,
  FINISH_LINE_CHECKERS,
  FINISH_LINE_COLUMNS,
  FINISH_LINE_DEPTH,
  FINISH_LINE_LIFT,
  RIDGE_DETAIL_GLSL,
  TERRAIN_MACRO_SHADER_GLSL,
  distantGeometryMinNoiseWavelength,
  createFinishBannerTexture,
  finishBannerCheck,
  finishCameraFraming,
  finishGateSpec,
  finishLineStripData,
  startCameraFraming,
} from "../src/view/renderer.ts";
import {
  TREE_ZONE_COUNTS,
  finishForestSpecs,
  finishScenerySpecs,
  forestBandAt,
  forestDensityAt,
  generateWorld,
} from "../src/world/mountain.ts";
import { corridorHalfWidth, heightAt, snowPackHeight } from "../src/sim/heightfield.ts";
import { createSkiState, horizontalSpeed, stepSki, type SkiInput, type SkiState } from "../src/sim/ski.ts";
import { FINISH_Z, FIXED_DT, START_Z } from "../src/config.ts";

test("高画质后处理：显示空间调色不压黑、强制 postfx 覆盖 GTAO/Bloom 且天空远山排除 AO", () => {
  // 软件渲染默认跳过 GTAO/Bloom；--force-postfx 强制覆盖真机 high 路径。
  const softwareDefault = resolvePostfxPlan("high", "ANGLE SwiftShader", false);
  assert.equal(softwareDefault.enabled, true);
  assert.equal(softwareDefault.gtao, false);
  assert.equal(softwareDefault.bloom, false);
  const forced = resolvePostfxPlan("high", "ANGLE SwiftShader", true);
  assert.equal(forced.gtao, true);
  assert.equal(forced.bloom, true);
  assert.equal(forced.excludeBackdropFromGtao, true);
  assert.equal(forced.gradeAfterOutput, true);
  assert.deepEqual(postfxPassOrder(forced), ["render", "gtao", "bloom", "output", "grade"]);
  // 真机 GPU high 档无需 force 也启用完整栈；med/low 永不进入。
  const hardware = resolvePostfxPlan("high", "ANGLE (NVIDIA GeForce RTX 4060 Ti Direct3D11)", false);
  assert.deepEqual(postfxPassOrder(hardware), ["render", "gtao", "bloom", "output", "grade"]);
  assert.deepEqual(postfxPassOrder(resolvePostfxPlan("med", "ANGLE RTX", true)), []);
  assert.ok(POSTFX_CONFIG.gtaoBlendIntensity <= 0.6, "GTAO 强度过高会在山体/雪面压出暗带");
  assert.ok(POSTFX_CONFIG.bloom.threshold >= 1.0, "Bloom 阈值应针对线性 HDR 高光而非中间调");
  assert.ok(POSTFX_GRADE_FRAGMENT_SHADER.includes("clamp(color, vec3(0.0), vec3(1.0))"));
  assert.ok(
    !POSTFX_GRADE_FRAGMENT_SHADER.includes("tonemapping_fragment") &&
      !POSTFX_GRADE_FRAGMENT_SHADER.includes("colorspace_fragment"),
    "调色位于 OutputPass 之后，不得再次 tone mapping 或 sRGB 转换（避免双重映射压暗）",
  );

  // 旧实现：在未色调映射的线性缓冲围绕 0.5 做对比，暗部直接压成 0 并偏蓝。
  const darkHdr: [number, number, number] = [0.02, 0.05, 0.18];
  const legacy = gradeLinearHdrLegacy(darkHdr);
  assert.ok(legacy[0] < 0.02 && legacy[2] > legacy[0] * 4 + 0.05, `旧线性调色应产生深蓝黑：${legacy}`);
  // 新实现：OutputPass 之后在显示空间调色，暗部仍有层次、无通道负值。
  const darkDisplay: [number, number, number] = [0.42, 0.52, 0.68];
  const fixed = gradeDisplaySpace(darkDisplay);
  for (const channel of fixed) assert.ok(channel > 0.25 && channel < 0.85, `显示空间调色不应压黑：${fixed}`);
  assert.ok(fixed[2] - fixed[0] < darkDisplay[2] - darkDisplay[0] + 0.02, "调色不应强化深蓝偏色");
  const midDisplay: [number, number, number] = [0.62, 0.7, 0.8];
  const midFixed = gradeDisplaySpace(midDisplay);
  const midLuma = 0.2126 * midFixed[0] + 0.7152 * midFixed[1] + 0.0722 * midFixed[2];
  const srcLuma = 0.2126 * midDisplay[0] + 0.7152 * midDisplay[1] + 0.0722 * midDisplay[2];
  assert.ok(Math.abs(midLuma - srcLuma) < 0.04, `显示空间调色不应明显改变中间调亮度：${midLuma} vs ${srcLuma}`);

  // GTAO 深度/法线覆盖阶段隐藏天空/远山，结束后恢复 visible。
  const events: boolean[] = [];
  const gtao = {
    _renderOverride: (
      _renderer: unknown,
      _material: unknown,
      _target: unknown,
      _clearColor?: unknown,
      _clearAlpha?: number,
    ): void => {
      events.push(backdrop.every((entry) => entry.visible === false));
    },
  };
  const backdrop = [{ visible: true }, { visible: true }];
  assert.equal(maskBackdropFromGtao(gtao, backdrop), true);
  gtao._renderOverride(null, null, null);
  assert.deepEqual(events, [true], "GTAO 覆盖渲染期间天空/远山应隐藏");
  assert.ok(backdrop.every((entry) => entry.visible), "GTAO 渲染后应恢复可见性");
  const noHook = {};
  assert.equal(maskBackdropFromGtao(noHook as { _renderOverride?: never }, backdrop), false);
});

test("构图还原与远山：相机 pitch 与 golden 对齐，终点门低矮不遮上半画面，远山网格翻倍细分", () => {
  // 不再用相机下压/前移规避空旷指标：所有沿程机位与 golden 基线一致。
  for (const z of [START_Z, 20, 500, 760, FINISH_Z]) {
    assert.deepEqual(finishCameraFraming(z), { lookDrop: 0, lookForward: 0, cameraDrop: 0 });
    assert.deepEqual(startCameraFraming(z), { lookDrop: 0, lookForward: 0, cameraDrop: 0 });
  }
  assert.deepEqual(finishCameraFraming(Number.NaN), { lookDrop: 0, lookForward: 0, cameraDrop: 0 });
  assert.deepEqual(startCameraFraming(Number.NaN), { lookDrop: 0, lookForward: 0, cameraDrop: 0 });
  // 终点门仅为低矮终点标记：跨度/高度克制，投影落在画面下半部，不遮挡上半画面。
  const gate = finishGateSpec();
  assert.ok(gate.z > FINISH_Z && gate.z - FINISH_Z <= 12, `终点门应位于终点前方：${gate.z}`);
  assert.ok(gate.halfSpan > 1 && gate.halfSpan < 6, `终点门跨度应收窄：${gate.halfSpan}`);
  assert.ok(gate.poleHeight <= 3.2 && gate.bannerTop <= 3.2, `终点门应低矮：${JSON.stringify(gate)}`);
  // 终点横幅红白棋盘格：按列/行交替，主色格与外色格各占一半，非法输入安全回落。
  assert.equal(FINISH_BANNER_CHECKERS_X, 8);
  assert.equal(FINISH_BANNER_CHECKERS_Y, 2);
  let mainCells = 0;
  let altCells = 0;
  for (let row = 0; row < FINISH_BANNER_CHECKERS_Y; row++) {
    for (let col = 0; col < FINISH_BANNER_CHECKERS_X; col++) {
      const isMain = finishBannerCheck(
        (col + 0.5) / FINISH_BANNER_CHECKERS_X,
        (row + 0.5) / FINISH_BANNER_CHECKERS_Y,
      );
      assert.equal(isMain, (col + row) % 2 === 0, `棋盘格 (${col},${row}) 应交替`);
      if (isMain) mainCells += 1;
      else altCells += 1;
    }
  }
  assert.equal(mainCells, altCells, "棋盘格红白面积应对半");
  assert.equal(finishBannerCheck(Number.NaN, Number.NaN), true, "非有限输入回落左上格");
  assert.equal(finishBannerCheck(2, -1), finishBannerCheck(0.999999, 0), "越界输入应夹取到边界格");
  assert.equal(finishBannerCheck(0, 0, 0, -2), true, "非法行列数回退默认棋盘格");
  assert.equal(createFinishBannerTexture(), null, "无 document 环境应安全回退纯色（不依赖 DOM）");
  assert.ok(FINISH_BANNER_ANISOTROPY >= 4, "终点横幅贴图应开启各向异性过滤保持透视棋格清晰");
  // 终点雪面棋盘格线：分列贴合地形、抬高避免 z-fighting、UV 0→1、索引完整。
  const groundAt = (x: number, _z: number): number => 10 + x * 0.03;
  const lineData = finishLineStripData(gate, groundAt);
  const lineCols = FINISH_LINE_COLUMNS;
  assert.equal(lineData.positions.length, (lineCols + 1) * 2 * 3);
  assert.equal(lineData.uvs.length, (lineCols + 1) * 2 * 2);
  assert.equal(lineData.indices.length, lineCols * 6);
  assert.ok(FINISH_LINE_CHECKERS >= 8 && FINISH_LINE_CHECKERS % 2 === 0, "终点线棋盘格数应为偶数");
  assert.ok(FINISH_LINE_DEPTH > 0.3 && FINISH_LINE_DEPTH < 2 && FINISH_LINE_LIFT > 0 && FINISH_LINE_LIFT < 0.2);
  for (let i = 0; i < lineData.positions.length; i += 3) {
    const x = lineData.positions[i];
    const y = lineData.positions[i + 1];
    const z = lineData.positions[i + 2];
    assert.ok(x >= -gate.halfSpan - 1e-6 && x <= gate.halfSpan + 1e-6, "终点线应覆盖门两侧");
    assert.ok(Math.abs(z - gate.z) <= FINISH_LINE_DEPTH / 2 + 1e-6, "终点线应位于终点门中心前后");
    assert.ok(Math.abs(y - (groundAt(x, z) + FINISH_LINE_LIFT)) < 1e-5, "终点线应贴合地形并统一抬高");
  }
  for (const index of lineData.indices) assert.ok(index < (lineCols + 1) * 2);
  const lineSource = readFileSync(new URL("../src/view/renderer.ts", import.meta.url), "utf8");
  assert.ok(lineSource.includes("finishLineStripData(spec, heightAt)"), "终点线应使用 heightAt 贴合地形");
  assert.ok(lineSource.includes('finishLine.name = "finish-line"'), "终点线网格应有明确名称");
  // 非法列数/深度回退默认，不产生 NaN。
  const fallbackLine = finishLineStripData(gate, () => Number.NaN, 0, -1);
  assert.equal(fallbackLine.indices.length, FINISH_LINE_COLUMNS * 6);
  for (const value of fallbackLine.positions) assert.ok(Number.isFinite(value), "非法地面高度应按 0 回落");

  // 远山细分翻倍：301×65（基线 151×33），最细几何噪声波长仍 ≥4×网格间距；片元细节承担更细岩雪变化。
  assert.ok(DISTANT_RANGE.columns >= 301 && DISTANT_RANGE.rows >= 65);
  assert.ok(Math.abs(DISTANT_GRID_SPACING - 7.5) < 1e-9);
  const minWavelength = distantGeometryMinNoiseWavelength();
  assert.ok(
    minWavelength >= DISTANT_GRID_SPACING * DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR,
    `最细噪声波长 ${minWavelength} 应不低于 ${DISTANT_GRID_SPACING * DISTANT_GEOMETRY_MIN_WAVELENGTH_FACTOR}`,
  );
  // 远山去面片感：片元级多倍频 fBm + 顺坡岩雪条纹（只作用于终点段，避免起点/中段 MAE 劣化）。
  assert.ok(RIDGE_DETAIL_GLSL.includes("for (int i = 0; i < 3; i++)"), "山体细节应使用多倍频 fBm");
  assert.ok(RIDGE_DETAIL_GLSL.includes("ridgeDetailFbm"));
});

test("森林与雪面：林带沿雪道及终点连续包围，雪包幅度有界且起伏更丰富", () => {
  // 雪面宏观 Shader 增加第三层沿程/横向雪垄，打破均匀雪面。
  assert.ok(TERRAIN_MACRO_SHADER_GLSL.includes("float ripples = terrainSnowFbm"), "雪面应叠加中尺度风吹雪垄");
  const world = generateWorld(20261219);
  assert.equal(
    TREE_ZONE_COUNTS.edge + TREE_ZONE_COUNTS.near + TREE_ZONE_COUNTS.mid + TREE_ZONE_COUNTS.far,
    600,
  );
  assert.equal(world.trees.length, 600);
  const bands = { dense: 0, sparse: 0, bare: 0 };
  for (const tree of world.trees) bands[forestBandAt(tree.x, tree.z)] += 1;
  assert.ok(bands.dense > 80 && bands.sparse > 80 && bands.bare > 80, `林带差异应保留：${JSON.stringify(bands)}`);

  // 与赛道关系：雪道外近中景平均森林密度高于远端山脚。
  let nearDensity = 0;
  let nearCount = 0;
  let farDensity = 0;
  let farCount = 0;
  for (let z = 80; z <= 820; z += 20) {
    const hw = corridorHalfWidth(z);
    for (const offset of [4, 10, 16, 24]) {
      nearDensity += forestDensityAt(hw + offset, z);
      nearCount += 1;
    }
    for (const offset of [100, 120, 140]) {
      farDensity += forestDensityAt(hw + offset, z);
      farCount += 1;
    }
  }
  assert.ok(nearDensity / nearCount > farDensity / farCount, "近中景林带应比远端更密，形成包围感");

  // 连续性：基础 600 棵树保持分区布局；终点段由独立 finishForestSpecs 按固定行距 12 m 连续补种。
  const finishTrees = finishForestSpecs(world.seed);
  assert.ok(finishTrees.length >= 40, `终点段应有连续森林补种，实际 ${finishTrees.length}`);
  assert.ok(Math.min(...finishTrees.map((tree) => tree.z)) <= FINISH_Z - 50, "终点林带应覆盖终点前后段");
  assert.ok(Math.max(...finishTrees.map((tree) => tree.z)) >= FINISH_Z + 100, "终点林带应延伸至终点后方");
  for (const side of [-1, 1]) {
    const sideTrees = finishTrees.filter((tree) => Math.sign(tree.x) === side).sort((a, b) => a.z - b.z);
    assert.ok(sideTrees.length >= 10, `终点林带两侧都应种树（side=${side}）`);
    let maxGap = 0;
    for (let i = 1; i < sideTrees.length; i++) maxGap = Math.max(maxGap, sideTrees[i].z - sideTrees[i - 1].z);
    assert.ok(maxGap <= 24, `终点林带行距应连续（side=${side} gap=${maxGap}）`);
    for (const tree of sideTrees) {
      assert.ok(Math.abs(tree.x) - corridorHalfWidth(tree.z) >= 2.8 - 1e-9, "终点林带树木不得侵入雪道");
      assert.ok(tree.scale >= 1.25 - 1e-9 && tree.scale <= 2.1 + 1e-9);
    }
  }
  // 终点周围岩石/雪堆由程序化规格生成。
  const finishScenery = finishScenerySpecs(world.seed);
  assert.ok(finishScenery.rocks.length > 0, "终点周围应生成岩石");
  assert.ok(finishScenery.mounds.length > 0, "终点周围应生成雪堆");
  for (const item of [...finishScenery.rocks, ...finishScenery.mounds]) {
    assert.ok(Math.abs(item.z - FINISH_Z) <= 90, "终点景物应位于终点半径附近");
  }
  // 基础 600 棵与终点补种合计仍保持近景/远景连续林线，终点机位两侧不出现空段。
  const finishZ = new Set(finishTrees.map((tree) => Math.round(tree.z)));
  let covered = 0;
  for (let z = FINISH_Z - 50; z <= FINISH_Z + 110; z += 4) if (finishZ.has(z) || finishTrees.some((t) => Math.abs(t.z - z) <= 12)) covered += 1;
  assert.ok(covered > 25, "终点段沿程森林覆盖应连续");

  // 雪包沿程起伏幅度提升但仍受上界约束（不破坏滑雪手感）。
  const centerSamples: number[] = [];
  let maxPack = 0;
  for (let z = 100; z <= 830; z += 13) {
    centerSamples.push(snowPackHeight(0, z));
    const hw = corridorHalfWidth(z);
    for (const t of [0, 0.6, 0.95, 1.3, 2]) {
      maxPack = Math.max(maxPack, Math.abs(snowPackHeight(hw * t, z)));
    }
  }
  const centerRange = Math.max(...centerSamples) - Math.min(...centerSamples);
  assert.ok(centerRange > 0.5, `中心雪包沿程应有明显起伏：${centerRange}`);
  assert.ok(maxPack <= 0.96, `雪包/雪堆幅度应保持有界：${maxPack}`);
});

test("视觉指标脚本：空旷天空/远山边缘/雪面变化/森林连通性可命令行复现", async () => {
  const metrics = (await import(new URL("../scripts/lib/metrics.mjs", import.meta.url).href)) as {
    analyzeImage: (image: {
      width: number;
      height: number;
      channels: number;
      data: Uint8Array;
    }) => {
      emptyUpper: number;
      mountainEdge: number;
      snowStd: number;
      forestGreen: number;
      forestRowCoverage: number;
    };
    edgeEnergy: (
      image: { width: number; height: number; channels: number; data: Uint8Array },
      rect?: { x0: number; y0: number; x1: number; y1: number },
      options?: { maskRects?: { x0: number; y0: number; x1: number; y1: number }[] },
    ) => number;
    FINISH_GATE_SCREEN_MASK: { x0: number; y0: number; x1: number; y1: number };
  };
  const make = (width: number, height: number, rgb: (x: number, y: number) => [number, number, number]) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = rgb(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
    return { width, height, channels: 4, data };
  };
  const sky = make(32, 32, (_x, y) => [150, 185 + y, 220 + y / 2]);
  const textured = make(32, 32, (x) => (x % 2 === 0 ? [60, 90, 70] : [220, 235, 245]));
  assert.ok(metrics.analyzeImage(sky).emptyUpper > 0.95, "平滑天空应被识别为空旷区域");
  assert.ok(metrics.analyzeImage(textured).emptyUpper < 0.1, "纹理/林线应降低空旷天空指标");
  assert.equal(metrics.analyzeImage(textured).forestRowCoverage, 1, "整幅植被行均命中时行覆盖率应为 1");
  assert.ok(metrics.analyzeImage(textured).forestGreen > 0.1, "绿色松林像素应被计数");
  const flatSnow = make(32, 32, () => [200, 215, 230]);
  const variedSnow = make(32, 32, (x, y) => {
    const v = (x + y) % 2 === 0 ? 30 : -30;
    return [180 + v, 195 + v, 210 + v];
  });
  assert.ok(metrics.analyzeImage(variedSnow).snowStd > metrics.analyzeImage(flatSnow).snowStd * 10);
  // 已知终点门屏幕区域被几何 mask：门所在区域的强边缘不计入远山 mountainEdge。
  const gateRegion = metrics.FINISH_GATE_SCREEN_MASK;
  assert.ok(gateRegion.y0 > 0.5, "终点门屏幕遮罩应位于默认 mountainEdge 上部统计区（y≤0.5）之外，避免门边缘混入");
  // 纯几何投影校验：z830 固定机位下，低矮终点门四角投影必须完全落入已知 mask 且位于上半画面（y≤0.5）下方。
  const gateZ = FINISH_Z;
  const gateX = 0;
  const gateGround = heightAt(gateX, gateZ);
  const camZ = gateZ - 10.5;
  const camX = gateX - 1.9;
  const camY = Math.max(gateGround + 5.6 + 6 * 0.045, heightAt(camX, camZ) + 2.2);
  const cam = new THREE.PerspectiveCamera(62 + Math.min(6 / 40, 1) * 11, 1280 / 800, 0.1, 1700);
  cam.position.set(camX, camY, camZ);
  cam.lookAt(new THREE.Vector3(gateX, gateGround + 1.2, gateZ + 8 + Math.min(6 * 0.12, 5)));
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const spec = finishGateSpec();
  let gateMinX = 1;
  let gateMaxX = 0;
  let gateMinY = 1;
  let gateMaxY = 0;
  const projectGate = (x: number, y: number, z: number): void => {
    const p = new THREE.Vector3(x, y, z).project(cam);
    const sx = (p.x + 1) / 2;
    const sy = (1 - p.y) / 2;
    gateMinX = Math.min(gateMinX, sx);
    gateMaxX = Math.max(gateMaxX, sx);
    gateMinY = Math.min(gateMinY, sy);
    gateMaxY = Math.max(gateMaxY, sy);
  };
  const gateCenterGround = heightAt(0, spec.z);
  for (const side of [-1, 1]) {
    const ground = heightAt(side * spec.halfSpan, spec.z);
    projectGate(side * spec.halfSpan, ground, spec.z);
    projectGate(side * spec.halfSpan, ground + spec.poleHeight, spec.z);
    for (const y of [spec.bannerBottom, spec.bannerTop]) {
      projectGate(side * spec.halfSpan, gateCenterGround + y, spec.z);
    }
  }
  assert.ok(gateMinX >= gateRegion.x0 - 1e-3 && gateMaxX <= gateRegion.x1 + 1e-3, `门投影 x 应落入 mask：${gateMinX.toFixed(3)}–${gateMaxX.toFixed(3)}`);
  assert.ok(gateMinY >= gateRegion.y0 - 1e-3 && gateMaxY <= gateRegion.y1 + 1e-3, `门投影 y 应落入 mask：${gateMinY.toFixed(3)}–${gateMaxY.toFixed(3)}`);
  assert.ok(gateMinY > 0.5, `低矮终点门应完全位于上半画面下方：minY=${gateMinY.toFixed(3)}`);
  const gateEdges = make(64, 64, (x, y) => {
    const px = (x + 0.5) / 64;
    const py = (y + 0.5) / 64;
    const inside = px >= gateRegion.x0 && px <= gateRegion.x1 && py >= gateRegion.y0 && py <= gateRegion.y1;
    return inside ? [220, x % 2 === 0 ? 40 : 220, 60] : [180, 200, 220];
  });
  const gateRect = { x0: 0, y0: 0, x1: 1, y1: 1 };
  assert.ok(metrics.edgeEnergy(gateEdges, gateRect) < 1, "终点门屏幕区域应被 mask 掉");
  assert.ok(metrics.edgeEnergy(gateEdges, gateRect, { maskRects: [] }) > 1, "未 mask 时门边缘会拉高边缘能量");
});

test("物理手感：启用/停用 snowPackHeight 的固定输入轨迹差异在阈值内", () => {
  const legacyTerrain = (x: number, z: number): number =>
    z > 70 ? heightAt(x, z) - snowPackHeight(x, z) : heightAt(x, z);
  const currentTerrain = heightAt;
  // 出发平台仍保持平坦（shapingScale=0，雪包不影响起步），主坡内高度差有界。
  for (const z of [0, 20, 25]) {
    assert.equal(currentTerrain(0, z), legacyTerrain(0, z));
    assert.equal(currentTerrain(25, z), legacyTerrain(25, z));
  }
  let maxHeightDelta = 0;
  for (let z = 100; z <= 830; z += 17) {
    const hw = corridorHalfWidth(z);
    for (const t of [0, 0.4, 0.7, 0.95]) {
      const delta = Math.abs(currentTerrain(hw * t, z) - legacyTerrain(hw * t, z));
      maxHeightDelta = Math.max(maxHeightDelta, delta);
    }
  }
  assert.ok(maxHeightDelta <= 0.95, `主坡走廊高度差应有界：${maxHeightDelta}`);

  interface Metrics {
    drop: number;
    avgSpeed: number;
    turnRadius: number;
    points: { x: number; z: number; y: number }[];
  }
  type Profile = "slalom" | "tuck";
  const simulate = (terrain: (x: number, z: number) => number, profile: Profile): Metrics => {
    const state: SkiState = createSkiState(terrain);
    state.x = 0;
    state.z = 100;
    state.y = terrain(0, 100);
    state.vz = 14;
    state.grounded = true;
    const world = { seed: 1, trees: [], rocks: [], ramps: [] };
    const startY = state.y;
    const points: Metrics["points"] = [];
    let speedSum = 0;
    let speedCount = 0;
    let arc = 0;
    let turn = 0;
    const steps = Math.round(14 / FIXED_DT);
    for (let i = 0; i < steps; i++) {
      const t = i * FIXED_DT;
      const input: SkiInput =
        profile === "slalom"
          ? {
              edge: 0.25 * Math.sin(t * 1.15),
              weight: 0.3 * Math.sin(t * 0.63 + 0.4),
              brake: false,
              jump: false,
              tuck: false,
            }
          : {
              edge: 0.12 * Math.sin(t * 0.9 + 0.2),
              weight: 0.2 * Math.sin(t * 0.5),
              brake: false,
              jump: false,
              tuck: true,
            };
      const prevX = state.x;
      const prevZ = state.z;
      const prevHeading = state.heading;
      stepSki(state, input, FIXED_DT, { terrain, world });
      assert.ok(Number.isFinite(state.x + state.y + state.z + state.heading + state.vx + state.vz));
      arc += Math.hypot(state.x - prevX, state.z - prevZ);
      turn += Math.abs(state.heading - prevHeading);
      speedSum += horizontalSpeed(state);
      speedCount += 1;
      if (i % 60 === 0) points.push({ x: state.x, z: state.z, y: state.y });
    }
    assert.equal(state.resets, 0, `${profile} 主滑行区不应触发越界重置`);
    return {
      drop: startY - state.y,
      avgSpeed: speedSum / speedCount,
      turnRadius: arc / Math.max(turn, 1e-6),
      points,
    };
  };

  const relative = (a: number, b: number): number => Math.abs(a - b) / Math.max(1e-6, Math.abs(b));
  for (const profile of ["slalom", "tuck"] as const) {
    const baseline = simulate(legacyTerrain, profile);
    const current = simulate(currentTerrain, profile);
    assert.ok(baseline.avgSpeed > 10 && current.avgSpeed > 10, `${profile} 轨迹应处于主滑行速度区间`);
    assert.ok(current.points.length >= 20);
    assert.ok(relative(current.drop, baseline.drop) <= 0.02, `${profile} 落差偏差应≤2%：${current.drop} vs ${baseline.drop}`);
    assert.ok(
      relative(current.avgSpeed, baseline.avgSpeed) <= 0.03,
      `${profile} 平均速度偏差应≤3%：${current.avgSpeed} vs ${baseline.avgSpeed}`,
    );
    assert.ok(
      relative(current.turnRadius, baseline.turnRadius) <= 0.05,
      `${profile} 弯道半径偏差应≤5%：${current.turnRadius} vs ${baseline.turnRadius}`,
    );
    let maxDeviation = 0;
    for (let i = 0; i < current.points.length; i++) {
      const a = current.points[i];
      const b = baseline.points[i];
      maxDeviation = Math.max(maxDeviation, Math.hypot(a.x - b.x, a.z - b.z));
    }
    assert.ok(maxDeviation <= 1.0, `${profile} 轨迹点最大水平偏差应≤1.0 m：${maxDeviation}`);
  }
  assert.ok(START_Z < 100 && FINISH_Z > 800);
});
