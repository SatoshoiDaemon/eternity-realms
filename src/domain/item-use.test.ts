import { describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createTestState } from '../test/fixtures';
import type { ContentCatalog } from '../content/registry';
import type { ItemDefinition, RaceDefinition } from '../content/schema';
import { consumeItem, digestOrganicMaterial } from './item-use';
import { getRacialNeedPenalties } from './racial-needs';
import { getPersistentCombatEffects } from './persistent-combat-effects';

const content = loadOfficialContent();

describe('consumable items', () => {
  it('prevents dead characters from using consumables', () => {
    const state = createTestState();
    state.character!.extensions.characterDead = true;
    state.character!.inventory['healing-potion'] = 1;

    expect(() => consumeItem(state, content, 'healing-potion', 'use:dead:1', 123)).toThrow(
      'A dead character cannot use items.',
    );
  });

  it('uses a healing potion, records its event, and remains idempotent after save reload', () => {
    const state = createTestState();
    state.character!.inventory['healing-potion'] = 1;
    state.character!.extensions.combatHp = 1;
    const used = consumeItem(state, content, 'healing-potion', 'use:healing:1', 123);
    expect(used.character?.inventory['healing-potion']).toBe(0);
    expect(used.character?.extensions.combatHp).toBe(5);
    expect(used.events).toMatchObject([
      { type: 'item.consumed', itemId: 'healing-potion', quantity: 1, occurredAt: 123 },
      { type: 'resource.restored', resource: 'hp', amount: 4, occurredAt: 123 },
    ]);
    const reopened = JSON.parse(JSON.stringify(used));
    expect(consumeItem(reopened, content, 'healing-potion', 'use:healing:1', 456)).toEqual(
      reopened,
    );
  });

  it('applies Mutant slow healing to out-of-combat healing consumables', () => {
    const state = createTestState();
    state.character!.raceId = 'mutant';
    state.character!.attributes.physical.vigor = 40;
    state.character!.extensions.combatHp = 100;
    state.character!.inventory['healing-potion'] = 1;

    const used = consumeItem(state, content, 'healing-potion', 'use:mutant:slow-healing', 123);

    expect(used.character?.extensions.combatHp).toBe(125);
  });

  it('uses normal healing when a modded race leaves Rejeição Celular unspecified', () => {
    const state = createTestState();
    const raceId = 'mod:unspecified-healing';
    const human = content.races.get('human')!;
    const customRace = structuredClone(human) as unknown as RaceDefinition;
    customRace.id = raceId;
    delete (customRace.racialMechanics as unknown as Record<string, unknown>)
      .outOfCombatHealingMultiplier;
    const customContent = {
      ...content,
      races: new Map(content.races).set(raceId, customRace),
    };
    state.character!.raceId = raceId;
    state.character!.attributes.physical.vigor = 40;
    state.character!.extensions.combatHp = 100;
    state.character!.inventory['healing-potion'] = 1;

    const used = consumeItem(state, customContent, 'healing-potion', 'use:mod:healing-rate', 123);

    expect(used.character?.extensions.combatHp).toBe(150);
  });

  it('restores Mana within the reserve derived from the Mana attribute', () => {
    const state = createTestState();
    state.character!.attributes.energetic.mana = 5;
    state.character!.energy.reserves.mana = 40;
    state.character!.inventory['mana-potion'] = 1;
    const used = consumeItem(state, content, 'mana-potion', 'use:mana:1', 123);
    expect(used.character?.energy.reserves.mana).toBe(50);
    expect(used.events.at(-1)).toMatchObject({
      type: 'resource.restored',
      resource: 'mana',
      amount: 10,
    });
  });

  it('turns Yordle purple food into a persisted Blessing that expires at UTC day end', () => {
    const state = createTestState();
    const usedAt = Date.UTC(2026, 11, 7, 10);
    state.character!.raceId = 'yordle';
    state.character!.inventory['yordle-purple-food'] = 1;

    const used = consumeItem(state, content, 'yordle-purple-food', 'use:yordle:food', usedAt);

    expect(used.character?.inventory['yordle-purple-food']).toBe(0);
    expect(used.character?.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({
        id: 'core:blessing',
        category: 'buff',
        potency: 1,
        persistent: true,
        expiresAtWorldTime: Date.UTC(2026, 11, 8),
        source: { kind: 'item', id: 'yordle-purple-food' },
      }),
    );
    expect(used.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'status.applied', statusId: 'core:blessing' }),
      ]),
    );
    const reopened = JSON.parse(JSON.stringify(used));
    expect(getPersistentCombatEffects(reopened.character, usedAt)).toContainEqual(
      expect.objectContaining({
        id: 'core:blessing',
        expiresAtWorldTime: Date.UTC(2026, 11, 8),
      }),
    );
  });

  it('keeps the stronger existing status when a weaker consumable status is applied', () => {
    const state = createTestState();
    const usedAt = Date.UTC(2026, 11, 7, 10);
    state.character!.inventory['yordle-purple-food'] = 1;
    state.character!.extensions.persistentCombatEffects = [
      { id: 'core:poison', category: 'dot', potency: 1, counter: 1, persistent: true },
      {
        id: 'core:blessing',
        category: 'buff',
        potency: 3,
        counter: 1,
        persistent: true,
        expiresAtWorldTime: Date.UTC(2026, 11, 9),
      },
    ];

    const used = consumeItem(state, content, 'yordle-purple-food', 'use:yordle:stronger', usedAt);

    expect(used.character?.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({
        id: 'core:blessing',
        potency: 3,
        expiresAtWorldTime: Date.UTC(2026, 11, 9),
      }),
    );
  });

  it('defaults zero status potency to one and replaces an expired saved status', () => {
    const state = createTestState();
    const usedAt = Date.UTC(2026, 11, 7, 10);
    const originalItem = content.items.get('yordle-purple-food')!;
    const zeroPotencyItem = {
      ...originalItem,
      id: 'test:zero-potency-food',
      consumable: { ...originalItem.consumable!, potency: 0 },
    } as ItemDefinition;
    const customContent = {
      ...content,
      items: new Map(content.items).set(zeroPotencyItem.id, zeroPotencyItem),
    };
    state.character!.inventory[zeroPotencyItem.id] = 1;
    state.character!.extensions.persistentCombatEffects = [
      { id: 'core:poison', category: 'dot', potency: 1, counter: 1, persistent: true },
      {
        id: 'core:blessing',
        category: 'buff',
        potency: 9,
        counter: 1,
        persistent: true,
        expiresAtWorldTime: usedAt,
      },
    ];

    const used = consumeItem(
      state,
      customContent,
      zeroPotencyItem.id,
      'use:yordle:zero-potency',
      usedAt,
    );

    expect(getPersistentCombatEffects(used.character!, usedAt)).toContainEqual(
      expect.objectContaining({
        id: 'core:blessing',
        potency: 1,
        expiresAtWorldTime: Date.UTC(2026, 11, 8),
      }),
    );
    expect(getPersistentCombatEffects(state.character!, usedAt)).toEqual([
      expect.objectContaining({ id: 'core:poison' }),
    ]);

    const zeroExistingState = createTestState();
    zeroExistingState.character!.inventory['yordle-purple-food'] = 1;
    zeroExistingState.character!.extensions.persistentCombatEffects = [
      {
        id: 'core:blessing',
        category: 'buff',
        potency: 0,
        counter: 1,
        persistent: true,
        expiresAtWorldTime: Date.UTC(2026, 11, 9),
      },
    ];
    const zeroExisting = consumeItem(
      zeroExistingState,
      content,
      'yordle-purple-food',
      'use:yordle:existing-zero',
      usedAt,
    );
    expect(zeroExisting.character?.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 1 }),
    );

    const nonArrayState = createTestState();
    nonArrayState.character!.inventory['yordle-purple-food'] = 1;
    nonArrayState.character!.extensions.persistentCombatEffects = 'legacy payload';
    const nonArray = consumeItem(
      nonArrayState,
      content,
      'yordle-purple-food',
      'use:yordle:non-array',
      usedAt,
    );
    expect(nonArray.character?.extensions.persistentCombatEffects).toEqual([
      expect.objectContaining({ id: 'core:blessing', potency: 1 }),
    ]);

    const noDeclaredPotencyItem = {
      ...originalItem,
      id: 'test:implicit-potency-food',
      consumable: {
        effect: 'grant-status' as const,
        statusId: 'core:blessing',
        duration: 'until-day-end' as const,
      },
    } as ItemDefinition;
    const noDeclaredPotencyContent = {
      ...content,
      items: new Map(content.items).set(noDeclaredPotencyItem.id, noDeclaredPotencyItem),
    };
    const noDeclaredPotencyState = createTestState();
    noDeclaredPotencyState.character!.inventory[noDeclaredPotencyItem.id] = 1;
    const noDeclaredPotency = consumeItem(
      noDeclaredPotencyState,
      noDeclaredPotencyContent,
      noDeclaredPotencyItem.id,
      'use:yordle:implicit-potency',
      usedAt,
    );
    expect(noDeclaredPotency.character?.extensions.persistentCombatEffects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 1 }),
    );
  });

  it('rejects consumables that refer to missing or non-status effects', () => {
    const state = createTestState();
    const originalItem = content.items.get('yordle-purple-food')!;
    const missingStatusItem = {
      ...originalItem,
      id: 'test:missing-status-food',
      consumable: { ...originalItem.consumable!, statusId: 'test:missing-status' },
    } as ItemDefinition;
    const missingStatusContent = {
      ...content,
      items: new Map(content.items).set(missingStatusItem.id, missingStatusItem),
    };
    state.character!.inventory[missingStatusItem.id] = 1;
    expect(() =>
      consumeItem(state, missingStatusContent, missingStatusItem.id, 'use:missing-status', 123),
    ).toThrow('Unknown status effect: test:missing-status.');

    const wrongSystemStatus = {
      ...content.effects.get('core:blessing')!,
      payload: { ...content.effects.get('core:blessing')!.payload, system: 'equipment' },
    };
    const wrongSystemContent = {
      ...content,
      effects: new Map(content.effects).set('core:blessing', wrongSystemStatus),
    };
    state.character!.inventory['yordle-purple-food'] = 1;
    expect(() =>
      consumeItem(state, wrongSystemContent, 'yordle-purple-food', 'use:wrong-system', 123),
    ).toThrow('Consumable references a non-status effect: core:blessing.');

    const familylessStatus = {
      ...content.effects.get('core:blessing')!,
      payload: { ...content.effects.get('core:blessing')!.payload, family: '' },
    };
    const familylessContent = {
      ...content,
      effects: new Map(content.effects).set('core:blessing', familylessStatus),
    };
    expect(() =>
      consumeItem(state, familylessContent, 'yordle-purple-food', 'use:familyless', 123),
    ).toThrow('Consumable references a non-status effect: core:blessing.');
  });

  it('feeds a Vampire, restores suppressed racial powers, and records the need event', () => {
    const state = createTestState();
    state.character!.raceId = 'vampire';
    state.character!.inventory['blood-vial'] = 1;
    state.character!.extensions.racialNeeds = {
      blood: { fedAt: 0, observedAt: 6 * 86_400_000, missedIntervals: 6 },
    };
    const vampire = content.races.get('vampire')!;
    expect(getRacialNeedPenalties(state.character!, vampire).suppressedPowerIds).not.toHaveLength(
      0,
    );

    const fed = consumeItem(state, content, 'blood-vial', 'use:blood:vampire', 6 * 86_400_000);

    expect(fed.character?.inventory['blood-vial']).toBe(0);
    expect(getRacialNeedPenalties(fed.character!, vampire)).toEqual({
      suppressedPowerIds: [],
      attributeMultiplier: 1,
    });
    expect(fed.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'item.consumed', itemId: 'blood-vial' }),
        expect.objectContaining({ type: 'racial.need.satisfied', needId: 'blood' }),
      ]),
    );
  });

  it('lets a Mutant treat persistent poison and bleeding after combat', () => {
    const state = createTestState();
    state.character!.raceId = 'mutant';
    state.character!.inventory['mutant-postcombat-treatment'] = 1;
    state.character!.extensions.persistentCombatEffects = [
      { id: 'core:poison', category: 'dot', potency: 3, counter: 0, persistent: true },
      { id: 'core:bleeding', category: 'dot', potency: 2, counter: 0, persistent: true },
      { id: 'core:fragile', category: 'debuff', potency: 1, counter: 2, persistent: true },
      null,
      'legacy status payload',
      {},
    ];

    const treated = consumeItem(
      state,
      content,
      'mutant-postcombat-treatment',
      'use:mutant:treatment',
      456,
    );

    expect(treated.character?.inventory['mutant-postcombat-treatment']).toBe(0);
    expect(treated.character?.extensions.persistentCombatEffects).toEqual([
      expect.objectContaining({ id: 'core:fragile', potency: 1 }),
      null,
      'legacy status payload',
      {},
    ]);
    expect(treated.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'status.removed', statusId: 'core:poison' }),
        expect.objectContaining({ type: 'status.removed', statusId: 'core:bleeding' }),
      ]),
    );
    const reopened = JSON.parse(JSON.stringify(treated));
    expect(
      consumeItem(reopened, content, 'mutant-postcombat-treatment', 'use:mutant:treatment', 789),
    ).toEqual(reopened);
  });

  it('does not consume post-combat treatment if no configured persistent status is active', () => {
    const state = createTestState();
    state.character!.inventory['mutant-postcombat-treatment'] = 1;
    state.character!.extensions.persistentCombatEffects = [
      { id: 'core:fragile', category: 'debuff', potency: 1, counter: 2, persistent: true },
    ];

    expect(() =>
      consumeItem(state, content, 'mutant-postcombat-treatment', 'use:mutant:no-condition', 456),
    ).toThrow('No matching persistent status to remove.');
    expect(state.character?.inventory['mutant-postcombat-treatment']).toBe(1);
  });

  it('does not let another race consume blood as a racial need', () => {
    const state = createTestState();
    state.character!.inventory['blood-vial'] = 1;

    expect(() => consumeItem(state, content, 'blood-vial', 'use:blood:human', 123)).toThrow(
      'Unknown racial need: blood.',
    );
    expect(state.character!.inventory['blood-vial']).toBe(1);
  });

  it('reports a missing race definition for a racial consumable', () => {
    const state = createTestState();
    state.character!.raceId = 'vampire';
    state.character!.inventory['blood-vial'] = 1;
    const missingRace = { ...content, races: new Map(content.races) };
    missingRace.races.delete('vampire');

    expect(() =>
      consumeItem(state, missingRace, 'blood-vial', 'use:blood:missing-race', 123),
    ).toThrow('Unknown character race: vampire.');
  });

  it('applies the catalytic heart potency to consumed positive effects', () => {
    const state = createTestState();
    state.character!.attributes.energetic.mana = 5;
    state.character!.energy.reserves.mana = 0;
    state.character!.inventory['mana-potion'] = 1;
    state.character!.extensions.installedImplants = ['implant-09'];
    const used = consumeItem(state, content, 'mana-potion', 'use:catalytic:1', 123);
    expect(used.character?.energy.reserves.mana).toBe(45);
    expect(used.events.at(-1)).toMatchObject({
      type: 'resource.restored',
      resource: 'mana',
      amount: 45,
    });
  });

  it('applies the alchemy potency milestones to healing and resource consumables', () => {
    const healing = createTestState();
    healing.character!.attributes.physical.vigor = 20;
    healing.character!.extensions.combatHp = 1;
    healing.character!.inventory['healing-potion'] = 1;
    healing.character!.skills['alchemy-skill'] = { level: 5, experience: 0, extensions: {} };
    const healed = consumeItem(healing, content, 'healing-potion', 'use:alchemy:heal', 123);
    expect(healed.character?.extensions.combatHp).toBe(56);
    expect(healed.events.at(-1)).toMatchObject({ type: 'resource.restored', amount: 55 });

    const mana = createTestState();
    mana.character!.attributes.energetic.mana = 8;
    mana.character!.energy.reserves.mana = 0;
    mana.character!.inventory['mana-potion'] = 1;
    mana.character!.skills['alchemy-skill'] = { level: 10, experience: 0, extensions: {} };
    mana.character!.extensions.installedImplants = ['implant-09'];
    const restored = consumeItem(mana, content, 'mana-potion', 'use:alchemy:mana', 123);
    expect(restored.character?.energy.reserves.mana).toBe(58);
    expect(restored.events.at(-1)).toMatchObject({ type: 'resource.restored', amount: 58 });
  });

  it('rejects invalid, absent, unusable, or full resources without consuming the item', () => {
    const state = createTestState();
    state.character!.inventory['healing-potion'] = 1;
    state.character!.inventory['mana-potion'] = 1;
    expect(() => consumeItem(state, content, 'healing-potion', 'full', 123)).toThrow(
      'Character has no missing HP.',
    );
    expect(() => consumeItem(state, content, 'mana-potion', 'empty', 123)).toThrow(
      'Character has no mana capacity.',
    );
    expect(() => consumeItem(state, content, 'iron-ore', 'ore', 123)).toThrow(
      'Item cannot be consumed: iron-ore.',
    );
    expect(() => consumeItem(state, content, 'missing', 'unknown', 123)).toThrow(
      'Unknown item: missing.',
    );
    expect(() => consumeItem(state, content, 'healing-potion', '', 123)).toThrow(
      'Item use id cannot be empty.',
    );
    expect(() => consumeItem(state, content, 'healing-potion', 'invalid-time', -1)).toThrow(
      'Item use time must be a valid non-negative epoch timestamp.',
    );
    const noCharacter = { ...state, character: null };
    expect(() => consumeItem(noCharacter, content, 'healing-potion', 'no-character', 123)).toThrow(
      'A character is required to use items.',
    );
    const noPotion = {
      ...state,
      character: {
        ...state.character!,
        inventory: { ...state.character!.inventory, 'healing-potion': 0 },
      },
    };
    expect(() => consumeItem(noPotion, content, 'healing-potion', 'not-owned', 123)).toThrow(
      'Item is not in inventory: healing-potion.',
    );
  });

  it('covers save compatibility, journal idempotency, and malformed item or HP state', () => {
    const state = createTestState();
    expect(() => consumeItem(state, content, 'healing-potion', 'fractional-time', 8.5)).toThrow(
      'Item use time must be a valid non-negative epoch timestamp.',
    );
    expect(() =>
      consumeItem(state, content, 'healing-potion', 'invalid-date-range', 8_640_000_000_000_001),
    ).toThrow('Item use time must be a valid non-negative epoch timestamp.');
    const prepared = {
      ...state,
      character: {
        ...state.character!,
        inventory: { 'healing-potion': 1 },
        extensions: { combatHp: 1 },
      },
    };
    expect(() => consumeItem(prepared, content, 'healing-potion', ' ', 123)).toThrow(
      'Item use id cannot be empty.',
    );
    const duplicate = { ...prepared, processedEventIds: ['same:item.consumed'] };
    expect(consumeItem(duplicate, content, 'healing-potion', 'same', 123)).toBe(duplicate);
    const journalDuplicate = {
      ...prepared,
      processedEventIds: [],
      events: [
        {
          id: 'journal:item.consumed',
          type: 'item.consumed',
          occurredAt: 0,
          itemId: 'healing-potion',
          quantity: 1,
        },
      ],
    } as never;
    expect(consumeItem(journalDuplicate, content, 'healing-potion', 'journal', 123)).toBe(
      journalDuplicate,
    );
    expect(() =>
      consumeItem({ ...prepared, character: null }, content, 'healing-potion', 'no-char', 123),
    ).toThrow('A character is required to use items.');
    expect(() =>
      consumeItem(prepared, content, 'healing-potion', 'bad-quantity', 123),
    ).not.toThrow();
    const invalidQuantity = {
      ...prepared,
      character: { ...prepared.character!, inventory: { 'healing-potion': Number.NaN } },
    };
    expect(() =>
      consumeItem(invalidQuantity, content, 'healing-potion', 'bad-quantity', 123),
    ).toThrow('Item is not in inventory: healing-potion.');
    expect(() =>
      consumeItem(
        { ...prepared, character: { ...prepared.character!, inventory: {} } },
        content,
        'healing-potion',
        'missing-quantity',
        123,
      ),
    ).toThrow('Item is not in inventory: healing-potion.');
    for (const extensions of [{ combatHp: -1 }, { combatHp: 31 }, { combatHp: Number.NaN }]) {
      expect(() =>
        consumeItem(
          { ...prepared, character: { ...prepared.character!, extensions } },
          content,
          'healing-potion',
          'bad-hp',
          123,
        ),
      ).toThrow('Character HP state is invalid.');
    }
    const fullByDefault = { ...prepared, character: { ...prepared.character!, extensions: {} } };
    expect(() => consumeItem(fullByDefault, content, 'healing-potion', 'legacy-hp', 123)).toThrow(
      'Character has no missing HP.',
    );
  });

  it('restores Aura and custom resources from saved capacity and rejects invalid resource state', () => {
    const state = createTestState();
    state.character!.attributes.energetic.chi = 50;
    state.character!.energy.reserves.aura = 0;
    state.character!.inventory['aura-tonic'] = 1;
    const aura = consumeItem(state, content, 'aura-tonic', 'use:aura', 123);
    expect(aura.character?.energy.reserves.aura).toBe(30);

    const focusPotion: ItemDefinition = {
      ...content.items.get('mana-potion')!,
      id: 'test:focus-potion',
      consumable: { effect: 'restore-resource', resource: 'focus', amount: 7 },
    };
    const items = new Map(content.items).set(focusPotion.id, focusPotion);
    const customContent = { ...content, items } as ContentCatalog;
    const custom = {
      ...createTestState(),
      character: {
        ...createTestState().character!,
        inventory: { 'test:focus-potion': 1 },
        energy: { affinity: 'mana', reserves: { focus: 2 } },
        extensions: { resourceMaxima: { focus: 10 } },
      },
    };
    expect(
      consumeItem(custom, customContent, focusPotion.id, 'use:focus', 123).character?.energy
        .reserves.focus,
    ).toBe(9);
    const invalidMax = {
      ...custom,
      character: { ...custom.character!, extensions: { resourceMaxima: { focus: -1 } } },
    };
    expect(() => consumeItem(invalidMax, customContent, focusPotion.id, 'bad-max', 123)).toThrow(
      'Character has no focus capacity.',
    );
    for (const current of [-1, 11, Number.NaN]) {
      const invalidCurrent = {
        ...custom,
        character: {
          ...custom.character!,
          energy: { affinity: 'mana', reserves: { focus: current } },
        },
      };
      expect(() =>
        consumeItem(invalidCurrent, customContent, focusPotion.id, 'bad-current', 123),
      ).toThrow('Character focus state is invalid.');
    }
    const full = {
      ...custom,
      character: { ...custom.character!, energy: { affinity: 'mana', reserves: { focus: 10 } } },
    };
    expect(() => consumeItem(full, customContent, focusPotion.id, 'full-focus', 123)).toThrow(
      'Character has no missing focus.',
    );
    const missingMaxima = { ...custom, character: { ...custom.character!, extensions: {} } };
    expect(() =>
      consumeItem(missingMaxima, customContent, focusPotion.id, 'no-maxima', 123),
    ).toThrow('Character has no focus capacity.');
    const duplicateSecondary = {
      ...custom,
      processedEventIds: ['secondary:resource.restored:focus'],
    };
    const used = consumeItem(duplicateSecondary, customContent, focusPotion.id, 'secondary', 123);
    expect(used.events.map((event) => event.type)).toEqual(['item.consumed']);

    const noAuraAttribute = {
      ...createTestState(),
      character: {
        ...createTestState().character!,
        inventory: { 'aura-tonic': 1 },
        energy: { affinity: 'aura', reserves: { aura: 0 } },
      },
    };
    expect(() => consumeItem(noAuraAttribute, content, 'aura-tonic', 'no-aura-max', 123)).toThrow(
      'Character has no aura capacity.',
    );
  });

  it('does not use Mana or Aura restoratives outside the selected energy path', () => {
    const mana = createTestState();
    mana.character!.energy.affinity = 'mana';
    mana.character!.attributes.energetic.mana = 5;
    mana.character!.attributes.energetic.chi = 50;
    mana.character!.inventory['aura-tonic'] = 1;
    expect(() => consumeItem(mana, content, 'aura-tonic', 'wrong-path:aura', 123)).toThrow(
      'Character has no aura capacity.',
    );

    const aura = createTestState();
    aura.character!.energy.affinity = 'aura';
    aura.character!.attributes.energetic.mana = 5;
    aura.character!.attributes.energetic.chi = 50;
    aura.character!.inventory['mana-potion'] = 1;
    expect(() => consumeItem(aura, content, 'mana-potion', 'wrong-path:mana', 123)).toThrow(
      'Character has no mana capacity.',
    );
  });
});

