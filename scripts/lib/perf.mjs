export function benchVariantName({ width = 1280, height = 800, gpu = false } = {}) {
  const parts = [];
  if (gpu) parts.push("gpu");
  if (Math.round(width) !== 1280 || Math.round(height) !== 800) {
    parts.push(`${Math.round(width)}x${Math.round(height)}`);
  }
  return parts.join("-");
}

export function benchOutputRelativePath(quality, { width = 1280, height = 800, gpu = false, out = null } = {}) {
  if (typeof out === "string" && out.trim() !== "") return out.trim();
  const variant = benchVariantName({ width, height, gpu });
  return variant ? `baselines/${quality}/${variant}/bench.json` : `baselines/${quality}/bench.json`;
}
