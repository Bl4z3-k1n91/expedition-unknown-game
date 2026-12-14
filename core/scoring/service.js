export function normalizeScore(value, minimum = 0, maximum = 100) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError("Score must be numeric.");
  return Math.max(minimum, Math.min(maximum, number));
}

export function aggregateWeightedScores(scores, weights = {}) {
  let totalWeight = 0;
  let weighted = 0;
  for (const [stage, score] of Object.entries(scores)) {
    const weight = Number(weights[stage] ?? 1);
    weighted += normalizeScore(score) * weight;
    totalWeight += weight;
  }
  return totalWeight ? weighted / totalWeight : 0;
}
