import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { ContentCatalog } from '../content/registry';
import type { EffectDefinition, RaceDefinition } from '../content/schema';
import { createTestState } from '../test/fixtures';
import type { Character } from './types';
import {
  getSacrificialWishEffects,
  getSacrificialWishItems,
  getSacrificialWishState,
  grantSacrificialWish,
  isCharacterDead,
  isCharacterProgressionLocked,
  reconcileSacrificialWishes,
} from './sacrificial-wishes';

const content = loadOfficialContent();
const nephalem = content.races.get('nephalem')!;
const wishConfig = nephalem.racialMechanics!.sacrificialWishes!;
const now = 1_800_000_000_000;

function character(overrides: Partial<Character> = {}): Character {
  const source = createTestState().character!;
  return {
    ...source,
    raceId: 'nephalem',
    inventory: {},
    ...overrides,
  };
}

function makeWishes(
  source: Character = character(),
  effects = getSacrificialWishEffects(nephalem, content),
): Character {
  const initial: Character = {
    ...source,
    inventory: { 'alchemical-implant-01': wishConfig.wingCount },
  };
  return effects.slice(0, wishConfig.wingCount).reduce<Character>(
    (current, effect, index) =>
      grantSacrificialWish(
        current,
        nephalem,
        content,
        {
          effectId: effect.id,
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        now + index,
      ),
    initial,
  );
}

describe('Nephalem sacrificial wishes', () => {
  it('loads four wings, official buff wishes, and valuable unequipped objects from registries', () => {
    const hero = character({ inventory: { 'alchemical-implant-01': 1, 'iron-ore': 10 } });

    expect(getSacrificialWishState(hero, nephalem)).toMatchObject({
      wingsUsed: 0,
      wingsRemaining: 4,
      wishes: [],
      progressionLocked: false,
      dead: false,
    });
    expect(getSacrificialWishEffects(nephalem, content).map(({ id }) => id)).toContain(
      'core:attack-increase',
    );
    expect(getSacrificialWishItems(hero, nephalem, content)).toEqual([
      expect.objectContaining({ id: 'alchemical-implant-01', value: 15_000 }),
    ]);
  });

  it('consumes a valuable object, sacrifices one wing, and grants its chosen buff permanently', () => {
    const hero = character({ inventory: { 'alchemical-implant-01': 2 } });
    const next = grantSacrificialWish(
      hero,
      nephalem,
      content,
      {
        effectId: 'core:attack-increase',
        sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
      },
      now,
    );

    expect(next.inventory['alchemical-implant-01']).toBe(1);
    expect(getSacrificialWishState(next, nephalem)).toMatchObject({
      wingsUsed: 1,
      wingsRemaining: 3,
      wishes: [{ effectId: 'core:attack-increase', sacrifice: { type: 'item' } }],
    });
    expect(next.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({
        id: 'core:attack-increase',
        category: 'buff',
        potency: 1,
        counter: 0,
        persistent: true,
        source: { kind: 'race', id: 'nephalem' },
      }),
    );
  });

  it('rejects low-value, equipped, unavailable, and non-buff sacrifices without changing the character', () => {
    const hero = character({ inventory: { 'iron-ore': 2, 'alchemical-implant-01': 1 } });

    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'iron-ore' },
        },
        now,
      ),
    ).toThrow('does not meet the configured value requirement');
    expect(() =>
      grantSacrificialWish(
        { ...hero, equipment: { ...hero.equipment, primary: 'alchemical-implant-01' } },
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        now,
      ),
    ).toThrow('Equipped items cannot be sacrificed');
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'core:burn',
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        now,
      ),
    ).toThrow('not an eligible wish effect');
  });

  it('supports permanent ability and declared memory sacrifices', () => {
    const hero = character({
      abilities: ['construction:starfall'],
      nodeLibrary: {
        schemaVersion: 1,
        unlockedNodeIds: [],
        constructions: [
          {
            id: 'construction:starfall',
            graph: {
              schemaVersion: 1,
              id: 'construction:starfall',
              name: 'Starfall',
              kind: 'ability',
              rootId: 'source',
              nodes: [{ instanceId: 'source', definitionId: 'core:source', children: [] }],
              glyphIds: [],
            },
            equipped: true,
            updatedAt: now,
          },
        ],
        actionPriority: ['construction:starfall'],
      },
    });
    const abilitySacrifice = grantSacrificialWish(
      hero,
      nephalem,
      content,
      {
        effectId: 'core:attack-increase',
        sacrifice: { type: 'ability', abilityId: 'construction:starfall' },
      },
      now,
    );
    const memorySacrifice = grantSacrificialWish(
      abilitySacrifice,
      nephalem,
      content,
      {
        effectId: 'core:defense-increase',
        sacrifice: { type: 'memory', memory: 'A promessa feita na costa de Nacre' },
      },
      now + 1,
    );

    expect(abilitySacrifice.abilities).not.toContain('construction:starfall');
    expect(abilitySacrifice.nodeLibrary?.constructions).toEqual([]);
    expect(abilitySacrifice.nodeLibrary?.actionPriority).toEqual([]);
    expect(getSacrificialWishState(memorySacrifice, nephalem).wishes[1]).toMatchObject({
      sacrifice: { type: 'memory', memory: 'A promessa feita na costa de Nacre' },
    });
  });

  it('locks level and attribute progression after the fourth unique wish and starts the decay clock', () => {
    const hero = makeWishes();
    const state = getSacrificialWishState(hero, nephalem);

    expect(state).toMatchObject({
      wingsUsed: 4,
      wingsRemaining: 0,
      progressionLocked: true,
      dead: false,
      nextAttributeDecayAt: now + 3 + wishConfig.attributeDecayIntervalMs,
    });
    expect(isCharacterProgressionLocked(hero)).toBe(true);
  });

  it('preserves a saved decay clock between early wishes and rejects clock overflow on the final wish', () => {
    const existingClock = {
      ...character(),
      extensions: {
        ...character().extensions,
        sacrificialWishes: {
          wingsUsed: 1,
          wishes: [
            {
              effectId: 'core:attack-increase',
              sacrificedAt: now,
              sacrifice: { type: 'memory' as const, memory: 'First memory' },
            },
          ],
          nextAttributeDecayAt: now + 10_000,
          decayCount: 0,
        },
      },
    };
    const secondWish = grantSacrificialWish(
      existingClock,
      nephalem,
      content,
      {
        effectId: 'core:defense-increase',
        sacrifice: { type: 'memory', memory: 'Second memory' },
      },
      now + 1,
    );
    expect(getSacrificialWishState(secondWish, nephalem).nextAttributeDecayAt).toBe(now + 10_000);

    const finalWishPending = {
      ...character(),
      extensions: {
        ...character().extensions,
        sacrificialWishes: { wingsUsed: 3, wishes: [], decayCount: 0 },
      },
    };
    expect(() =>
      grantSacrificialWish(
        finalWishPending,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: 'Fourth memory' },
        },
        Number.MAX_SAFE_INTEGER,
      ),
    ).toThrow('Next attribute decay time exceeds the safe integer range.');
  });

  it('reconciles irreversible attribute loss across offline intervals only once', () => {
    const hero = makeWishes(
      character({
        attributes: {
          physical: {
            vigor: 100,
            resistance: 100,
            speed: 100,
            dexterity: 100,
            precision: 100,
            strength: 100,
          },
          energetic: {},
        },
      }),
    );
    const firstReconcile = reconcileSacrificialWishes(
      hero,
      nephalem,
      now + 3 + wishConfig.attributeDecayIntervalMs * 2,
    );
    const repeatedReconcile = reconcileSacrificialWishes(
      firstReconcile,
      nephalem,
      now + 3 + wishConfig.attributeDecayIntervalMs * 2,
    );

    expect(firstReconcile.attributes.physical).toEqual({
      vigor: 81,
      resistance: 81,
      speed: 81,
      dexterity: 81,
      precision: 81,
      strength: 81,
    });
    expect(getSacrificialWishState(firstReconcile, nephalem).decayCount).toBe(2);
    expect(repeatedReconcile).toBe(firstReconcile);
  });

  it('marks death when an attribute reaches zero and stops further decay', () => {
    const hero = makeWishes(
      character({
        attributes: {
          physical: {
            vigor: 1,
            resistance: 100,
            speed: 100,
            dexterity: 100,
            precision: 100,
            strength: 100,
          },
          energetic: {},
        },
      }),
    );
    const dead = reconcileSacrificialWishes(
      hero,
      nephalem,
      now + 3 + wishConfig.attributeDecayIntervalMs,
    );

    expect(isCharacterDead(dead)).toBe(true);
    expect(dead.extensions.combatHp).toBe(0);
    expect(reconcileSacrificialWishes(dead, nephalem, now + 30 * 86_400_000)).toBe(dead);
  });

  it('ignores other races and rejects use after death, lock, or exhausted wings', () => {
    const hero = makeWishes();
    const nonNephalem = { ...character(), raceId: 'human' };

    expect(reconcileSacrificialWishes(nonNephalem, nephalem, now)).toBe(nonNephalem);
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        now,
      ),
    ).toThrow('All sacrificial wishes have already been made');
    expect(() =>
      grantSacrificialWish(
        { ...hero, extensions: { ...hero.extensions, characterDead: true } },
        nephalem,
        content,
        {
          effectId: 'core:lethality',
          sacrifice: { type: 'memory', memory: 'Uma infância inteira' },
        },
        now,
      ),
    ).toThrow('A dead character cannot make a wish');
  });

  it('handles absent mechanics, malformed saved state, unknown records, and invalid timestamps', () => {
    const withoutWishes: RaceDefinition = {
      ...nephalem,
      racialMechanics: { ...nephalem.racialMechanics!, sacrificialWishes: undefined },
    };
    const hero = character({
      extensions: {
        sacrificialWishes: {
          wingsUsed: 'invalid',
          wishes: [
            null,
            { effectId: 1, sacrificedAt: now, sacrifice: { type: 'memory', memory: 'x' } },
            { effectId: 'bad-time', sacrificedAt: -1, sacrifice: { type: 'memory', memory: 'x' } },
            { effectId: 'bad-cost', sacrificedAt: now, sacrifice: { type: 'unknown' } },
            {
              effectId: 'core:attack-increase',
              sacrificedAt: now,
              sacrifice: { type: 'memory', memory: 'A memory' },
            },
          ],
          nextAttributeDecayAt: -1,
          decayCount: -1,
          deadAt: -1,
        },
      },
    });

    expect(getSacrificialWishEffects(withoutWishes, content)).toEqual([]);
    expect(getSacrificialWishItems(hero, withoutWishes, content)).toEqual([]);
    expect(getSacrificialWishState(hero, withoutWishes)).toMatchObject({
      wingsUsed: 1,
      wingsRemaining: 0,
      wishes: [{ effectId: 'core:attack-increase' }],
      decayCount: 0,
      progressionLocked: true,
      dead: false,
    });
    expect(isCharacterProgressionLocked(character())).toBe(false);
    expect(isCharacterDead(hero)).toBe(false);
    expect(() =>
      grantSacrificialWish(
        character(),
        withoutWishes,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: 'Anything' },
        },
        now,
      ),
    ).toThrow('has no sacrificial wish mechanic');
    expect(() =>
      grantSacrificialWish(
        character(),
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: 'Anything' },
        },
        -1,
      ),
    ).toThrow('Wish time must be a valid non-negative epoch');
    expect(() =>
      grantSacrificialWish(
        { ...character(), raceId: 'human' },
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: 'Anything' },
        },
        now,
      ),
    ).toThrow('A character can only make their own race wish');
  });

  it('normalizes missing wish arrays and invalid sacrifice records and sorts equal-valued items by ID', () => {
    const malformed = character();
    malformed.extensions.sacrificialWishes = {
      wingsUsed: 2,
      wishes: [
        { effectId: 'bad-cost', sacrificedAt: now, sacrifice: null },
        { effectId: 'core:attack-increase', sacrificedAt: now, sacrifice: { type: 'unknown' } },
      ],
      nextAttributeDecayAt: -1,
      decayCount: -1,
    };
    expect(getSacrificialWishState(malformed, nephalem)).toMatchObject({
      wingsUsed: 2,
      wishes: [],
      decayCount: 0,
    });
    const noWishArray = character();
    noWishArray.extensions.sacrificialWishes = { wingsUsed: 3, wishes: 'invalid' };
    expect(getSacrificialWishState(noWishArray, nephalem)).toMatchObject({
      wingsUsed: 3,
      wishes: [],
    });

    const first = content.items.get('alchemical-implant-01')!;
    const second = { ...content.items.get('alchemical-implant-02')!, name: first.name };
    const sortableContent = {
      ...content,
      items: new Map(content.items).set(second.id, second),
      shops: new Map(
        [...content.shops].map(([id, shop]) => [
          id,
          {
            ...shop,
            entries: shop.entries.map((entry) =>
              ['alchemical-implant-01', 'alchemical-implant-02'].includes(entry.itemId)
                ? { ...entry, price: 15_000, currency: wishConfig.itemValueCurrency }
                : entry,
            ),
          },
        ]),
      ),
    };
    const hero = character({
      inventory: { 'alchemical-implant-02': 1, 'alchemical-implant-01': 1 },
    });
    expect(
      getSacrificialWishItems(hero, nephalem, sortableContent).map(({ value }) => value),
    ).toEqual([15_000, 15_000]);
    const sameNameBuff = {
      ...content.effects.get('core:attack-increase')!,
      id: 'test:attack-increase-copy',
    };
    const duplicateNameEffects = {
      ...content,
      effects: new Map(content.effects).set(sameNameBuff.id, sameNameBuff),
    };
    expect(
      getSacrificialWishEffects(nephalem, duplicateNameEffects)
        .filter(({ name }) => name === sameNameBuff.name)
        .map(({ id }) => id),
    ).toEqual(['core:attack-increase', 'test:attack-increase-copy']);
  });

  it('requires an executable buff and rejects buffs already active permanently', () => {
    const hero = character();
    const attackBuff = content.effects.get('core:attack-increase')!;
    const malformedBuff = {
      ...attackBuff,
      id: 'test:buff-without-operations',
      payload: { ...attackBuff.payload, mechanics: {} },
    };
    const nonBuff = {
      ...attackBuff,
      id: 'test:non-buff',
      payload: { ...attackBuff.payload, family: 'debuff' },
    };
    const alteredContent = {
      ...content,
      effects: new Map<string, EffectDefinition>([
        [malformedBuff.id, malformedBuff],
        [nonBuff.id, nonBuff],
      ]),
    } as ContentCatalog;

    expect(getSacrificialWishEffects(nephalem, alteredContent)).toEqual([]);
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'missing:effect',
          sacrifice: { type: 'memory', memory: 'A source' },
        },
        now,
      ),
    ).toThrow('not an eligible wish effect');
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        alteredContent,
        {
          effectId: malformedBuff.id,
          sacrifice: { type: 'memory', memory: 'A source' },
        },
        now,
      ),
    ).toThrow('not an eligible wish effect');

    const noFamily: EffectDefinition = {
      ...attackBuff,
      id: 'test:buff-without-family',
      payload: { ...attackBuff.payload },
    };
    delete noFamily.payload.family;
    const noFamilyRace: RaceDefinition = {
      ...nephalem,
      racialMechanics: {
        ...nephalem.racialMechanics!,
        sacrificialWishes: { ...wishConfig, effectFamilies: [''] },
      },
    };
    const noFamilyContent = {
      ...content,
      effects: new Map(content.effects).set(noFamily.id, noFamily),
    };
    const fallbackEffect = grantSacrificialWish(
      { ...hero, raceId: noFamilyRace.id },
      noFamilyRace,
      noFamilyContent,
      { effectId: noFamily.id, sacrifice: { type: 'memory', memory: 'A family name' } },
      now,
    ).extensions.persistentCombatEffects;
    expect(fallbackEffect).toContainEqual(
      expect.objectContaining({ id: noFamily.id, category: 'buff' }),
    );
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        alteredContent,
        {
          effectId: nonBuff.id,
          sacrifice: { type: 'memory', memory: 'A source' },
        },
        now,
      ),
    ).toThrow('not an eligible wish effect');

    const active = {
      ...hero,
      extensions: {
        ...hero.extensions,
        persistentCombatEffects: [
          { id: 'core:attack-increase', category: 'buff', persistent: true },
        ],
      },
    };
    expect(() =>
      grantSacrificialWish(
        active,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: 'A source' },
        },
        now,
      ),
    ).toThrow('already active permanently');
    const alreadyGranted = {
      ...hero,
      extensions: {
        ...hero.extensions,
        sacrificialWishes: {
          wingsUsed: 1,
          wishes: [
            {
              effectId: 'core:attack-increase',
              sacrificedAt: now,
              sacrifice: { type: 'memory' as const, memory: 'A source' },
            },
          ],
          decayCount: 0,
        },
      },
    };
    expect(() =>
      grantSacrificialWish(
        alreadyGranted,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: 'Another source' },
        },
        now + 1,
      ),
    ).toThrow('already been granted by a wish.');
  });

  it('requires a known item or ability and rejects empty or reused memories', () => {
    const hero = character();
    const unowned = { ...hero, inventory: { 'alchemical-implant-01': 0 } };
    expect(() =>
      grantSacrificialWish(
        unowned,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        now,
      ),
    ).toThrow('Sacrificial item is not in inventory');
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
        },
        now,
      ),
    ).toThrow('Sacrificial item is not in inventory');
    expect(() =>
      grantSacrificialWish(
        { ...hero, inventory: { 'removed-item': 1 } },
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'removed-item' },
        },
        now,
      ),
    ).toThrow('Sacrificial item is not in inventory');
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'ability', abilityId: 'unknown:ability' },
        },
        now,
      ),
    ).toThrow('Sacrificial ability is not known');
    expect(() =>
      grantSacrificialWish(
        hero,
        nephalem,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'memory', memory: '   ' },
        },
        now,
      ),
    ).toThrow('A sacrificed memory must be named');

    const recorded = grantSacrificialWish(
      hero,
      nephalem,
      content,
      {
        effectId: 'core:attack-increase',
        sacrifice: { type: 'memory', memory: 'The first sunrise' },
      },
      now,
    );
    expect(() =>
      grantSacrificialWish(
        recorded,
        nephalem,
        content,
        {
          effectId: 'core:defense-increase',
          sacrifice: { type: 'memory', memory: '  THE FIRST SUNRISE  ' },
        },
        now + 1,
      ),
    ).toThrow('This memory has already been sacrificed');

    const abilityWithoutNodeLibrary = {
      ...hero,
      abilities: ['ability:unmapped'],
      nodeLibrary: undefined,
    };
    const removedAbility = grantSacrificialWish(
      abilityWithoutNodeLibrary,
      nephalem,
      content,
      {
        effectId: 'core:attack-increase',
        sacrifice: { type: 'ability', abilityId: 'ability:unmapped' },
      },
      now,
    );
    expect(removedAbility.abilities).toEqual([]);
  });

  it('filters market objects by ownership, equipment, price, and currency', () => {
    const hero = character({
      inventory: {
        'alchemical-implant-01': 1,
        'alchemical-implant-02': 1,
        'iron-ore': 100,
        'wild-herb': 1,
        'missing-item': 1,
        'alchemical-implant-03': 1,
      },
    });
    const equipped = {
      ...hero,
      equipment: { ...hero.equipment, primary: 'alchemical-implant-01' },
    };
    const result = getSacrificialWishItems(equipped, nephalem, content);

    expect(result).toEqual([
      expect.objectContaining({ id: 'alchemical-implant-02', value: 15_000 }),
      expect.objectContaining({ id: 'alchemical-implant-03', value: 12_000 }),
    ]);
    expect(getSacrificialWishItems({ ...hero, raceId: 'human' }, nephalem, content)).toEqual([]);

    const noCurrencyRace: RaceDefinition = {
      ...nephalem,
      racialMechanics: {
        ...nephalem.racialMechanics!,
        sacrificialWishes: { ...wishConfig, itemValueCurrency: '' },
      },
    };
    expect(() =>
      grantSacrificialWish(
        hero,
        noCurrencyRace,
        content,
        {
          effectId: 'core:attack-increase',
          sacrifice: { type: 'item', itemId: 'alchemical-implant-02' },
        },
        now,
      ),
    ).toThrow('does not meet the configured value requirement');
  });

  it('initializes a missing offline clock, waits until it is due, and clamps saved HP', () => {
    const hero = character({
      attributes: {
        physical: {
          vigor: 100,
          resistance: 100,
          speed: 100,
          dexterity: 100,
          precision: 100,
          strength: 100,
        },
        energetic: {},
      },
      extensions: {
        progressionLocked: true,
        combatHp: 999,
        sacrificialWishes: { wingsUsed: 4, wishes: [], decayCount: 0 },
      },
    });
    const initialized = reconcileSacrificialWishes(hero, nephalem, now);

    expect(getSacrificialWishState(initialized, nephalem).nextAttributeDecayAt).toBe(
      now + wishConfig.attributeDecayIntervalMs,
    );
    expect(reconcileSacrificialWishes(initialized, nephalem, now)).toBe(initialized);
    const decayed = reconcileSacrificialWishes(
      initialized,
      nephalem,
      now + wishConfig.attributeDecayIntervalMs,
    );
    expect(decayed.attributes.physical.vigor).toBe(90);
    expect(decayed.extensions.combatHp).toBe(450);

    const staleSavedDeath = {
      ...hero,
      extensions: {
        ...hero.extensions,
        sacrificialWishes: {
          wingsUsed: 4,
          wishes: [],
          decayCount: 0,
          deadAt: now,
        },
      },
    };
    expect(isCharacterDead(staleSavedDeath)).toBe(true);
    expect(reconcileSacrificialWishes(staleSavedDeath, nephalem, now)).toBe(staleSavedDeath);

    const missingTimer = {
      ...hero,
      extensions: {
        ...hero.extensions,
        sacrificialWishes: { wingsUsed: 4, wishes: [], decayCount: 0 },
      },
    };
    expect(() =>
      reconcileSacrificialWishes(missingTimer, nephalem, Number.MAX_SAFE_INTEGER),
    ).toThrow('Next attribute decay time exceeds the safe integer range.');
  });

  it('rejects invalid offline attribute values, counters, and clock overflow', () => {
    const withDueClock = (base: Character, decayCount = 0) => ({
      ...base,
      extensions: {
        ...base.extensions,
        progressionLocked: true,
        sacrificialWishes: {
          wingsUsed: 4,
          wishes: [],
          nextAttributeDecayAt: now,
          decayCount,
        },
      },
    });
    expect(() =>
      reconcileSacrificialWishes(
        withDueClock({
          ...character(),
          attributes: {
            ...character().attributes,
            physical: { ...character().attributes.physical, speed: Number.NaN },
          },
        }),
        nephalem,
        now,
      ),
    ).toThrow('Attribute value is invalid for sacrificial decay: speed');
    expect(() =>
      reconcileSacrificialWishes(withDueClock(character(), Number.MAX_SAFE_INTEGER), nephalem, now),
    ).toThrow('Sacrificial attribute decay count exceeds the safe integer range.');

    const oneMillisecondRace: RaceDefinition = {
      ...nephalem,
      racialMechanics: {
        ...nephalem.racialMechanics!,
        sacrificialWishes: { ...wishConfig, attributeDecayIntervalMs: 1 },
      },
    };
    const overflowClock = {
      ...withDueClock(character()),
      extensions: {
        ...character().extensions,
        progressionLocked: true,
        sacrificialWishes: {
          wingsUsed: 4,
          wishes: [],
          nextAttributeDecayAt: Number.MAX_SAFE_INTEGER,
          decayCount: 0,
        },
      },
    };
    expect(() =>
      reconcileSacrificialWishes(overflowClock, oneMillisecondRace, Number.MAX_SAFE_INTEGER),
    ).toThrow('Next attribute decay time exceeds the safe integer range');
  });
});
