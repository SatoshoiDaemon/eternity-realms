import { SVG } from '@svgdotjs/svg.js';
import { createSeededRandom } from './random';
import type { SemanticPalette } from './palette';
import type { VisualAssetDefinition } from '../content/visual-schema';

function roleColor(role: string, palette: SemanticPalette): string {
  const candidate = (palette as unknown as Record<string, string>)[role];
  return candidate ?? palette.gold;
}

/** Builds crisp, deterministic 48px heraldic sprites from the content motif vocabulary. */
export function createSpriteMarkup(asset: VisualAssetDefinition, palette: SemanticPalette): string {
  const random = createSeededRandom(`${asset.id}:${asset.seedOffset}`);
  const ink = palette.text;
  const accent = roleColor(asset.paletteRole, palette);
  const muted = palette.wood;
  const draw = SVG().size(48, 48).viewbox(0, 0, 48, 48);
  const layer = draw.group();
  const line = { color: ink, width: 2, linecap: 'square' as const, linejoin: 'miter' as const };
  const poly = (points: number[][], fill: string) =>
    layer
      .polygon(points.map((point) => point.join(',')).join(' '))
      .fill(fill)
      .stroke(line);
  const rect = (x: number, y: number, width: number, height: number, fill: string) =>
    layer.rect(width, height).move(x, y).fill(fill).stroke(line);
  const stroke = (d: string, color = ink, width = 2) =>
    layer.path(d).fill('none').stroke({ color, width, linecap: 'square', linejoin: 'miter' });

  layer
    .rect(44, 44)
    .move(2, 2)
    .fill('none')
    .stroke({ color: `${accent}`, width: 1 });
  switch (asset.motif) {
    case 'sword':
      poly(
        [
          [25, 5],
          [31, 20],
          [27, 29],
          [22, 28],
          [18, 20],
        ],
        '#D9D6BA',
      );
      rect(14, 27, 20, 4, accent);
      rect(23, 31, 4, 9, muted);
      rect(19, 39, 12, 3, '#493B2D');
      break;
    case 'shield':
      poly(
        [
          [9, 9],
          [39, 9],
          [37, 29],
          [24, 41],
          [11, 29],
        ],
        accent,
      );
      poly(
        [
          [24, 14],
          [33, 14],
          [31, 28],
          [24, 34],
        ],
        '#A7A278',
      );
      rect(22, 10, 4, 26, '#E4C879');
      break;
    case 'bow':
      stroke('M29 7 L36 10 L39 18 L39 30 L36 38 L29 41 M31 9 L17 24 L31 39', accent, 3);
      rect(16, 22, 21, 2, '#EADDB8');
      break;
    case 'crystal':
      poly(
        [
          [24, 5],
          [35, 18],
          [31, 36],
          [23, 42],
          [14, 29],
          [13, 17],
        ],
        accent,
      );
      poly(
        [
          [24, 5],
          [24, 39],
          [14, 29],
          [13, 17],
        ],
        '#D9E1B3',
      );
      stroke('M24 6 L24 39 M14 18 L34 18', '#F6E7B4', 1);
      break;
    case 'herb':
    case 'leaf-star':
    case 'corner-leaf':
      stroke('M24 40 L24 15 M24 27 L13 18 M24 31 L36 21', muted, 2);
      poly(
        [
          [24, 18],
          [16, 7],
          [11, 11],
          [15, 20],
        ],
        accent,
      );
      poly(
        [
          [25, 25],
          [34, 12],
          [40, 17],
          [33, 27],
        ],
        '#9BA96B',
      );
      poly(
        [
          [22, 34],
          [14, 25],
          [8, 30],
          [15, 38],
        ],
        '#758753',
      );
      if (asset.motif === 'leaf-star')
        poly(
          [
            [24, 5],
            [27, 18],
            [40, 19],
            [29, 26],
            [32, 39],
            [24, 31],
            [15, 39],
            [18, 26],
            [7, 19],
            [21, 18],
          ],
          accent,
        );
      break;
    case 'coin':
      layer.circle(30).center(24, 24).fill(accent).stroke(line);
      layer.circle(22).center(24, 24).fill('none').stroke({ color: '#F2DFB3', width: 1 });
      stroke('M24 14 L24 34 M29 18 L20 18 L19 23 L28 25 L28 30 L19 30', '#59452C', 2);
      break;
    case 'ranger':
    case 'warden':
    case 'smith':
      layer.circle(11).center(24, 12).fill('#D6B88B').stroke(line);
      poly(
        [
          [15, 21],
          [32, 21],
          [37, 38],
          [11, 38],
        ],
        asset.motif === 'warden' ? '#66764E' : muted,
      );
      poly(
        [
          [13, 22],
          [24, 18],
          [35, 22],
          [32, 28],
          [24, 26],
          [16, 29],
        ],
        accent,
      );
      rect(18, 38, 5, 6, '#4A4637');
      rect(26, 38, 5, 6, '#4A4637');
      if (asset.motif === 'ranger') stroke('M35 18 Q43 29 35 40 M37 19 L37 39', '#D6AB55', 2);
      if (asset.motif === 'smith') rect(34, 23, 5, 12, '#82906D');
      break;
    case 'stag':
      poly(
        [
          [12, 25],
          [18, 19],
          [33, 19],
          [38, 25],
          [34, 33],
          [18, 33],
        ],
        '#9C895C',
      );
      rect(18, 31, 3, 10, '#453F34');
      rect(31, 31, 3, 10, '#453F34');
      stroke('M19 20 L15 12 L9 10 M15 13 L15 7 M31 20 L36 12 L42 10 M36 13 L36 7', accent, 2);
      layer.circle(2).center(35, 23).fill(ink);
      break;
    case 'wyvern':
      poly(
        [
          [8, 25],
          [20, 18],
          [23, 10],
          [31, 17],
          [42, 13],
          [35, 24],
          [41, 33],
          [28, 30],
          [20, 39],
          [18, 29],
        ],
        accent,
      );
      poly(
        [
          [21, 20],
          [10, 12],
          [13, 27],
        ],
        '#DFC77F',
      );
      poly(
        [
          [29, 20],
          [39, 9],
          [35, 25],
        ],
        '#DFC77F',
      );
      rect(31, 22, 3, 2, '#F2DFB3');
      break;
    case 'golem':
      poly(
        [
          [13, 17],
          [19, 9],
          [29, 10],
          [36, 18],
          [34, 34],
          [27, 41],
          [14, 35],
        ],
        '#687454',
      );
      rect(15, 18, 5, 5, '#D6AB55');
      rect(28, 18, 5, 5, '#D6AB55');
      stroke('M19 29 L24 33 L30 28 M20 13 L24 9 L28 13', '#A7A176', 2);
      break;
    case 'ember':
      poly(
        [
          [24, 5],
          [32, 18],
          [34, 27],
          [29, 37],
          [22, 42],
          [14, 35],
          [13, 26],
          [18, 20],
          [18, 12],
        ],
        '#E57842',
      );
      poly(
        [
          [24, 18],
          [29, 27],
          [26, 34],
          [21, 37],
          [18, 31],
          [20, 24],
        ],
        '#FFE29C',
      );
      break;
    case 'river':
      poly(
        [
          [24, 6],
          [31, 18],
          [34, 26],
          [29, 36],
          [24, 41],
          [18, 36],
          [14, 27],
          [18, 18],
        ],
        '#83B5A5',
      );
      stroke('M16 26 Q21 21 26 26 T35 26 M17 32 Q22 27 27 32 T33 32', '#E0E6B9', 1.5);
      break;
    case 'rune-ring':
      layer.circle(29).center(24, 24).fill('none').stroke({ color: accent, width: 3 });
      layer.circle(19).center(24, 24).fill('none').stroke({ color: '#9BA96B', width: 1 });
      stroke('M24 11 L24 20 L31 24 L24 28 L24 37 M15 24 L20 24 M28 24 L33 24', '#F2DFB3', 2);
      break;
    case 'impact':
      poly(
        [
          [24, 3],
          [28, 17],
          [42, 9],
          [34, 22],
          [46, 26],
          [32, 29],
          [39, 42],
          [26, 34],
          [21, 47],
          [19, 32],
          [5, 38],
          [15, 26],
          [4, 19],
          [19, 20],
        ],
        '#E88957',
      );
      rect(22, 21, 5, 8, '#FFE4A3');
      break;
    case 'healing':
      layer.circle(28).center(24, 24).fill('none').stroke({ color: '#AAC87A', width: 4 });
      rect(21, 12, 6, 24, '#F1E7B7');
      rect(12, 21, 24, 6, '#F1E7B7');
      break;
    case 'keep':
      rect(11, 17, 26, 25, muted);
      rect(8, 13, 8, 29, accent);
      rect(19, 8, 10, 34, '#A98A55');
      rect(32, 13, 8, 29, accent);
      poly(
        [
          [8, 13],
          [12, 6],
          [16, 13],
        ],
        '#68764D',
      );
      poly(
        [
          [19, 8],
          [24, 2],
          [29, 8],
        ],
        '#68764D',
      );
      poly(
        [
          [32, 13],
          [36, 6],
          [40, 13],
        ],
        '#68764D',
      );
      rect(21, 32, 6, 10, '#443A31');
      break;
    case 'waystone':
      poly(
        [
          [12, 39],
          [14, 12],
          [19, 7],
          [29, 8],
          [34, 13],
          [36, 39],
        ],
        '#8F8762',
      );
      stroke('M24 13 L24 30 L29 34 M18 22 L30 22 M16 37 L33 37', accent, 2);
      break;
    case 'forge':
      rect(10, 19, 28, 22, '#7E6144');
      poly(
        [
          [8, 20],
          [17, 9],
          [32, 9],
          [40, 20],
        ],
        '#45523D',
      );
      rect(17, 25, 14, 16, '#352E28');
      rect(20, 28, 8, 8, '#DC7840');
      stroke('M23 8 L23 3 L28 3 L28 8', '#B6A77C', 2);
      break;
    case 'pine':
      rect(22, 31, 5, 12, muted);
      poly(
        [
          [24, 4],
          [34, 20],
          [29, 20],
          [38, 31],
          [10, 31],
          [19, 20],
          [14, 20],
        ],
        '#466042',
      );
      rect(17, 18, 14, 2, '#7B8A59');
      rect(14, 28, 20, 2, '#7B8A59');
      break;
    case 'waterfall':
      poly(
        [
          [11, 7],
          [37, 7],
          [32, 18],
          [30, 37],
          [24, 42],
          [18, 36],
          [17, 18],
        ],
        '#77A79A',
      );
      rect(8, 7, 32, 5, '#7C7959');
      rect(17, 13, 3, 20, '#D4D7A7');
      rect(26, 15, 2, 17, '#D4D7A7');
      break;
    case 'ruin-stone':
      poly(
        [
          [8, 35],
          [10, 19],
          [16, 19],
          [18, 10],
          [29, 12],
          [31, 22],
          [39, 23],
          [40, 37],
        ],
        '#7C8064',
      );
      stroke('M13 22 L20 23 M26 16 L28 24 M19 31 L35 30', '#A39A70', 2);
      break;
    case 'crest':
      poly(
        [
          [9, 8],
          [39, 8],
          [36, 31],
          [24, 42],
          [12, 31],
        ],
        accent,
      );
      poly(
        [
          [24, 14],
          [29, 23],
          [36, 24],
          [30, 29],
          [32, 36],
          [24, 32],
          [17, 36],
          [19, 29],
          [13, 24],
          [21, 23],
        ],
        '#596B45',
      );
      break;
    case 'compass':
      layer.circle(30).center(24, 24).fill('none').stroke({ color: accent, width: 1.5 });
      poly(
        [
          [24, 5],
          [28, 22],
          [43, 24],
          [28, 27],
          [24, 43],
          [20, 27],
          [5, 24],
          [20, 21],
        ],
        '#E5D29B',
      );
      poly(
        [
          [24, 8],
          [27, 23],
          [24, 24],
        ],
        accent,
      );
      poly(
        [
          [24, 40],
          [21, 25],
          [24, 24],
        ],
        '#60724D',
      );
      break;
    case 'horizon-rune':
      stroke(
        'M8 34 L40 34 M11 28 L18 28 L18 18 L24 18 L24 28 L31 28 L31 12 L37 12 M12 38 L36 38',
        accent,
        2,
      );
      break;
    case 'gold-line':
      stroke('M8 38 L8 14 L14 14 L14 33 L34 33 L34 38 Z M10 20 L19 20 M18 25 L28 25', accent, 2);
      break;
    case 'oak-rosette':
      layer.circle(8).center(24, 24).fill(accent).stroke(line);
      for (let petal = 0; petal < 8; petal += 1) {
        const angle = (petal / 8) * Math.PI * 2;
        const x = 24 + Math.cos(angle) * 13;
        const y = 24 + Math.sin(angle) * 13;
        const rotation = (petal * Math.PI) / 4;
        const points = [
          [-3.5, -3.5],
          [3.5, -3.5],
          [3.5, 3.5],
          [-3.5, 3.5],
        ].map(([px, py]) => [
          x + px! * Math.cos(rotation) - py! * Math.sin(rotation),
          y + px! * Math.sin(rotation) + py! * Math.cos(rotation),
        ]);
        layer
          .polygon(points.map((point) => point.join(',')).join(' '))
          .fill(petal % 2 ? '#7B8A59' : accent)
          .stroke({ color: ink, width: 1 });
      }
      break;
    default:
      poly(
        [
          [24, 6],
          [39, 24],
          [24, 42],
          [9, 24],
        ],
        accent,
      );
      rect(21, 21, 6, 6, palette.canvas);
  }
  // Add a small seed-derived glint so variants remain reproducible and recognizable.
  const glintX = 8 + random.int(0, 32);
  const glintY = 8 + random.int(0, 32);
  layer.rect(2, 2).move(glintX, glintY).fill('#F5E7BD').opacity(0.72);
  return draw.svg();
}

export function encodeSvg(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
