import type { SemanticPalette } from './palette';
import { GOLDEN_FRONTIER } from './palette';
import type { GeneratedScene, Point, TerrainBuilding, TerrainTree } from './types';

function path(ctx: CanvasRenderingContext2D, points: Point[]): void {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.closePath();
}

function drawSky(ctx: CanvasRenderingContext2D, scene: GeneratedScene) {
  const { width, height, timeOfDay } = scene;
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.62);
  const colors =
    timeOfDay === 'night'
      ? ['#192B34', '#344B4B', '#66704D']
      : timeOfDay === 'sunset'
        ? ['#8D6150', '#CA9460', '#E6BC76']
        : ['#527B78', '#A5BE9B', '#E8D59B'];
  sky.addColorStop(0, colors[0]!);
  sky.addColorStop(0.63, colors[1]!);
  sky.addColorStop(1, colors[2]!);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  const sunX = width * (timeOfDay === 'sunset' ? 0.73 : 0.22);
  const sunY = height * (timeOfDay === 'night' ? 0.16 : 0.2);
  const sunColor = timeOfDay === 'night' ? '#E5E4C6' : '#FFE4A1';
  ctx.fillStyle = timeOfDay === 'night' ? 'rgba(231,231,206,.14)' : 'rgba(255,230,169,.18)';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 35, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = sunColor;
  ctx.fillRect(Math.round(sunX - 9), Math.round(sunY - 9), 18, 18);
  ctx.fillStyle = 'rgba(255,245,202,.7)';
  ctx.fillRect(Math.round(sunX - 5), Math.round(sunY - 5), 10, 10);
}

function drawMountain(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  index: number,
  palette: SemanticPalette,
) {
  path(ctx, points);
  ctx.fillStyle = index % 2 === 0 ? '#536754' : '#66775F';
  ctx.fill();
  if (points.length > 3) {
    const peak = points.reduce((best, point) => (point.y < best.y ? point : best), points[0]!);
    ctx.beginPath();
    ctx.moveTo(peak.x, peak.y);
    ctx.lineTo(peak.x - 19, peak.y + 27);
    ctx.lineTo(peak.x - 4, peak.y + 22);
    ctx.lineTo(peak.x + 4, peak.y + 29);
    ctx.lineTo(peak.x + 17, peak.y + 25);
    ctx.closePath();
    ctx.fillStyle = palette.canvas === GOLDEN_FRONTIER.forestCharcoal ? '#9CA483' : '#EEE0B9';
    ctx.fill();
  }
}

function drawTree(ctx: CanvasRenderingContext2D, tree: TerrainTree, scene: GeneratedScene) {
  const x = Math.round(tree.x);
  const y = Math.round(tree.y);
  const scale = tree.size / 24;
  const trunk = Math.max(2, Math.round(4 * scale));
  ctx.fillStyle = '#765336';
  ctx.fillRect(x - trunk / 2, y - 6 * scale, trunk, 9 * scale);
  const leaf = tree.species === 'deadwood' ? '#7A7557' : tree.depth > 0.72 ? '#354C38' : '#506548';
  ctx.fillStyle = leaf;
  if (tree.species === 'pine') {
    ctx.fillRect(x - 3 * scale, y - 24 * scale, 6 * scale, 6 * scale);
    ctx.fillRect(x - 7 * scale, y - 18 * scale, 14 * scale, 6 * scale);
    ctx.fillRect(x - 10 * scale, y - 12 * scale, 20 * scale, 7 * scale);
  } else {
    ctx.fillRect(x - 7 * scale, y - 22 * scale, 14 * scale, 8 * scale);
    ctx.fillRect(x - 11 * scale, y - 17 * scale, 22 * scale, 9 * scale);
    ctx.fillRect(x - 8 * scale, y - 10 * scale, 16 * scale, 7 * scale);
  }
  if (tree.depth > 0.75 && scene.timeOfDay !== 'night') {
    ctx.fillStyle = tree.species === 'pine' ? '#718153' : '#8C9863';
    ctx.fillRect(x - 4 * scale, y - 17 * scale, 3 * scale, 2 * scale);
  }
}

