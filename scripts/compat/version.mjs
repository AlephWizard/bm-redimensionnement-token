function parseMajorFromVersionString(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const match = raw.match(/^(\d+)/);
  if (!match) return NaN;
  const major = Number(match[1]);
  return Number.isFinite(major) ? major : NaN;
}

export function getFoundryGeneration() {
  const releaseGeneration = Number(globalThis.game?.release?.generation ?? NaN);
  if (Number.isFinite(releaseGeneration) && releaseGeneration > 0) {
    return Math.floor(releaseGeneration);
  }

  const candidates = [
    globalThis.game?.version,
    globalThis.game?.data?.version,
    globalThis.game?.release?.version
  ];

  for (const candidate of candidates) {
    const major = parseMajorFromVersionString(candidate);
    if (Number.isFinite(major) && major > 0) {
      return major;
    }
  }

  return 0;
}

export function isV10Plus() {
  return getFoundryGeneration() >= 10;
}

export function isV11Plus() {
  return getFoundryGeneration() >= 11;
}

export function isV12Plus() {
  return getFoundryGeneration() >= 12;
}

export function isV13Plus() {
  return getFoundryGeneration() >= 13;
}

export function isV14Plus() {
  return getFoundryGeneration() >= 14;
}
