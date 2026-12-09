import { describe, expect, it } from 'vitest';
import { createSeededRandom, hashSeed } from './random';

describe('seeded procedural random', () => {
  it('replays a seed consistently and accepts numeric seeds', () => {
    expect(hashSeed('frontier')).toBe(hashSeed('frontier'));
    const first = createSeededRandom('frontier');
    const replay = createSeededRandom('frontier');
    expect(Array.from({ length: 8 }, () => first.float())).toEqual(
      Array.from({ length: 8 }, () => replay.float()),
    );
    expect(createSeededRandom(42).float()).toBe(createSeededRandom('42').float());
  });

  it('provides bounded integers, ranges, probabilities, and selections', () => {
    const random = createSeededRandom('controls');
    expect(random.int(2, 4)).toBeGreaterThanOrEqual(2);
    expect(random.int(2, 4)).toBeLessThan(4);
    expect(random.range(-3, 7)).toBeGreaterThanOrEqual(-3);
    expect(random.range(-3, 7)).toBeLessThan(7);
    expect(random.chance(-1)).toBe(false);
    expect(random.chance(2)).toBe(true);
    expect(random.pick(['oak', 'sage'] as const)).toMatch(/oak|sage/);
  });

  it('rejects impossible requests instead of hiding generator errors', () => {
    const random = createSeededRandom('invalid');
    expect(() => random.int(2.5, 5)).toThrow(RangeError);
    expect(() => random.int(4, 4)).toThrow(RangeError);
    expect(() => random.pick([])).toThrow(RangeError);
  });
});