function drawBuilding(ctx: CanvasRenderingContext2D, building: TerrainBuilding, index: number) {
  const x = Math.round(building.x);
  const y = Math.round(building.y);
  const w = Math.round(building.width);
  const h = Math.round(building.height);
  const stone = building.style === 'ruin' ? '#626D56' : '#936B40';
  ctx.fillStyle = '#493E32';
  ctx.fillRect(x - w / 2 + 3, y - h + 4, w, h);
  ctx.fillStyle = stone;
  ctx.fillRect(x - w / 2, y - h, w, h);
  ctx.fillStyle = building.style === 'ruin' ? '#7E8064' : '#B38B52';
  ctx.fillRect(x - w / 2, y - h, w, 4);
  ctx.fillRect(x - w / 2, y - h, 4, h);
  if (building.style === 'keep' || building.style === 'watchtower') {
    const roofY = y - h - 13;
    ctx.fillStyle = '#4C533D';
    ctx.fillRect(x - w / 2 - 4, roofY + 7, w + 8, 6);
    ctx.beginPath();
    ctx.moveTo(x - w / 2 - 2, roofY + 7);
    ctx.lineTo(x, roofY - 4);
    ctx.lineTo(x + w / 2 + 2, roofY + 7);
    ctx.closePath();
    ctx.fill();
  }
  const windowColor = index % 2 ? '#F2C66E' : '#E8D49B';
  ctx.fillStyle = windowColor;
  for (let column = 0; column < Math.max(1, Math.floor(w / 16)); column += 1) {
    ctx.fillRect(x - w / 2 + 7 + column * 13, y - h + 14, 4, 7);
  }
  ctx.fillStyle = '#302D27';
  ctx.fillRect(x - 4, y - 14, 8, 14);
  ctx.fillStyle = '#C6A260';
  ctx.fillRect(x - w / 2 - 2, y - h + 2, w + 4, 2);
}

function drawGround(
  ctx: CanvasRenderingContext2D,
  scene: GeneratedScene,
  palette: SemanticPalette,
) {
  const { width, height } = scene;
  const groundTop = height * 0.56;
  const ground = ctx.createLinearGradient(0, groundTop, 0, height);
  ground.addColorStop(0, '#64754D');
  ground.addColorStop(0.45, '#4D6345');
  ground.addColorStop(1, '#344B3B');
  ctx.fillStyle = ground;
  ctx.fillRect(0, groundTop, width, height - groundTop);
  for (const tile of scene.tiles) {
    const x = tile.x * 16;
    const y = tile.y * 16;
    const tint = tile.detail % 3;
    if (tile.kind === 'water') {
      ctx.fillStyle = tint === 0 ? '#659A92' : '#7BB1A4';
      ctx.fillRect(x, y, 16, 16);
      ctx.fillStyle = '#C6D5A0';
      if (tile.detail % 2 === 0) ctx.fillRect(x + 3, y + 4, 6, 1);
      continue;
    }
    if (tile.kind === 'path' || tile.kind === 'sand') {
      ctx.fillStyle = tint === 0 ? '#92774F' : '#A88A5A';
      ctx.fillRect(x, y, 16, 16);
      ctx.fillStyle = '#C0A170';
      ctx.fillRect(x + ((tile.detail * 3) % 12), y + 4, 3, 2);
      continue;
    }
    if (tile.kind === 'stone') {
      ctx.fillStyle = '#626D5C';
      ctx.fillRect(x, y, 16, 16);
      ctx.fillStyle = '#899079';
      ctx.fillRect(x + 2, y + 2, 5, 2);
      continue;
    }
    ctx.fillStyle = tile.kind === 'moss' ? '#6C8052' : tint === 0 ? '#64774A' : '#596E48';
    ctx.fillRect(x, y, 16, 16);
    if (tile.detail % 2 === 0) {
      ctx.fillStyle = tile.kind === 'moss' ? '#91A064' : '#8B975C';
      ctx.fillRect(x + 3 + (tile.detail % 6), y + 3 + ((tile.detail * 2) % 7), 2, 2);
    }
  }
  ctx.fillStyle = palette.wood;
  ctx.fillRect(0, height - 5, width, 5);
}

