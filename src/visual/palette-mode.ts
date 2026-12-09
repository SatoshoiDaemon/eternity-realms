import type { PaletteMode } from './palette';

export function subscribeSystemPaletteMode(onChange: () => void): () => void {
  const media = globalThis.matchMedia?.('(prefers-color-scheme: light)');
  if (!media) return () => undefined;
  media.addEventListener?.('change', onChange);
  return () => media.removeEventListener?.('change', onChange);
}

export function getSystemPaletteMode(): PaletteMode {
  return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function getServerPaletteMode(): PaletteMode {
  return 'dark';
}
