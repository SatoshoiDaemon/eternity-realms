export function resolveSceneSurfaces(
  host: HTMLDivElement | null,
  canvas: HTMLCanvasElement | null,
): { host: HTMLDivElement; canvas: HTMLCanvasElement } | null {
  if (!host || !canvas) return null;
  return { host, canvas };
}

export function startSceneRenderer(
  host: HTMLDivElement | null,
  canvas: HTMLCanvasElement | null,
  setup: (host: HTMLDivElement, canvas: HTMLCanvasElement) => void | (() => void),
): void | (() => void) {
  const surfaces = resolveSceneSurfaces(host, canvas);
  if (!surfaces) return;
  return setup(surfaces.host, surfaces.canvas);
}