describe('Slime organic digestion', () => {
  it('digests an organic inventory item into persisted HP recovery', () => {
    const state = createTestState();
    state.character!.raceId = 'slime';
    state.character!.attributes.physical.vigor = 20;
    state.character!.extensions.combatHp = 5;
    state.character!.inventory['wild-herb'] = 1;

    const digested = digestOrganicMaterial(state, content, 'wild-herb', 'digest:slime:herb', 123);

    expect(digested.character?.inventory['wild-herb']).toBe(0);
    expect(digested.character?.extensions.combatHp).toBe(15);
    expect(digested.events).toEqual([
      {
        id: 'digest:slime:herb:item.consumed',
        type: 'item.consumed',
        occurredAt: 123,
        itemId: 'wild-herb',
        quantity: 1,
      },
      {
        id: 'digest:slime:herb:resource.restored:hp',
        type: 'resource.restored',
        occurredAt: 123,
        resource: 'hp',
        amount: 10,
      },
    ]);
    const reopened = JSON.parse(JSON.stringify(digested));
    expect(digestOrganicMaterial(reopened, content, 'wild-herb', 'digest:slime:herb', 456)).toEqual(
      reopened,
    );
  });

  it('requires a configured Slime, an organic item, owned quantity, and missing HP', () => {
    const state = createTestState();
    state.character!.inventory['wild-herb'] = 1;
    expect(() => digestOrganicMaterial(state, content, 'wild-herb', 'digest:human', 123)).toThrow(
      'This character cannot digest organic material.',
    );

    const slime = createTestState();
    slime.character!.raceId = 'slime';
    slime.character!.inventory['iron-ore'] = 1;
    expect(() =>
      digestOrganicMaterial(slime, content, 'iron-ore', 'digest:slime:ore', 123),
    ).toThrow('Item has no digestible organic material: iron-ore.');
    expect(() =>
      digestOrganicMaterial(slime, content, 'wild-herb', 'digest:slime:absent', 123),
    ).toThrow('Item is not in inventory: wild-herb.');

    const unknown = { ...content, items: new Map(content.items) };
    unknown.items.delete('wild-herb');
    expect(() =>
      digestOrganicMaterial(slime, unknown, 'wild-herb', 'digest:slime:unknown', 123),
    ).toThrow('Unknown item: wild-herb.');

    const notOwned = createTestState();
    notOwned.character!.raceId = 'slime';
    expect(() =>
      digestOrganicMaterial(notOwned, content, 'wild-herb', 'digest:slime:not-owned', 123),
    ).toThrow('Item is not in inventory: wild-herb.');

    const full = createTestState();
    full.character!.raceId = 'slime';
    full.character!.attributes.physical.vigor = 20;
    full.character!.inventory['wild-herb'] = 1;
    expect(() =>
      digestOrganicMaterial(full, content, 'wild-herb', 'digest:slime:full', 123),
    ).toThrow('Character has no missing HP.');
  });

  it('uses saved item-consumed events as an idempotency record and caps recovery at maximum HP', () => {
    const state = createTestState();
    state.character!.raceId = 'slime';
    state.character!.attributes.physical.vigor = 4;
    state.character!.extensions.combatHp = 15;
    state.character!.inventory['wild-herb'] = 1;
    state.events.push({
      id: 'digest:slime:saved:item.consumed',
      type: 'item.consumed',
      occurredAt: 123,
      itemId: 'wild-herb',
      quantity: 1,
    });
    expect(digestOrganicMaterial(state, content, 'wild-herb', 'digest:slime:saved', 456)).toBe(
      state,
    );

    state.events = [];
    const digested = digestOrganicMaterial(state, content, 'wild-herb', 'digest:slime:capped', 456);
    expect(digested.character?.extensions.combatHp).toBe(20);
    expect(digested.events.at(-1)).toMatchObject({ type: 'resource.restored', amount: 5 });
  });

  it('rejects missing actors, dead Slimes, empty operation ids, and invalid HP state', () => {
    const noCharacter = { ...createTestState(), character: null };
    expect(() =>
      digestOrganicMaterial(noCharacter, content, 'wild-herb', 'digest:no-character', 123),
    ).toThrow('A character is required to digest organic material.');

    const dead = createTestState();
    dead.character!.raceId = 'slime';
    dead.character!.extensions.characterDead = true;
    expect(() => digestOrganicMaterial(dead, content, 'wild-herb', 'digest:dead', 123)).toThrow(
      'A dead character cannot digest organic material.',
    );

    const noId = createTestState();
    expect(() => digestOrganicMaterial(noId, content, 'wild-herb', '  ', 123)).toThrow(
      'Item use id cannot be empty.',
    );

    const invalidHp = createTestState();
    invalidHp.character!.raceId = 'slime';
    invalidHp.character!.inventory['wild-herb'] = 1;
    invalidHp.character!.extensions.combatHp = -1;
    expect(() =>
      digestOrganicMaterial(invalidHp, content, 'wild-herb', 'digest:invalid-hp', 123),
    ).toThrow('Character HP state is invalid.');
  });

  it('does not duplicate an already processed HP restoration event', () => {
    const state = createTestState();
    state.character!.raceId = 'slime';
    state.character!.attributes.physical.vigor = 20;
    state.character!.extensions.combatHp = 5;
    state.character!.inventory['wild-herb'] = 1;
    state.processedEventIds.push('digest:slime:partial:resource.restored:hp');
    const digested = digestOrganicMaterial(
      state,
      content,
      'wild-herb',
      'digest:slime:partial',
      123,
    );
    expect(digested.character?.extensions.combatHp).toBe(15);
    expect(digested.events.map(({ type }) => type)).toEqual(['item.consumed']);
    expect(digested.processedEventIds).toContain('digest:slime:partial:item.consumed');
  });
});
