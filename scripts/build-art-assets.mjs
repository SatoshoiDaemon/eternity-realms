import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { optimize } from 'svgo';

const CREST_SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 32 32"><rect x="1" y="1" width="30" height="30" fill="#242b26"/><path d="M5 5h22l-2 16-9 7-9-7z" fill="#3f5140" stroke="#d6ab55" stroke-width="1.5"/><path d="m16 8 2.5 6 5 .4-4 3.1 1.4 5-4.9-2.8-4.8 2.8 1.2-5-3.7-3.1 5-.4z" fill="#f2dfb3"/><path d="M16 3v5M7 23l4-2m14 0 2 3" fill="none" stroke="#d6ab55" stroke-width="1"/></svg>`;

export function optimizeProceduralCrest() {
  return optimize(CREST_SOURCE, { multipass: true, js2svg: { pretty: false } }).data;
}

export async function buildVisualArtifacts(outputDirectory = path.resolve('public/realms')) {
  const outputPath = path.join(outputDirectory, 'crest.svg');
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(outputPath, optimizeProceduralCrest(), 'utf8');
  return outputPath;
}