function drawForegroundDetails(ctx: CanvasRenderingContext2D, scene: GeneratedScene) {
  const { width, height } = scene;
  if (scene.biome === 'riverlands' || scene.biome === 'frontier') {
    ctx.fillStyle = '#79AFA1';
    ctx.fillRect(Math.round(width * 0.46), Math.round(height * 0.57), 7, Math.round(height * 0.29));
    ctx.fillStyle = '#B9CE9D';
    ctx.fillRect(
      Math.round(width * 0.475),
      Math.round(height * 0.57),
      2,
      Math.round(height * 0.28),
    );
    for (let ledge = 0; ledge < 4; ledge += 1) {
      const y = Math.round(height * (0.57 + ledge * 0.07));
      ctx.fillStyle = '#91A06C';
      ctx.fillRect(Math.round(width * 0.435), y, 14, 3);
      ctx.fillRect(Math.round(width * 0.48), y + 11, 16, 3);
    }
  }
  if (scene.biome === 'ruins') {
    ctx.fillStyle = '#73785E';
    ctx.fillRect(width * 0.08, height * 0.67, 6, height * 0.13);
    ctx.fillRect(width * 0.24, height * 0.64, 6, height * 0.16);
    ctx.fillRect(width * 0.08, height * 0.67, width * 0.16, 4);
    ctx.fillStyle = '#A79568';
    ctx.fillRect(width * 0.11, height * 0.7, 2, 14);
    ctx.fillRect(width * 0.21, height * 0.7, 2, 12);
  }
  ctx.fillStyle = '#D7B15A';
  const flowers = [0.12, 0.29, 0.72, 0.86];
  for (let index = 0; index < flowers.length; index += 1) {
    const x = Math.round(width * flowers[index]!);
    const y = Math.round(height * (0.86 + (index % 2) * 0.045));
    ctx.fillRect(x, y, 2, 2);
    ctx.fillStyle = '#B5B77A';
    ctx.fillRect(x, y + 2, 1, 4);
    ctx.fillStyle = '#D7B15A';
  }
}

export function drawSceneToCanvas(
  canvas: HTMLCanvasElement,
  scene: GeneratedScene,
  palette: SemanticPalette,
): void {
  canvas.width = scene.width;
  canvas.height = scene.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponível para renderizar o diorama.');
  ctx.imageSmoothingEnabled = false;
  drawSky(ctx, scene);
  scene.shapes
    .filter((shape) => shape.role === 'mountain')
    .forEach((shape, index) => {
      drawMountain(ctx, shape.points, index, palette);
    });
  scene.shapes
    .filter((shape) => shape.role === 'hill')
    .forEach((shape, index) => {
      path(ctx, shape.points);
      ctx.fillStyle = ['#72825B', '#61764E', '#4D6848'][index % 3]!;
      ctx.fill();
    });
  drawGround(ctx, scene, palette);
  scene.trees.forEach((tree) => drawTree(ctx, tree, scene));
  scene.buildings.forEach((building, index) => drawBuilding(ctx, building, index));
  drawForegroundDetails(ctx, scene);
  ctx.fillStyle = 'rgba(242,223,179,.2)';
  ctx.fillRect(0, 0, scene.width, 2);
}

export function drawParticleOverlay(
  ctx: CanvasRenderingContext2D,
  scene: GeneratedScene,
  elapsedMs: number,
  intensity = 1,
  motion: 'full' | 'reduced' = 'full',
): void {
  const opacity = Math.max(0, Math.min(1, intensity * (motion === 'reduced' ? 0.45 : 1)));
  for (const [index, particle] of scene.particles.entries()) {
    if (motion === 'reduced' && index % 3 !== 0) continue;
    const y =
      motion === 'reduced'
        ? particle.y
        : (particle.y + elapsedMs * particle.speed * 0.025) % scene.height;
    const sway =
      motion === 'reduced'
        ? 0
        : Math.sin(elapsedMs * 0.001 + particle.phase) * (particle.kind === 'leaf' ? 8 : 2);
    const x = particle.x + sway;
    ctx.fillStyle =
      particle.kind === 'ember'
        ? `rgba(239,175,83,${opacity})`
        : particle.kind === 'snow'
          ? `rgba(242,239,211,${opacity})`
          : particle.kind === 'water-glint'
            ? `rgba(215,234,183,${opacity})`
            : `rgba(224,200,126,${opacity * 0.7})`;
    const size = Math.max(1, Math.round(particle.size));
    ctx.fillRect(Math.round(x), Math.round(y), size, size);
  }
}
