import { Xoshiro128 } from '@thi.ng/random';

export function hashSeed(seed: string | number): number {
  const source = String(seed);
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export interface SeededRandom {
  float(): number;
  int(min: number, maxExclusive: number): number;
  range(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
}

export function createSeededRandom(seed: string | number): SeededRandom {
  const hash = hashSeed(seed);
  const source = new Xoshiro128([
    hash,
    hash ^ 0x9e3779b9,
    Math.imul(hash, 0x85ebca6b) >>> 0,
    Math.imul(hash ^ 0xc2b2ae35, 0x27d4eb2f) >>> 0,
  ]);
  return {
    float: () => source.float(),
    int: (min, maxExclusive) => {
      if (!Number.isInteger(min) || !Number.isInteger(maxExclusive) || maxExclusive <= min) {
        throw new RangeError('A faixa inteira do gerador precisa ser válida.');
      }
      return min + Math.floor(source.float() * (maxExclusive - min));
    },
    range: (min, max) => min + source.float() * (max - min),
    chance: (probability) => source.float() < Math.min(1, Math.max(0, probability)),
    pick: <T>(items: readonly T[]) => {
      if (!items.length) throw new RangeError('Não é possível sortear de uma coleção vazia.');
      return items[Math.floor(source.float() * items.length)]!;
    },
  };
}
