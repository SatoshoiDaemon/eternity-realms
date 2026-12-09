import { describe, expect, it } from 'vitest';
import { createCharacter } from '../domain/model';
import { createFeralProfile } from '../domain/feral-profile';
import { applyRacialTransition, selectRacialAttribute } from '../domain/racial-progression';
import { createRacialTalent } from '../domain/racial-talents';
import { saveAuraEgoManifestation } from '../domain/energy-progression';
import { loadOfficialContent } from '../content/registry';
import type {
  EnergyDefinition,
  ItemDefinition,
  RaceDefinition,
  SystemDefinition,
} from '../content/schema';
import { createCharacterCombatActor } from './player-actor';
import { advanceCombat, createCombatState } from './combat-engine';
import type {
  CombatAction,
  CombatActor,
  CombatStatusDefinition,
  CombatStatusMechanics,
} from './types';

const content = loadOfficialContent();
const character = () => ({
  ...createCharacter({ id: 'hero', name: 'Hero', raceId: 'human', classId: 'wanderer' }),
  attributes: {
    physical: { vigor: 6, resistance: 8, speed: 12, dexterity: 6, precision: 4, strength: 10 },
    energetic: { spirit: 4 },
  },
  energy: { affinity: 'mana', reserves: { mana: 30 } },
});
const defaults = { accuracy: 0.9, intervalMs: 1_000 };
const targetDummy = (id = 'z-dummy', damage?: CombatAction): CombatActor => ({
  id,
  name: 'Training dummy',
  speciesId: 'dummy',
  tags: [],
  side: 'enemy',
  attributes: { vigor: 2_000, resistance: 0, speed: 10, dexterity: 1, precision: 1, strength: 1 },
  hp: { current: 10_000, maximum: 10_000 },
  tenacity: { current: 0, maximum: 0 },
  energy: {},
  equipment: [],
  actions: damage ? [damage] : [],
  effects: [],
  policy: { id: 'dummy:policy', rules: [] },
  actionPriority: damage ? [damage.id] : [],
  mitigation: { physical: 0, magical: 0 },
  position: { x: 1, y: 0 },
  nextEventAt: 0,
  state: 'ready',
});

describe('shared character combat contract', () => {
  it('projects the race-declared last combat order into the player actor', () => {
    const kong = content.races.get('kong')!;
    const actor = createCharacterCombatActor(
      { ...character(), raceId: 'kong' },
      content.items,
      defaults,
      [],
      kong,
    );

    expect(actor.combatOrder).toBe('last');
  });

  it('projects a saved racial height profile into a combat actor', () => {
    const dwarf = content.races.get('dwarf')!;
    const defaultDwarf = createCharacterCombatActor(
      { ...character(), raceId: 'dwarf' },
      content.items,
      defaults,
      [],
      dwarf,
    );
    const measuredDwarf = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'dwarf',
        extensions: { ...character().extensions, dwarfHeightMeters: 1.4 },
      },
      content.items,
      defaults,
      [],
      dwarf,
    );

    expect(defaultDwarf.heightMeters).toBe(1.3);
    expect(measuredDwarf.heightMeters).toBe(1.4);
  });

  it('projects selected Elemental true-form size into the actual combat actor', () => {
    const elemental = content.races.get('elemental')!;
    const actor = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'elemental',
        racialForm: 'true-form',
        extensions: { ...character().extensions, elementalTrueFormHeightMeters: 3.25 },
      },
      content.items,
      defaults,
      [],
      elemental,
    );

    expect(actor.racialForm).toBe('true-form');
    expect(actor.heightMeters).toBe(3.25);
  });

  it('applies declared default racial combat preferences unless the character chose another value', () => {
    const race = content.races.get('yordle')!;
    const defaultYordle = createCharacterCombatActor(
      { ...character(), raceId: 'yordle' },
      content.items,
      defaults,
      [],
      race,
    );
    const selectedYordle = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'yordle',
        racialPreferences: { yordleDreamRule: 'time-dilation' },
      },
      content.items,
      defaults,
      [],
      race,
    );

    expect(defaultYordle.racialPreferences?.yordleDreamRule).toBe('folded-space');
    expect(defaultYordle.heightMeters).toBe(0.39);
    expect(selectedYordle.racialPreferences?.yordleDreamRule).toBe('time-dilation');
  });

  it('projects the selected Warforged material into combat preferences', () => {
    const warforged = content.races.get('warforged')!;
    const defaultMaterial = createCharacterCombatActor(
      { ...character(), raceId: 'warforged' },
      content.items,
      defaults,
      [],
      warforged,
    );
    const silverMaterial = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'warforged',
        racialPreferences: { material: 'silver' },
      },
      content.items,
      defaults,
      [],
      warforged,
    );

    expect(defaultMaterial.racialPreferences?.material).toBe('iron');
    expect(silverMaterial.racialPreferences?.material).toBe('silver');
    expect(silverMaterial.tags).toContain('race:warforged-material-dominant');
  });

  it('does not give an Intelligent Weapon autonomous combat actions', () => {
    const race = content.races.get('intelligent-weapon')!;
    const weapon = createCharacterCombatActor(
      { ...character(), raceId: 'intelligent-weapon' },
      content.items,
      defaults,
      [],
      race,
    );

    expect(weapon.actions).toEqual([]);
  });

  it('applies Intelligent Weapon Rigidity to structural debuffs without extending their duration', () => {
    const race = content.races.get('intelligent-weapon')!;
    const weapon = {
      ...createCharacterCombatActor(
        { ...character(), raceId: 'intelligent-weapon' },
        content.items,
        defaults,
        [],
        race,
      ),
      nextEventAt: 10_000,
    };
    const strike: CombatAction = {
      id: 'test:structural-weakness',
      name: 'Structural weakness',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:structural-weakness' },
      },
      effects: [
        { id: 'core:fragile', category: 'debuff', potency: 2, counter: 3 },
        { id: 'core:rupture', category: 'debuff', potency: 3, counter: 2 },
        { id: 'core:fragmentation', category: 'debuff', potency: 4, counter: 2 },
      ],
    };
    const result = advanceCombat(
      createCombatState(
        'intelligent-weapon-rigidity',
        [{ ...targetDummy('a-attacker', strike), nextEventAt: 0 }, weapon],
        431,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    const affected = result.actors.find(({ id }) => id === weapon.id)!;

    expect(affected.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:fragile', potency: 4, counter: 3 }),
        expect.objectContaining({ id: 'core:rupture', potency: 6, counter: 2 }),
        expect.objectContaining({ id: 'core:fragmentation', potency: 8, counter: 2 }),
      ]),
    );
  });

  it('defaults authored racial actions to race provenance without overriding an explicit source', () => {
    const yordle = content.races.get('yordle')!;
    const sourceAction = yordle.combatActions![0]!;
    const actions = [
      { ...sourceAction, id: 'mod:unattributed-racial-action', origin: undefined },
      {
        ...sourceAction,
        id: 'mod:explicit-ability-action',
        origin: { kind: 'ability' as const, id: 'ability:explicit-source' },
      },
    ];
    const race = { ...yordle, combatActions: actions };
    const actor = createCharacterCombatActor(
      { ...character(), raceId: 'yordle' },
      content.items,
      defaults,
      [],
      race,
    );

    const defaultSourcedAction = actor.actions.find(({ id }) => id === actions[0]!.id)!;
    const explicitlySourcedAction = actor.actions.find(({ id }) => id === actions[1]!.id)!;
    expect(defaultSourcedAction.origin).toEqual({ kind: 'race', id: 'yordle' });
    expect(defaultSourcedAction.properties).toContain('racial');
    expect(explicitlySourcedAction.origin).toEqual({
      kind: 'ability',
      id: 'ability:explicit-source',
    });
    expect(explicitlySourcedAction.properties).toContain('racial');
  });

  it('builds a per-character, player-authored and non-copyable Gene X action', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...character(),
      id: 'mutant-unique-gene-x',
      raceId: 'mutant',
      extensions: {
        mutantGeneX: {
          name: 'Lança Vulcânica',
          description: 'Projeta uma lança de fogo que atravessa o campo.',
          'damage.amount': 730,
          'damage.channel': 'magical',
          'damage.element': 'fire',
        },
      },
    };
    const actor = createCharacterCombatActor(mutant, content.items, defaults, [], race);
    const geneX = actor.actions.find((action) => action.properties?.includes('gene-x'))!;

    expect(geneX).toMatchObject({
      id: 'race:mutant-gene-x:mutant-unique-gene-x',
      name: 'Lança Vulcânica',
      description: 'Projeta uma lança de fogo que atravessa o campo.',
      damage: { amount: 730, channel: 'magical', element: 'fire' },
      properties: expect.arrayContaining(['gene-x', 'non-copyable']),
      origin: { id: 'race:mutant-gene-x:mutant-unique-gene-x' },
    });
    expect(actor.actionPriority).toContain(geneX.id);
    expect(actor.policy.rules.find(({ priority }) => priority === 50)?.actionId).toBe(geneX.id);

    const target = { ...targetDummy('mutant-gene-x-target'), nextEventAt: 10_000 };
    const battle = advanceCombat(
      createCombatState(
        'mutant-gene-x-authored-hit',
        [actor, target],
        991,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const authoredHit = battle.log.find(({ actionId }) => actionId === geneX.id);
    expect(authoredHit).toMatchObject({
      actorId: actor.id,
      targetId: target.id,
      hit: true,
      hpChange: { before: 10_000, after: expect.any(Number) },
    });
    expect(authoredHit!.hpChange!.after).toBeLessThan(10_000);

    const secondActor = createCharacterCombatActor(
      { ...mutant, id: 'mutant-another-gene-x' },
      content.items,
      defaults,
      [],
      race,
    );
    expect(
      secondActor.actions.find((action) => action.properties?.includes('gene-x'))?.id,
    ).not.toBe(geneX.id);
  });

  it('speaks a known true name through the universal action and binds the Kitsune to its source', () => {
    const speaker = createCharacterCombatActor(
      {
        ...character(),
        id: 'true-name-speaker',
        extensions: { knownTrueNames: [' Tsukiko '] },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('human'),
      content.systems,
    );
    const namedKitsune = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'kitsune',
        extensions: { kitsuneTrueName: ' Tsúkiko ' },
      },
      content.items,
      defaults,
      [],
      content.races.get('kitsune'),
      content.systems,
    );
    const kitsune = {
      ...targetDummy('z-kitsune'),
      speciesId: 'kitsune',
      trueName: 'tsukiko',
      actions: [
        {
          id: 'test:kitsune-strike',
          name: 'Strike',
          kind: 'attack' as const,
          target: 'enemy' as const,
          intervalMs: 1_000,
          accuracy: 1,
          damage: {
            amount: 10,
            channel: 'physical' as const,
            properties: [],
            origin: { kind: 'ability' as const, id: 'test:kitsune-strike' },
          },
        },
      ],
      actionPriority: ['test:kitsune-strike'],
    } as unknown as CombatActor;
    const raider = { ...targetDummy('y-raider'), nextEventAt: 5_000 };
    const initial = createCombatState(
      'true-name-servitude',
      [speaker, kitsune, raider],
      1_975,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const state = advanceCombat(initial, 1_000);
    const servant = state.actors.find(({ id }) => id === kitsune.id)!;
    const servitude = servant.effects.find(({ id }) => id === 'core:true-name-servitude');

    expect(speaker.knownTrueNames).toEqual(['tsukiko']);
    expect(speaker.actions.map(({ id }) => id)).toContain('core:pronounce-true-name');
    expect(namedKitsune.trueName).toBe('tsúkiko');
    expect(servant.side).toBe('party');
    expect(servitude).toMatchObject({
      persistent: true,
      sourceActorId: speaker.id,
      mechanics: {
        actionRules: { forbidTargetSource: true },
        releaseWhenSourceDead: true,
      },
    });
    expect(
      state.log.some(({ actorId, targetId }) => actorId === servant.id && targetId === speaker.id),
    ).toBe(false);
  });

  it('executes Kong Golden Elixir charges and its automatic four-charge blessing', () => {
    const race = content.races.get('kong')!;
    const actor = createCharacterCombatActor(
      { ...character(), id: 'kong-golden-elixir', raceId: 'kong', level: 100 },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const target = { ...targetDummy(), nextEventAt: 10_000 };
    const initial = createCombatState(
      'kong-golden-elixir-charge',
      [actor, target],
      816,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const state = advanceCombat(initial, 4_000);
    const finalActor = state.actors.find(({ id }) => id === actor.id)!;
    expect(actor.statusImmunities).toContain('core:poison');
    expect(actor.statusImmunityCategories).toContain('disease');
    expect(actor.actions.map(({ id }) => id)).toContain('race:kong-golden-elixir-blessing');
    expect(state.log.some((entry) => entry.effectsApplied.includes(`${actor.id}:core:haste`))).toBe(
      true,
    );
    expect(state.log.some(({ actionId }) => actionId === 'race:kong-golden-elixir-blessing')).toBe(
      true,
    );
    expect(
      state.log.some(
        (entry) =>
          entry.actionId === 'race:kong-golden-elixir-blessing' &&
          entry.effectsApplied.includes(`${actor.id}:core:blessing`),
      ),
    ).toBe(true);
    expect(finalActor.effects.some(({ id }) => id === 'core:charge')).toBe(true);
    expect(
      state.log.some(({ effectsApplied }) =>
        effectsApplied.includes('charge-consumed:core:charge'),
      ),
    ).toBe(true);
  });

  it('uses Golden Elixir poison immunity in incoming combat status resolution', () => {
    const race = content.races.get('kong')!;
    const kong = {
      ...createCharacterCombatActor(
        { ...character(), id: 'kong-poison-immunity', raceId: 'kong' },
        content.items,
        defaults,
        [],
        race,
      ),
      nextEventAt: 1,
    };
    const poisonStrike: CombatAction = {
      id: 'test:poison-strike',
      name: 'Poison strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'piercing',
        properties: [],
        origin: { kind: 'ability', id: 'test:poison-strike' },
      },
      effects: [
        { id: 'core:poison', category: 'dot', potency: 15, counter: 1 },
        { id: 'test:disease', category: 'disease', potency: 1, counter: 2 },
      ],
    };
    const poisoner = {
      ...targetDummy('poisoner', poisonStrike),
      nextEventAt: 0,
    };
    const state = advanceCombat(
      createCombatState(
        'kong-poison-immunity',
        [kong, poisoner],
        817,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(state.actors.find(({ id }) => id === kong.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:poison' }),
    );
    expect(state.actors.find(({ id }) => id === kong.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:disease' }),
    );
  });

  it('turns repeated cutting wounds into two Cargas and capped Haste per hit for a Mutant', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-blood-alchemy', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      nextEventAt: 10_000,
    };
    const cuttingStrike: CombatAction = {
      id: 'test:mutant-cutting-wound',
      name: 'Cutting wound',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'cutting',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-cutting-wound' },
      },
    };
    const attacker = { ...targetDummy('mutant-wounder', cuttingStrike), nextEventAt: 0 };
    const state = advanceCombat(
      createCombatState(
        'mutant-cutting-blood-alchemy',
        [mutant, attacker],
        818,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      2_000,
    );
    const wounded = state.actors.find(({ id }) => id === mutant.id)!;

    expect(wounded.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 6 }),
    );
    expect(wounded.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 5 }),
    );
  });

  it('grants Mutant blood alchemy from a newly applied Bleeding status', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-bleeding-alchemy', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      nextEventAt: 1,
    };
    const bleedingStrike: CombatAction = {
      id: 'test:mutant-bleeding-wound',
      name: 'Bleeding wound',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'piercing',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-bleeding-wound' },
      },
      effects: [{ id: 'core:bleeding', category: 'dot', potency: 1, counter: 3 }],
    };
    const attacker = { ...targetDummy('mutant-bleeder', bleedingStrike), nextEventAt: 0 };
    const state = advanceCombat(
      createCombatState(
        'mutant-bleeding-blood-alchemy',
        [mutant, attacker],
        819,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const wounded = state.actors.find(({ id }) => id === mutant.id)!;

    expect(wounded.effects).toContainEqual(expect.objectContaining({ id: 'core:bleeding' }));
    expect(wounded.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 2 }),
    );
    expect(wounded.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 2 }),
    );
  });

  it('does not grant Mutant blood alchemy from a non-cutting hit without Bleeding', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-clean-hit', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      nextEventAt: 1,
    };
    const ordinaryStrike: CombatAction = {
      id: 'test:mutant-ordinary-wound',
      name: 'Ordinary wound',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'piercing',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-ordinary-wound' },
      },
    };
    const attacker = { ...targetDummy('mutant-ordinary-hitter', ordinaryStrike), nextEventAt: 0 };
    const state = advanceCombat(
      createCombatState(
        'mutant-nontriggering-hit',
        [mutant, attacker],
        820,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const wounded = state.actors.find(({ id }) => id === mutant.id)!;

    expect(wounded.effects).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
    expect(wounded.effects).not.toContainEqual(expect.objectContaining({ id: 'core:haste' }));
  });

  it.each([
    ['protection', 'core:protection', 4, 'race:mutant-blood-protection'],
    ['attack-increase', 'core:attack-increase', 9, 'race:mutant-blood-attack-increase'],
    ['blessing', 'core:blessing', 5, 'race:mutant-blood-blessing'],
  ] as const)(
    'lets a Mutant spend two Cargas automatically for the configured %s benefit after Volátil',
    (preference, effectId, potency, actionId) => {
      const race = content.races.get('mutant')!;
      const mutant = {
        ...createCharacterCombatActor(
          {
            ...character(),
            id: `mutant-charge-${preference}`,
            raceId: 'mutant',
            racialPreferences: { mutantChargeUse: preference },
          },
          content.items,
          defaults,
          [],
          race,
        ),
        effects: [{ id: 'core:charge', category: 'buff', potency: 2, counter: 1 }],
      };
      const target = { ...targetDummy(`mutant-charge-target-${preference}`), nextEventAt: 10_000 };
      const state = advanceCombat(
        createCombatState(
          `mutant-charge-spend-${preference}`,
          [mutant, target],
          821,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      const resolved = state.actors.find(({ id }) => id === mutant.id)!;
      expect(resolved.effects).toContainEqual(expect.objectContaining({ id: effectId, potency }));
      expect(resolved.effects).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
      expect(state.log.some(({ actionId: loggedAction }) => loggedAction === actionId)).toBe(true);
    },
  );

  it('does not let a Mutant use a one-Carga skill when Volátil doubles its cost', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        {
          ...character(),
          id: 'mutant-one-charge-blocked',
          raceId: 'mutant',
          racialPreferences: { mutantChargeUse: 'protection' },
        },
        content.items,
        defaults,
        [],
        race,
      ),
      effects: [{ id: 'core:charge', category: 'buff', potency: 1, counter: 99 }],
    };
    const target = { ...targetDummy('mutant-one-charge-target'), nextEventAt: 10_000 };
    const state = advanceCombat(
      createCombatState(
        'mutant-one-charge-blocked',
        [mutant, target],
        827,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const resolved = state.actors.find(({ id }) => id === mutant.id)!;

    expect(resolved.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1 }),
    );
    expect(resolved.effects).not.toContainEqual(expect.objectContaining({ id: 'core:protection' }));
    expect(state.log.some(({ actionId }) => actionId === 'race:mutant-blood-protection')).toBe(
      false,
    );
  });

  it('keeps Mutant poison and bleeding active through combat and doubles Poison damage', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-cursed-blood', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      hp: { current: 1_000, maximum: 1_000 },
      effects: [
        { id: 'core:poison', category: 'dot', potency: 2, counter: 3 },
        { id: 'core:bleeding', category: 'dot', potency: 2, counter: 3 },
      ],
      actions: [],
      actionPriority: [],
    };
    const opponent = { ...targetDummy('mutant-cursed-opponent'), actions: [], nextEventAt: 10_000 };
    const initial = createCombatState(
      'mutant-cursed-blood',
      [mutant, opponent],
      820,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );
    const normalized = initial.actors.find(({ id }) => id === mutant.id)!;
    const result = advanceCombat(initial, 1_000);
    const resolved = result.actors.find(({ id }) => id === mutant.id)!;

    expect(normalized.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:poison', persistent: true, counter: 0 }),
        expect.objectContaining({ id: 'core:bleeding', persistent: true, counter: 0 }),
      ]),
    );
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actorId: mutant.id,
        actionId: 'status:core:poison',
        damageFinal: 40,
      }),
    );
    expect(resolved.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:poison', potency: 2, persistent: true, counter: 0 }),
        expect.objectContaining({ id: 'core:bleeding', potency: 2, persistent: true, counter: 0 }),
      ]),
    );
  });

  it('doubles the Mana cost of non-Gene-X Mutant skills', () => {
    const race = content.races.get('mutant')!;
    const mutant = createCharacterCombatActor(
      { ...character(), id: 'mutant-volatile-mana', raceId: 'mutant' },
      content.items,
      defaults,
      [],
      race,
    );
    const manaStrike: CombatAction = {
      id: 'test:mutant-costly-magic',
      name: 'Costly racial technique',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['racial'],
      cost: { resource: 'mana', amount: 2 },
      damage: {
        amount: 1,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-costly-magic' },
      },
    };
    mutant.actions = [manaStrike];
    mutant.actionPriority = [manaStrike.id];
    mutant.energy = { mana: 4 };
    const target = { ...targetDummy('mutant-costly-target'), nextEventAt: 10_000 };
    const state = advanceCombat(
      createCombatState(
        'mutant-volatile-mana',
        [mutant, target],
        828,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(state.log.find((entry) => entry.actorId === mutant.id)?.resourceChanges).toContainEqual({
      actorId: mutant.id,
      resource: 'mana',
      before: 4,
      after: 0,
    });
  });

  it('returns acid blood damage as Fragile and Painful Wounds after a physical hit', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-acid-blood', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      nextEventAt: 10_000,
    };
    const physicalStrike: CombatAction = {
      id: 'test:mutant-acid-contact',
      name: 'Physical contact',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-acid-contact' },
      },
    };
    const attacker = { ...targetDummy('mutant-acid-attacker', physicalStrike), nextEventAt: 0 };
    const state = advanceCombat(
      createCombatState(
        'mutant-acid-blood',
        [mutant, attacker],
        822,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );
    const hurtful = state.actors.find(({ id }) => id === attacker.id)!;

    expect(hurtful.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 3, counter: 1 }),
    );
    expect(hurtful.effects).toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds', potency: 4, counter: 1 }),
    );
  });

  it.each([
    ['core:burn', 'dot'],
    ['core:stun', 'control'],
    ['core:fragile', 'debuff'],
  ] as const)(
    'halves repeat %s Potency and Duration for Mutant adaptive metabolism',
    (statusId, category) => {
      const race = content.races.get('mutant')!;
      const mutant = {
        ...createCharacterCombatActor(
          { ...character(), id: `mutant-repeat-${statusId}`, raceId: 'mutant' },
          content.items,
          defaults,
          [],
          race,
        ),
        nextEventAt: 10_000,
        statusApplicationCounts: { [statusId]: 1 },
      };
      const statusStrike: CombatAction = {
        id: `test:mutant-repeat-${statusId}`,
        name: 'Repeated negative status',
        kind: 'attack',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        damage: {
          amount: 1,
          channel: 'physical',
          subtype: 'crushing',
          properties: [],
          origin: { kind: 'ability', id: `test:mutant-repeat-${statusId}` },
        },
        effects: [{ id: statusId, category, potency: 4, counter: 4 }],
      };
      const attacker = {
        ...targetDummy(`mutant-repeat-attacker-${statusId}`, statusStrike),
        nextEventAt: 0,
      };
      const state = advanceCombat(
        createCombatState(
          `mutant-repeat-status:${statusId}`,
          [mutant, attacker],
          823,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );

      expect(state.actors.find(({ id }) => id === mutant.id)?.effects).toContainEqual(
        expect.objectContaining({ id: statusId, potency: 2, counter: 2 }),
      );
    },
  );

  it('reacts to an evaded physical attack with Haste 4/2', () => {
    const race = content.races.get('mutant')!;
    const mutant = createCharacterCombatActor(
      { ...character(), id: 'mutant-evasion-response', raceId: 'mutant' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
    );
    const evading = {
      ...targetDummy('mutant-evading-target'),
      nextEventAt: 10_000,
      guarantees: { hits: 0, semiHits: 0, evasions: 1 },
    };
    const state = advanceCombat(
      createCombatState(
        'mutant-evasion-response',
        [mutant, evading],
        824,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(state.log.find((entry) => entry.actorId === mutant.id)?.evaded).toBe(true);
    expect(state.actors.find(({ id }) => id === mutant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 4, counter: 2 }),
    );
  });

  it('gains Attack Increase 5/2 when a Mutant blocks an incoming attack', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-block-response', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      tags: [
        ...createCharacterCombatActor(
          { ...character(), id: 'mutant-block-response', raceId: 'mutant' },
          content.items,
          defaults,
          [],
          race,
        ).tags,
        'base:invisible',
      ],
      nextEventAt: 10_000,
    };
    const attackerStrike: CombatAction = {
      id: 'test:mutant-blocked-attack',
      name: 'Blocked attack',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-blocked-attack' },
      },
    };
    const attacker = { ...targetDummy('mutant-block-attacker', attackerStrike), nextEventAt: 0 };
    const state = advanceCombat(
      createCombatState(
        'mutant-block-response',
        [attacker, mutant],
        825,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(state.log.find((entry) => entry.actorId === attacker.id)?.blocked).toBe(true);
    expect(state.actors.find(({ id }) => id === mutant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:attack-increase', potency: 5, counter: 2 }),
    );
  });

  it('combines the base regenerative trait with the Mutant three-point regeneration', () => {
    const race = content.races.get('mutant')!;
    const mutant = {
      ...createCharacterCombatActor(
        { ...character(), id: 'mutant-regeneration', raceId: 'mutant' },
        content.items,
        defaults,
        [],
        race,
      ),
      hp: { current: 10, maximum: 30 },
    };
    const target = { ...targetDummy(), nextEventAt: 10_000 };
    const state = advanceCombat(
      createCombatState('mutant-regeneration', [mutant, target], 826, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(mutant.regenerationPerAction).toBe(2);
    expect(state.actors.find(({ id }) => id === mutant.id)?.hp.current).toBe(13);
  });

  it('restores the Giant two natural regeneration points on each resolved turn', () => {
    const giantRace = content.races.get('giant')!;
    const strike: CombatAction = {
      id: 'test:giant-natural-regeneration',
      name: 'Measured strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'test:giant-natural-regeneration' },
      },
    };
    const giant = {
      ...createCharacterCombatActor(
        { ...character(), raceId: 'giant' },
        content.items,
        defaults,
        [strike],
        giantRace,
      ),
      hp: { current: 50, maximum: 100 },
      actions: [strike],
      actionPriority: [strike.id],
    };
    const result = advanceCombat(
      createCombatState('giant-natural-regeneration', [giant, targetDummy()], 745, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(giant.regenerationPerAction).toBe(2);
    expect(result.actors.find(({ id }) => id === giant.id)?.hp.current).toBe(52);
    expect(
      result.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === giant.id && effectsApplied.includes('regeneration:2'),
      ),
    ).toBe(true);
  });

  it('applies an authored racial talent attribute bonus to the combat actor', () => {
    const human = content.races.get('human')!;
    const talented = createRacialTalent(character(), human, content, {
      slotId: 'human:talent:level-1',
      name: 'Hiperforça',
      description: 'Potência física excepcional.',
      effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 20 },
    });
    const actor = createCharacterCombatActor(talented, content.items, defaults, [], human);

    expect(actor.attributes.strength).toBe(30);
  });

  it('executes a Human talent action automatically against its selected lowest-HP target', () => {
    const human = content.races.get('human')!;
    const talented = createRacialTalent(character(), human, content, {
      slotId: 'human:talent:level-1',
      name: 'Golpe de Impacto',
      description: 'Atordoa o adversário mais vulnerável.',
      effect: {
        type: 'combat_action',
        action: {
          kind: 'attack',
          target: 'lowest_enemy_hp',
          amount: 45,
          status: { id: 'core:stun', category: 'control', potency: 1, counter: 2 },
        },
      },
    });
    const actor = createCharacterCombatActor(
      talented,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      human,
    );
    const fragileEnemy = {
      ...targetDummy('a-fragile'),
      hp: { current: 60, maximum: 60 },
      nextEventAt: 10_000,
    };
    const sturdyEnemy = { ...targetDummy('z-sturdy'), nextEventAt: 10_000 };
    const talentActionId = 'racial-talent:hero:human:talent:level-1';
    const result = advanceCombat(
      createCombatState('human-talent-auto-action', [actor, fragileEnemy, sturdyEnemy], 56, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(actor.actionPriority).toContain(talentActionId);
    expect(result.log).toContainEqual(
      expect.objectContaining({
        actorId: actor.id,
        targetId: fragileEnemy.id,
        actionId: talentActionId,
        damageFinal: 45,
      }),
    );
    expect(result.actors.find(({ id }) => id === fragileEnemy.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:stun', potency: 1, counter: 2 }),
    );
  });

  it('builds the configured Feral body and its automatic animal attack', () => {
    const feral = { ...character(), id: 'feral-animal-actor', raceId: 'feral' };
    const profile = createFeralProfile(feral, content.races.get('feral')!, {
      animal: 'Gray Wolf',
      bodyDescription: 'Keen hearing and a powerful jaw.',
      bodyAttribute: 'strength',
      bodyBonus: 4,
      abilityName: 'Rending bite',
      abilityDescription: 'A focused natural attack.',
      attackAttribute: 'strength',
      socialMode: 'pack_need',
      intimateCompanionIds: ['player:friend'],
    });
    const actor = createCharacterCombatActor(
      profile,
      content.items,
      defaults,
      [],
      content.races.get('feral')!,
    );

    expect(actor).toMatchObject({
      attributes: { strength: 14 },
      feralAnimalGroup: 'gray wolf',
      feralSocialMode: 'pack_need',
      feralIntimateCompanionIds: ['player:friend'],
      feralBodyAttribute: 'strength',
      feralBodyBonus: 4,
    });
    expect(actor.actions).toContainEqual(
      expect.objectContaining({
        id: 'race:feral-animal-side:feral-animal-actor',
        name: 'Rending bite',
        properties: ['racial', 'animal-side', 'natural-weapon'],
        damage: expect.objectContaining({
          amount: 49,
          attributeScaling: { attribute: 'strength', perPoint: 3.5, baseValue: 14 },
        }),
      }),
    );
  });

  it('uses a cutting subtype when the authored animal attack is not strength based', () => {
    const feral = { ...character(), id: 'feral-precision-actor', raceId: 'feral' };
    const profile = createFeralProfile(feral, content.races.get('feral')!, {
      animal: 'Fox',
      bodyDescription: 'A narrow muzzle and agile forepaws.',
      bodyAttribute: 'dexterity',
      bodyBonus: 3,
      abilityName: 'Claw sweep',
      abilityDescription: 'A quick slashing motion.',
      attackAttribute: 'precision',
      socialMode: 'solitary_habit',
      intimateCompanionIds: [],
    });
    const actor = createCharacterCombatActor(
      profile,
      content.items,
      defaults,
      [],
      content.races.get('feral')!,
    );

    expect(
      actor.actions.find(({ id }) => id === 'race:feral-animal-side:feral-precision-actor')?.damage,
    ).toMatchObject({ channel: 'physical', subtype: 'cutting' });
  });

  it('ignores malformed or non-Feral Animal Side saves safely', () => {
    const human = { ...character(), feralProfile: { animal: 'Fox' } as never };
    const actor = createCharacterCombatActor(
      human,
      content.items,
      defaults,
      [],
      content.races.get('human'),
    );
    expect(actor.actions.some(({ id }) => id.includes('feral-animal-side'))).toBe(false);
    expect(actor.feralAnimalGroup).toBeUndefined();
  });

  it('does not create a combat actor for a character who died to an irreversible racial cost', () => {
    const dead = { ...character(), extensions: { characterDead: true } };
    expect(() => createCharacterCombatActor(dead, content.items, defaults)).toThrow(
      'A dead character cannot enter combat.',
    );
  });

  it('reconstructs only valid persistent combat effects from a character save', () => {
    const firstPenalty = {
      id: 'race:elf-profane-defeat-penalty',
      category: 'debuff',
      potency: 2,
      counter: 0,
      persistent: true,
      source: { kind: 'race' as const, id: 'race:elf' },
      sourcePotencies: { 'enemy:demon': 2 },
      mechanics: { operations: [] },
    };
    const secondPenalty = {
      ...firstPenalty,
      potency: 4,
      source: undefined,
      sourcePotencies: undefined,
      mechanics: undefined,
    };
    const savedCharacter = {
      ...character(),
      extensions: {
        persistentCombatEffects: [
          null,
          {},
          { id: 1, category: 'debuff', persistent: true },
          { id: 'missing-category', persistent: true },
          { id: 'missing-persistence', category: 'debuff' },
          { id: 'temporary', category: 'debuff', persistent: false },
          firstPenalty,
          secondPenalty,
        ],
      },
    };

    const combatActor = createCharacterCombatActor(savedCharacter, content.items, defaults);

    expect(combatActor.effects).toEqual([firstPenalty, secondPenalty]);
    expect(combatActor.effects[0]?.sourcePotencies).not.toBe(firstPenalty.sourcePotencies);
    expect(combatActor.effects[1]?.sourcePotencies).toBeUndefined();
  });

  it('unlocks Kitsune flight at the second tail and blocks attacks restricted to the ground', () => {
    const kitsuneDefinition = content.races.get('kitsune')!;
    const groundAttack: CombatAction = {
      id: 'test:ground-strike',
      name: 'Ground strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'race', id: 'test:ground-strike' },
      },
    };
    const runGroundAttack = (level: number) => {
      const kitsune = {
        ...createCharacterCombatActor(
          { ...character(), id: `kitsune-flight-${level}`, raceId: 'kitsune', level },
          content.items,
          defaults,
          [],
          kitsuneDefinition,
        ),
        nextEventAt: 10_000,
      };
      const state = createCombatState(
        `kitsune-flight:${level}`,
        [targetDummy('a-ground-attacker', groundAttack), kitsune],
        919,
        {},
        [...content.enemyTags.values()],
      );
      const after = advanceCombat(state, 0);
      return {
        hasFlight: kitsune.tags.includes('base:flying'),
        blocked: after.log[0]?.blocked,
        hp: after.actors.find(({ id }) => id === kitsune.id)?.hp.current,
      };
    };

    expect(runGroundAttack(99)).toMatchObject({ hasFlight: false, blocked: false });
    expect(runGroundAttack(100)).toMatchObject({ hasFlight: true, blocked: true });
  });

  it('maps canonical physical attributes, Tenacity, energy, and a default unarmed action', () => {
    const actor = createCharacterCombatActor(character(), content.items, defaults);
    expect(actor).toMatchObject({
      id: 'player:hero',
      side: 'party',
      attributes: { vigor: 6, resistance: 8, speed: 12, dexterity: 6, precision: 4, strength: 10 },
      hp: { current: 30, maximum: 30 },
      tenacity: { current: 80, maximum: 80 },
      energy: { mana: 30 },
      actions: [
        {
          properties: ['unarmed'],
          damage: { amount: 35, subtype: 'crushing', properties: ['unarmed'] },
          accuracy: 0.9,
          intervalMs: 1_000,
        },
      ],
    });
  });

  it('adds the primary Mana affinity when a composite action has no fixed elements', () => {
    const base = character();
    const action: CombatAction = {
      id: 'test:primary-affinity-only',
      name: 'Primary affinity only',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'true',
        includePrimaryAffinity: true,
        properties: [],
        origin: { kind: 'ability', id: 'test:primary-affinity-only' },
      },
    };
    const race: RaceDefinition = {
      ...content.races.get('elf')!,
      combatActions: [action as unknown as NonNullable<RaceDefinition['combatActions']>[number]],
    };
    const actor = createCharacterCombatActor(
      {
        ...base,
        raceId: 'elf',
        energy: { ...base.energy, affinity: 'mana', affinities: ['fire'] },
      },
      content.items,
      defaults,
      [],
      race,
      undefined,
      [...content.energies.values()],
    );

    expect(actor.actions.find(({ id }) => id === action.id)?.damage?.elements).toEqual(['fire']);
  });

  it('carries the selected race combat tags and configured racial actions into combat', () => {
    const ghost = content.races.get('ghost')!;
    const actor = createCharacterCombatActor(character(), content.items, defaults, [], ghost);

    expect(actor.tags).toEqual([
      'base:ghost',
      'base:ethereal',
      'base:flying',
      'base:invisible',
      'race:ghost-physical-anchor',
    ]);
    expect(actor.affinityElement).toBeUndefined();
    expect(actor.effects).toEqual([]);
  });

  it('reduces every harmful status duration for a Dragon through the universal combat pipeline', () => {
    const dragonRace = content.races.get('dragon')!;
    const dragon = createCharacterCombatActor(
      { ...character(), id: 'dragon-heart', raceId: 'dragon' },
      content.items,
      defaults,
      [],
      dragonRace,
      content.systems,
      [...content.energies.values()],
    );
    const statusStrike: CombatAction = {
      ...{
        id: 'test:dragon-status-strike',
        name: 'Status strike',
        kind: 'attack',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        damage: {
          amount: 0,
          channel: 'physical',
          properties: [],
          origin: { kind: 'ability', id: 'test:dragon-status-strike' },
        },
      },
      effects: [
        { id: 'core:stun', category: 'control', potency: 3, counter: 5 },
        { id: 'core:fragile', category: 'debuff', potency: 3, counter: 5 },
        { id: 'core:burn', category: 'dot', potency: 3, counter: 5 },
      ],
    };
    const attacker = targetDummy('z-status-source', statusStrike);
    attacker.side = 'enemy';
    attacker.position = { x: 1, y: 0 };
    const result = advanceCombat(
      createCombatState(
        'dragon-beast-heart',
        [dragon, attacker],
        1_000,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.actors.find(({ id }) => id === dragon.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun', potency: 3, counter: 2 }),
        expect.objectContaining({ id: 'core:fragile', potency: 3, counter: 2 }),
        expect.objectContaining({ id: 'core:burn', potency: 3, counter: 2 }),
      ]),
    );
  });

  it.each(['base:divine', 'base:profane', 'base:celestial', 'base:demonic'])(
    'rejects direct buffs from %s sources for Dragons but permits ordinary cooperation',
    (sourceTag) => {
      const dragonRace = content.races.get('dragon')!;
      const blessing: CombatAction = {
        id: 'test:direct-dragon-blessing',
        name: 'Direct blessing',
        kind: 'support',
        target: 'ally',
        intervalMs: 1_000,
        accuracy: 1,
        effects: [{ id: 'core:blessing', category: 'buff', potency: 2, counter: 3 }],
      };
      const receiveFrom = (tags: string[]) => {
        const dragon = createCharacterCombatActor(
          { ...character(), id: 'draconic-target', raceId: 'dragon' },
          content.items,
          defaults,
          [],
          dragonRace,
        );
        dragon.nextEventAt = 1_000;
        const provider = {
          ...targetDummy(`a-dragon-provider-${tags[0] ?? 'ordinary'}`),
          side: 'party' as const,
          tags,
          actions: [blessing],
          actionPriority: [blessing.id],
        };
        const result = advanceCombat(
          createCombatState(
            `dragon-blessing-${tags[0] ?? 'ordinary'}`,
            [provider, dragon, targetDummy('z-dragon-opponent')],
            401,
            {},
            [...content.enemyTags.values()],
          ),
          0,
        );
        return result.actors.find(({ id }) => id === dragon.id)!;
      };

      expect(receiveFrom([sourceTag]).effects).not.toContainEqual(
        expect.objectContaining({ id: 'core:blessing' }),
      );
      expect(receiveFrom([]).effects).toContainEqual(
        expect.objectContaining({ id: 'core:blessing' }),
      );
    },
  );

  it.each(['divine-vow', 'profane-vow'])(
    'forbids Dragon actions tagged %s while retaining ordinary actions',
    (vowProperty) => {
      const dragonRace = content.races.get('dragon')!;
      const dragon = createCharacterCombatActor(
        { ...character(), id: 'draconic-vow', raceId: 'dragon' },
        content.items,
        defaults,
        [],
        dragonRace,
      );
      const vow: CombatAction = {
        id: `test:dragon-${vowProperty}`,
        name: vowProperty,
        kind: 'support',
        target: 'self',
        intervalMs: 1_000,
        accuracy: 1,
        properties: [vowProperty],
        effects: [{ id: 'test:dragon-vow-benefit', category: 'buff', potency: 1, counter: 3 }],
      };
      dragon.actions = [vow];
      dragon.actionPriority = [vow.id];
      const result = advanceCombat(
        createCombatState('dragon-vow-restriction', [dragon, targetDummy()], 402, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );

      expect(result.log.some(({ actionId }) => actionId === vow.id)).toBe(false);
      expect(result.actors.find(({ id }) => id === dragon.id)?.effects).not.toContainEqual(
        expect.objectContaining({ id: 'test:dragon-vow-benefit' }),
      );
    },
  );

  it('activates Dragon Emperor Scales as a defensive status on a four-turn cooldown', () => {
    const dragonRace = content.races.get('dragon')!;
    const dragon = createCharacterCombatActor(
      { ...character(), id: 'dragon-scales', raceId: 'dragon' },
      content.items,
      defaults,
      [],
      dragonRace,
      content.systems,
      [...content.energies.values()],
    );
    dragon.actions = [];
    dragon.actionPriority = [];
    const impact: CombatAction = {
      id: 'test:dragon-scales-impact',
      name: 'Impact',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:dragon-scales-impact' },
      },
    };
    const attacker = targetDummy('z-scales-attacker', impact);
    attacker.side = 'enemy';
    const result = advanceCombat(
      createCombatState(
        'dragon-imperial-scales',
        [attacker, dragon],
        5_000,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      5_000,
    );
    const protectedDragon = result.actors.find(({ id }) => id === dragon.id)!;

    expect(protectedDragon.tagUseCounts?.['dragon-imperial-scales-defense']).toBe(2);
    expect(result.log.flatMap(({ effectsApplied }) => effectsApplied)).toContain(
      'core:defense-increase',
    );
  });

  it.each([
    { attackDamage: 49, damageAfterMitigation: 36, expected: false },
    { attackDamage: 50, damageAfterMitigation: 37, expected: true },
  ])(
    'activates the Dragon Bleeding Crown only above 120% of its maximum HP ($attackDamage attack damage)',
    ({ attackDamage, damageAfterMitigation, expected }) => {
      const dragonRace = content.races.get('dragon')!;
      const dragon = createCharacterCombatActor(
        { ...character(), id: 'dragon-bleeding-crown', raceId: 'dragon' },
        content.items,
        defaults,
        [],
        dragonRace,
        content.systems,
        [...content.energies.values()],
      );
      dragon.actions = [];
      dragon.actionPriority = [];
      dragon.nextEventAt = 10_000;
      const impact: CombatAction = {
        id: 'test:dragon-bleeding-crown-impact',
        name: 'Impact',
        kind: 'attack',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        damage: {
          amount: attackDamage,
          channel: 'physical',
          subtype: 'crushing',
          properties: [],
          origin: { kind: 'ability', id: 'test:dragon-bleeding-crown-impact' },
        },
      };
      const attacker = targetDummy('z-bleeding-crown-attacker', impact);
      attacker.side = 'enemy';
      const result = advanceCombat(
        createCombatState(
          'dragon-bleeding-crown',
          [attacker, dragon],
          500,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        500,
      );
      const protectedDragon = result.actors.find(({ id }) => id === dragon.id)!;
      expect(
        result.log.find(({ actorId, damageFinal }) => actorId === attacker.id && damageFinal > 0)
          ?.damageFinal,
      ).toBe(damageAfterMitigation);
      const protection = protectedDragon.effects.find(({ id }) => id === 'core:protection');
      const bleeding = protectedDragon.effects.find(({ id }) => id === 'core:bleeding');

      expect(Boolean(protection && bleeding)).toBe(expected);
      if (expected) {
        expect(protection).toMatchObject({ potency: 7, counter: 1 });
        expect(bleeding).toMatchObject({ potency: 10, counter: 2 });
        expect(content.enemyTags.get('base:bleeding-crown')?.modifiers[0]?.effect).toMatchObject({
          type: 'on_self_effects',
          value: expect.arrayContaining([
            expect.objectContaining({ id: 'core:bleeding', potency: 10, counter: 4 }),
          ]),
        });
      }
    },
  );

  it('prevents a Ghost from equipping corporeal weapons and armor while keeping compatible accessories', () => {
    const ghost = content.races.get('ghost')!;
    const ghostCharacter = {
      ...character(),
      id: 'ghost-equipment',
      raceId: 'ghost',
      equipment: {
        ...character().equipment,
        primary: 'gear:iron-maul',
        chest: 'gear:iron-plate',
        accessories: ['silver-ring'],
      },
    };

    const actor = createCharacterCombatActor(ghostCharacter, content.items, defaults, [], ghost);

    expect(actor.equipment.map(({ id }) => id)).toEqual(['silver-ring']);
    expect(actor.actions.map(({ id }) => id)).toContain('base:unarmed-strike');
    expect(actor.actions.map(({ id }) => id)).toContain('race:ghost-poltergeist');
  });

  it('exposes Vampire hypnosis and level-gated domination to the real character actor', () => {
    const vampireDefinition = content.races.get('vampire')!;
    const vampire = createCharacterCombatActor(
      { ...character(), id: 'vampire-controller', raceId: 'vampire', level: 51 },
      content.items,
      defaults,
      [],
      vampireDefinition,
    );

    expect(vampire.level).toBe(51);
    expect(vampire.actions.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        'race:vampire-mental-domination',
        'race:vampire-hypnosis',
        'race:vampire-illusion',
      ]),
    );
    expect(vampire.policy).toEqual(vampireDefinition.combatPolicy);
    expect(vampire.actionPriority).toContain('race:vampire-mental-domination');
  });

  it('exposes the Vampire blood affinity and its automatic Blood Lash', () => {
    const vampireDefinition = content.races.get('vampire')!;
    const vampire = createCharacterCombatActor(
      { ...character(), id: 'vampire-blood-mage', raceId: 'vampire' },
      content.items,
      defaults,
      [],
      vampireDefinition,
    );
    const bloodLash = vampire.actions.find(({ id }) => id === 'race:vampire-blood-lash');

    expect(vampire.affinityElements).toEqual(['blood']);
    expect(bloodLash).toMatchObject({
      kind: 'magic',
      properties: expect.arrayContaining(['racial', 'blood-magic']),
      damage: { element: 'blood', elements: ['blood'], targetMaxHpFraction: 0.01 },
      effects: [expect.objectContaining({ id: 'core:bleeding', potency: 1, counter: 2 })],
    });
  });

  it('attributes source-less racial start effects to their race', () => {
    const race = {
      ...content.races.get('human')!,
      combatStartEffects: [{ id: 'core:blessing', category: 'buff', potency: 1, counter: 2 }],
    };
    const combatActor = createCharacterCombatActor(character(), content.items, defaults, [], race);

    expect(combatActor.effects).toEqual([
      expect.objectContaining({
        id: 'core:blessing',
        source: { kind: 'race', id: 'human' },
      }),
    ]);

    const legacyRace = { ...race, id: undefined } as unknown as RaceDefinition;
    const legacyActor = createCharacterCombatActor(
      character(),
      content.items,
      defaults,
      [],
      legacyRace,
    );
    expect(legacyActor.effects[0]?.source).toEqual({ kind: 'race', id: 'human' });
  });

  it('applies Warforged disease immunities, non-organic regeneration rules, and status modifiers in combat', () => {
    const warforgedRace = content.races.get('warforged')!;
    const warforged = {
      ...createCharacterCombatActor(
        { ...character(), raceId: 'warforged' },
        content.items,
        defaults,
        [],
        warforgedRace,
      ),
      nextEventAt: 10_000,
    };
    const incoming: CombatAction = {
      id: 'test:warforged-statuses',
      name: 'Biological and mental effects',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:warforged-statuses' },
      },
      effects: [
        { id: 'core:poison', category: 'dot', potency: 1, counter: 4 },
        { id: 'core:bleeding', category: 'dot', potency: 1, counter: 4 },
        { id: 'core:stun', category: 'control', potency: 1, counter: 2 },
        { id: 'test:disease', category: 'disease', potency: 1, counter: 2 },
        { id: 'core:burn', category: 'dot', potency: 2, counter: 4 },
        { id: 'core:taunt', category: 'control', potency: 2, counter: 2 },
      ],
    };
    const result = advanceCombat(
      createCombatState(
        'warforged-status-resistances',
        [targetDummy('a-attacker', incoming), warforged],
        3,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    const received = result.actors.find(({ id }) => id === warforged.id)!;

    expect(received.blockRegeneration).toBe(true);
    expect(received.effects.map(({ id }) => id)).toEqual(['core:burn', 'core:taunt']);
    expect(received.effects.find(({ id }) => id === 'core:burn')).toMatchObject({
      potency: 3,
      counter: 8,
    });
    expect(received.effects.find(({ id }) => id === 'core:taunt')).toMatchObject({
      potency: 4,
      counter: 4,
    });
  });

  it('applies each selected Warforged level milestone to combat attributes', () => {
    const race = content.races.get('warforged')!;
    const leveled = { ...character(), raceId: 'warforged', level: 200 };
    const selected = selectRacialAttribute(
      leveled,
      race,
      'warforged:physical-evolution',
      0,
      'vigor',
    );
    const actor = createCharacterCombatActor(selected, content.items, defaults, [], race);

    expect(actor.attributes.vigor).toBe(7);
    expect(actor.hp.maximum).toBe(35);
    expect(selected.racialAttributeChoices?.['warforged:physical-evolution']).toEqual(['vigor']);
  });

  it('grants permanent Protection every 100 Warforged levels and applies it in combat', () => {
    const race = content.races.get('warforged')!;
    const warforged = createCharacterCombatActor(
      { ...character(), raceId: 'warforged', level: 500 },
      content.items,
      defaults,
      [],
      race,
    );
    const incoming: CombatAction = {
      id: 'test:integrated-protection',
      name: 'Test strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 40,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'test:integrated-protection' },
      },
    };
    const result = advanceCombat(
      createCombatState(
        'warforged-integrated-protection',
        [
          { ...targetDummy('a-attacker', incoming), nextEventAt: 0 },
          { ...warforged, nextEventAt: 10_000 },
        ],
        5,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(warforged.effects).toContainEqual(
      expect.objectContaining({
        id: 'core:protection',
        potency: 5,
        counter: 0,
        persistent: true,
      }),
    );
    expect(
      result.log.find(
        ({ actorId, actionId }) => actorId === 'a-attacker' && actionId === incoming.id,
      )?.damageFinal,
    ).toBe(20);
  });

  it('passes every selected Mana element into the combat affinity contract', () => {
    const prepared = {
      ...character(),
      energy: { affinity: 'mana', affinities: ['fire', 'water'], reserves: { mana: 30 } },
    };
    const actor = createCharacterCombatActor(
      prepared,
      content.items,
      defaults,
      [],
      undefined,
      content.systems,
      [...content.energies.values()],
    );

    expect(actor.affinityElement).toBe('fire');
    expect(actor.affinityElements).toEqual(['fire', 'water']);
  });

  it('applies selected Dragonborn elements and preserves declared effect provenance', () => {
    const dragonborn = content.races.get('dragonborn')!;
    const selected = createCharacterCombatActor(
      { ...character(), raceId: 'dragonborn', racialElement: 'water' },
      content.items,
      defaults,
      [],
      dragonborn,
    );
    const fallback = createCharacterCombatActor(
      { ...character(), raceId: 'dragonborn' },
      content.items,
      defaults,
      [],
      dragonborn,
    );
    expect(selected.racialElement).toBe('water');
    expect(fallback.racialElement).toBeUndefined();
    expect(
      selected.actions.find(({ id }) => id === 'race:dragonborn-elemental-claw')?.damage?.element,
    ).toBe('water');
    expect(
      fallback.actions.find(({ id }) => id === 'race:dragonborn-elemental-claw')?.damage?.element,
    ).toBe('fire');

    const sourcefulRace: RaceDefinition = {
      ...content.races.get('human')!,
      combatStartEffects: [
        {
          id: 'core:blessing',
          category: 'buff',
          potency: 1,
          counter: 1,
          source: { kind: 'item', id: 'item:origin' },
        },
      ],
    };
    const sourcefulActor = createCharacterCombatActor(
      character(),
      content.items,
      defaults,
      [],
      sourcefulRace,
    );
    expect(sourcefulActor.effects[0]?.source).toEqual({ kind: 'item', id: 'item:origin' });
  });

  it('keeps Dragonborn claw backlash and its turn-end Confusion until combat ends', () => {
    const race = content.races.get('dragonborn')!;
    const dragonborn = createCharacterCombatActor(
      { ...character(), raceId: 'dragonborn', racialElement: 'fire' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      race,
      undefined,
      [...content.energies.values()],
    );
    const claw = dragonborn.actions.find(({ id }) => id === 'race:dragonborn-elemental-claw')!;
    dragonborn.actions = [claw];
    dragonborn.actionPriority = [claw.id];
    dragonborn.effects.push({
      id: 'core:charge',
      category: 'buff',
      potency: 10,
      counter: 99,
    });
    const opponent = {
      ...targetDummy(),
      hp: { current: 100_000, maximum: 100_000 },
      nextEventAt: 1_000,
    };
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const initial = createCombatState(
      'dragonborn-claw-backlash-duration',
      [dragonborn, opponent],
      403,
      {},
      [...content.enemyTags.values()],
      statusRegistry,
    );

    const result = advanceCombat(initial, 8_000);
    const dragonbornAfter = result.actors.find(({ id }) => id === dragonborn.id)!;

    expect(dragonbornAfter.effects).toContainEqual(
      expect.objectContaining({
        id: 'race:dragonborn-backlash',
        persistent: true,
        combatOnly: true,
      }),
    );
    expect(
      result.log.some(({ effectsApplied }) =>
        effectsApplied.includes(`${dragonborn.id}:core:stun`),
      ),
    ).toBe(true);
    expect(result.log.some(({ effectsApplied }) => effectsApplied.includes('core:silence'))).toBe(
      true,
    );
    expect(
      result.log.filter(
        ({ actorId, timeMs, effectsApplied }) =>
          actorId === dragonborn.id && timeMs > 0 && effectsApplied.includes('core:confusion'),
      ).length,
    ).toBeGreaterThanOrEqual(4);
  });

  it('adds Mana mastery to combat power and applies the Emitter discount to energy actions', () => {
    const prepared = {
      ...character(),
      energy: {
        affinity: 'mana',
        affinities: ['fire'],
        mastery: { 'mana:fire': 3 },
        reserves: { mana: 30 },
      },
      attributes: {
        ...character().attributes,
        energetic: { mana: 5, spirit: 4 },
      },
      prodigy: { archetype: 'emitter' as const, unlockedAtLevel: 20 },
    };
    const actor = createCharacterCombatActor(
      prepared,
      content.items,
      defaults,
      [],
      content.races.get('human'),
      content.systems,
      [...content.energies.values()],
    );

    expect(actor.energyPower).toBe(12);
    expect(actor.actions.find(({ id }) => id === 'mana:fire-basic')?.cost).toEqual({
      resource: 'mana',
      amount: 50,
    });

    const physicalProdigy = createCharacterCombatActor(
      {
        ...character(),
        level: 20,
        attributes: {
          ...character().attributes,
          physical: { ...character().attributes.physical, strength: 10 },
        },
        prodigy: { archetype: 'physical', unlockedAtLevel: 20 },
      },
      content.items,
      defaults,
      [],
      content.races.get('human'),
      content.systems,
      [...content.energies.values()],
    );
    expect(physicalProdigy.attributes.strength).toBe(12);
  });

  it('applies racial immunity, equipment restrictions, and elemental selection to actors', () => {
    const dwarf = createCharacterCombatActor(
      { ...character(), raceId: 'dwarf' },
      content.items,
      defaults,
      [],
      content.races.get('dwarf'),
    );
    expect(dwarf.statusImmunities).toEqual(
      expect.arrayContaining(['core:confusion', 'core:exhaustion', 'core:haste']),
    );

    const elf = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'elf',
        equipment: { ...character().equipment, chest: 'gear:iron-armor' },
      },
      content.items,
      defaults,
      [],
      content.races.get('elf'),
    );
    expect(elf.equipment.map(({ id }) => id)).not.toContain('gear:iron-armor');

    const elemental = createCharacterCombatActor(
      { ...character(), raceId: 'elemental', racialElement: 'fire' },
      content.items,
      defaults,
      [],
      content.races.get('elemental'),
    );
    expect(elemental.affinityElements).toContain('fire');

    const doll = createCharacterCombatActor(
      { ...character(), id: 'heartless-doll', raceId: 'doll' },
      content.items,
      defaults,
      [],
      content.races.get('doll'),
    );
    doll.hp.current -= 1;
    doll.regenerationPerAction = 10;
    const withoutRegeneration = advanceCombat(
      createCombatState('doll-no-heart-regeneration', [doll, targetDummy()], 314, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(withoutRegeneration.actors.find(({ id }) => id === doll.id)?.hp.current).toBe(
      doll.hp.current,
    );
  });

  it('rejects buffs from other actors but accepts the Doll’s own buffs', () => {
    const race = content.races.get('doll')!;
    const blessing: CombatAction = {
      id: 'test:doll-blessing',
      name: 'Blessing',
      kind: 'support',
      target: 'lowest_ally_hp',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:blessing', category: 'buff', potency: 2, counter: 3 }],
    };
    const externalDoll = createCharacterCombatActor(
      { ...character(), id: 'b-external-doll', raceId: 'doll' },
      content.items,
      defaults,
      [],
      race,
    );
    externalDoll.nextEventAt = 1_000;
    const supporter = {
      ...targetDummy('a-supporter'),
      side: 'party' as const,
      actions: [blessing],
      actionPriority: [blessing.id],
      nextEventAt: 0,
    };
    const enemy = targetDummy('z-opponent');
    const externalResult = advanceCombat(
      createCombatState('doll-external-blessing', [supporter, externalDoll, enemy], 320, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    const selfDoll = createCharacterCombatActor(
      { ...character(), id: 'a-self-doll', raceId: 'doll' },
      content.items,
      defaults,
      [],
      race,
    );
    selfDoll.actions = [{ ...blessing, target: 'self' }];
    selfDoll.actionPriority = [blessing.id];
    const selfResult = advanceCombat(
      createCombatState('doll-self-blessing', [selfDoll, enemy], 321, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(
      externalResult.actors.find(({ id }) => id === externalDoll.id)?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:blessing' }));
    expect(selfResult.actors.find(({ id }) => id === selfDoll.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 2, counter: 3 }),
    );

    const characterWithTransplant = applyRacialTransition(
      {
        ...character(),
        id: 'transplanted-doll',
        raceId: 'doll',
        level: 101,
        inventory: { 'human-heart': 1 },
      },
      race,
      'heart-transplant',
    );
    const transplantedDoll = createCharacterCombatActor(
      characterWithTransplant,
      content.items,
      defaults,
      [],
      race,
    );
    transplantedDoll.hp.current -= 1;
    transplantedDoll.nextEventAt = 1_000;
    const transplantedResult = advanceCombat(
      createCombatState('doll-heart-transplant', [supporter, transplantedDoll, enemy], 322, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(transplantedDoll.statusImmunities).not.toContain('core:confusion');
    expect(transplantedDoll.statusImmunities).not.toContain('core:charm');
    expect(transplantedDoll.disabledInteractionIds).toEqual(
      expect.arrayContaining(['race:doll:external-buff-immunity']),
    );
    expect(transplantedDoll.blockRegeneration).toBe(false);
    expect(transplantedDoll.actions.map(({ id }) => id)).toContain('race:doll-puppeteer-toy');
    expect(
      transplantedResult.actors.find(({ id }) => id === transplantedDoll.id)?.effects,
    ).toContainEqual(expect.objectContaining({ id: 'core:blessing', potency: 2, counter: 3 }));
  });

  it('makes a Fada’s chosen element and its combinations effective on magical attacks', () => {
    const run = (chosenElement: string, attackElement: string) => {
      const id = `test:fairy-${chosenElement}-${attackElement}`;
      const spell: CombatAction = {
        id,
        name: 'Elemental spell',
        kind: 'magic',
        target: 'enemy',
        intervalMs: 1_000,
        accuracy: 1,
        damage: {
          amount: 20,
          channel: 'magical',
          element: attackElement,
          properties: [],
          origin: { kind: 'ability', id },
        },
      };
      const fairy = {
        ...targetDummy(`a-fairy-${chosenElement}-${attackElement}`),
        side: 'party' as const,
        tags: ['race:fairy-elemental-typing'],
        affinityElement: chosenElement,
        actions: [spell],
        actionPriority: [spell.id],
      };
      const result = advanceCombat(
        createCombatState(`fairy-element:${id}`, [fairy, targetDummy(`z-${id}`)], 322, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );
      return result.log.find(({ actorId }) => actorId === fairy.id)?.damageFinal;
    };

    expect(run('fire', 'fire')).toBe(30);
    expect(run('fire', 'fire-air-combustion')).toBe(30);
    expect(run('fire', 'water')).toBe(20);
  });

  it('runs the Demon hearts and Hellblaze through the ordinary combat actor path', () => {
    const demonRace = content.races.get('demon')!;
    const demon = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'demon',
        racialPreferences: { favoriteEmotionStatusId: 'core:terror' },
      },
      content.items,
      defaults,
      [],
      demonRace,
      content.systems,
      [...content.energies.values()],
    );
    const state = createCombatState('demon-hearts-and-hellblaze', [demon, targetDummy()], 314, {}, [
      ...content.enemyTags.values(),
    ]);

    expect(demon).toMatchObject({
      revivalCharges: 7,
      revivalThresholdRatio: 0.5,
      revivalExhaustionEffects: [
        expect.objectContaining({
          id: 'core:painful-wounds',
          category: 'debuff',
          potency: 5,
          counter: 1,
          persistent: true,
          combatOnly: true,
        }),
        expect.objectContaining({
          id: 'core:fragile',
          category: 'debuff',
          potency: 5,
          counter: 1,
          persistent: true,
          combatOnly: true,
        }),
      ],
      actions: expect.arrayContaining([
        expect.objectContaining({
          id: 'race:demon-underworld-coating',
          target: 'self',
          properties: expect.arrayContaining(['requires-charge-2']),
        }),
        expect.objectContaining({
          id: 'race:demon-hellblaze',
          properties: expect.arrayContaining(['requires-charge-4']),
        }),
      ]),
    });
    expect(demon.racialPreferences).toEqual({
      favoriteEmotionStatusId: 'core:terror',
      demonObedience: 'obey',
    });
    expect(demon.actions.find(({ id }) => id === 'base:unarmed-strike')?.properties).toContain(
      'limb-coating',
    );
    expect(demon.policy.rules.map(({ actionId }) => actionId)).toContain(
      'race:demon-underworld-coating',
    );
    expect(state.actors.find(({ id }) => id === demon.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 1 }),
        expect.objectContaining({ id: 'core:blessing' }),
      ]),
    );

    state.actors
      .find(({ id }) => id === demon.id)!
      .effects.find(({ id }) => id === 'core:charge')!.potency = 8;
    const resolved = advanceCombat(state, 8_000);
    expect(resolved.log.some((entry) => entry.actionId === 'race:demon-hellblaze')).toBe(true);
    expect(
      resolved.log.some((entry) => entry.effectsApplied.includes('charge-consumed:core:charge')),
    ).toBe(true);
  });

  it('imbues a Dwarf weapon with the spiritual anchor properties against Ghosts', () => {
    const prepared = {
      ...character(),
      raceId: 'dwarf',
      equipment: { ...character().equipment, primary: 'gear:iron-maul' },
    };
    const dwarf = createCharacterCombatActor(
      prepared,
      content.items,
      defaults,
      [],
      content.races.get('dwarf'),
    );
    const ghost = targetDummy('z-ghost');
    ghost.tags = ['base:ethereal'];
    ghost.speciesId = 'ghost';
    const result = advanceCombat(
      createCombatState('durrin-spiritual-weapon', [dwarf, ghost], 315, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(dwarf.actions[0]?.properties).toEqual(
      expect.arrayContaining(['spiritual', 'anchoring']),
    );
    expect(result.actors.find(({ id }) => id === 'z-ghost')?.hp.current).toBeLessThan(
      ghost.hp.maximum,
    );
  });

  it('automatically charges and spends an Oni Kekkijutsu to inflict its canonical wounds', () => {
    const oni = createCharacterCombatActor(
      { ...character(), raceId: 'oni' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('oni'),
    );
    const dummy = targetDummy();
    const result = advanceCombat(
      createCombatState('oni-kekkijutsu-auto', [oni, dummy], 315, {}, [
        ...content.enemyTags.values(),
      ]),
      20_000,
    );

    expect(oni.actions).toContainEqual(
      expect.objectContaining({
        id: 'race:oni-kekkijutsu',
        properties: expect.arrayContaining(['requires-charge-4']),
        effects: expect.arrayContaining([
          expect.objectContaining({ id: 'core:bleeding', potency: 15, counter: 1 }),
          expect.objectContaining({ id: 'core:painful-wounds', potency: 5, counter: 3 }),
        ]),
      }),
    );
    expect(
      result.log.some(
        (entry) =>
          entry.actionId === 'race:oni-kekkijutsu' &&
          entry.effectsApplied.includes('core:bleeding') &&
          entry.effectsApplied.includes('core:painful-wounds'),
      ),
    ).toBe(true);
    expect(
      result.log.some((entry) => entry.effectsApplied.includes('charge-consumed:core:charge')),
    ).toBe(true);
  });

  it('carries the Oni hunger penalty into combat and reduces healing until fed', () => {
    const humanMeatNeed = content.races
      .get('oni')!
      .racialMechanics!.needs.find(({ id }) => id === 'human-flesh')!;
    const oniCharacter = {
      ...character(),
      raceId: 'oni',
      extensions: {
        ...character().extensions,
        racialNeeds: {
          'human-flesh': {
            fedAt: 1_000,
            observedAt: 1_000 + humanMeatNeed.intervalMs,
            missedIntervals: 1,
          },
        },
      },
    };
    const oni = createCharacterCombatActor(
      oniCharacter,
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('oni'),
    );
    oni.hp = { current: 50, maximum: 100 };
    oni.actions = [];
    const healing: CombatAction = {
      id: 'test:heal-starved-oni',
      name: 'Heal starving Oni',
      kind: 'heal',
      target: 'lowest_ally_hp',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 25,
    };
    const healer = {
      ...targetDummy('a-healer'),
      side: 'party' as const,
      hp: { current: 100, maximum: 100 },
      actions: [healing],
      actionPriority: [healing.id],
    };
    const result = advanceCombat(
      createCombatState('oni-hunger-combat', [healer, oni, targetDummy()], 319, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(oni.effects).toContainEqual(
      expect.objectContaining({ id: 'core:painful-wounds', potency: 1, persistent: true }),
    );
    expect(result.log.find(({ actionId }) => actionId === healing.id)?.hpChange).toEqual({
      before: 50,
      after: 72,
    });
  });

  it('grants two Chakra charges per hit and automatically burns and confuses with a will-o-wisp', () => {
    const kitsune = createCharacterCombatActor(
      { ...character(), raceId: 'kitsune' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    const initial = createCombatState('kitsune-will-o-wisp', [kitsune, targetDummy()], 321, {}, [
      ...content.enemyTags.values(),
    ]);
    const firstHit = advanceCombat(initial, 0);
    const chargedKitsune = firstHit.actors.find(({ id }) => id === kitsune.id)!;
    expect(chargedKitsune.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charge', potency: 2 }),
        expect.objectContaining({ id: 'core:haste', potency: 2 }),
      ]),
    );
    const result = advanceCombat(firstHit, 4_000);

    expect(kitsune.actions).toContainEqual(
      expect.objectContaining({
        id: 'race:kitsune-will-o-wisp',
        properties: expect.arrayContaining(['requires-charge-2', 'energy']),
        effects: expect.arrayContaining([
          expect.objectContaining({ id: 'core:burn', potency: 6, counter: 3 }),
          expect.objectContaining({ id: 'core:confusion', potency: 6, counter: 3 }),
        ]),
      }),
    );
    expect(
      result.log.some(
        (entry) =>
          entry.actionId === 'race:kitsune-will-o-wisp' &&
          entry.effectsApplied.includes('core:burn') &&
          entry.effectsApplied.includes('core:confusion'),
      ),
    ).toBe(true);
    expect(
      result.log.some((entry) => entry.effectsApplied.includes('charge-consumed:core:charge')),
    ).toBe(true);
  });

  it('chooses Kage Charm or Terror from target HP and spends eight Chakra', () => {
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'kage-kitsune', raceId: 'kitsune' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    const chargedKitsune = {
      ...kitsune,
      effects: [{ id: 'core:charge', category: 'buff' as const, potency: 8, counter: 99 }],
    };
    const resolveAgainst = (hp: number) =>
      advanceCombat(
        createCombatState(
          `kitsune-kage-target:${hp}`,
          [
            chargedKitsune,
            {
              ...targetDummy(),
              hp: { current: hp, maximum: 100 },
              nextEventAt: 10_000,
            },
          ],
          914,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );

    const charm = resolveAgainst(40);
    const terror = resolveAgainst(100);

    expect(charm.log[0]?.actionId).toBe('race:kitsune-kage-charm');
    expect(charm.actors.find(({ id }) => id === 'z-dummy')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charm', potency: 16, counter: 1 }),
    );
    expect(charm.actors.find(({ id }) => id === 'player:kage-kitsune')?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(terror.log[0]?.actionId).toBe('race:kitsune-kage-terror');
    expect(terror.actors.find(({ id }) => id === 'z-dummy')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', potency: 16, counter: 1 }),
    );
  });

  it('spends eight Chakra to evade at most three incoming attacks per combat', () => {
    const incoming: CombatAction = {
      id: 'test:kage-incoming-attack',
      name: 'Incoming attack',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'test:kage-incoming-attack' },
      },
      cost: { resource: 'mana', amount: 1 },
    };
    const kitsune = {
      ...createCharacterCombatActor(
        { ...character(), id: 'kage-evader', raceId: 'kitsune' },
        content.items,
        defaults,
        [],
        content.races.get('kitsune'),
      ),
      effects: [{ id: 'core:charge', category: 'buff' as const, potency: 32, counter: 99 }],
      nextEventAt: 10_000,
    };
    const attacker = { ...targetDummy('a-attacker', incoming), energy: { mana: 4 } };
    const result = advanceCombat(
      createCombatState('kitsune-kage-three-illusions', [kitsune, attacker], 915, {}, [
        ...content.enemyTags.values(),
      ]),
      3,
    );
    const attacks = result.log.filter((entry) => entry.actorId === attacker.id);

    expect(attacks).toHaveLength(4);
    expect(attacks.slice(0, 3).every((entry) => entry.evaded)).toBe(true);
    expect(attacks[3]?.evaded).toBe(false);
    expect(attacks[0]?.effectsApplied).toContain('charge-consumed:core:charge');
    expect(attacks[0]?.resourceChanges).toContainEqual(
      expect.objectContaining({ actorId: attacker.id, resource: 'mana', before: 4, after: 3 }),
    );
    expect(result.actors.find(({ id }) => id === kitsune.id)?.hp.current).toBe(25);
    expect(result.actors.find(({ id }) => id === kitsune.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 8 }),
    );

    const exactCostKitsune = {
      ...kitsune,
      id: 'player:kage-exact-cost',
      effects: [{ id: 'core:charge', category: 'buff' as const, potency: 8, counter: 99 }],
    };
    const exactCostResult = advanceCombat(
      createCombatState('kitsune-kage-exact-illusion-cost', [exactCostKitsune, attacker], 916, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(exactCostResult.log[0]).toMatchObject({ evaded: true, damageFinal: 0 });
    expect(
      exactCostResult.actors.find(({ id }) => id === exactCostKitsune.id)?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:charge' }));
  });

  it('summons the ninth-tail sphere with its selected element and configured size', () => {
    const kitsune = createCharacterCombatActor(
      {
        ...character(),
        id: 'kitsune-sphere-size',
        raceId: 'kitsune',
        level: 800,
        racialElement: 'water',
        extensions: {
          ...character().extensions,
          racialSummonSizes: { 'kitsune:kurama-sphere-size': 4.5 },
        },
      },
      content.items,
      defaults,
      [],
      content.races.get('kitsune'),
    );
    const sphere = kitsune.actions.find(({ id }) => id === 'race:kitsune-kurama-sphere');

    expect(sphere).toMatchObject({
      kind: 'summon',
      target: 'self',
      summon: {
        name: 'Esfera Elemental da Nona Cauda',
        heightMeters: 4.5,
        damage: { element: 'water', amount: 35 },
      },
    });
  });

  it('runs the configurable sphere as an automatic fighter in combat', () => {
    const kitsune = createCharacterCombatActor(
      {
        ...character(),
        id: 'kitsune-sphere-combat',
        raceId: 'kitsune',
        level: 800,
        racialElement: 'water',
        extensions: {
          ...character().extensions,
          racialSummonSizes: { 'kitsune:kurama-sphere-size': 4.5 },
        },
      },
      content.items,
      defaults,
      [],
      content.races.get('kitsune'),
    );
    const sphereAction = kitsune.actions.find(({ id }) => id === 'race:kitsune-kurama-sphere')!;
    const initial = createCombatState(
      'kitsune-sphere-automatic-combat',
      [{ ...kitsune, actions: [sphereAction], actionPriority: [sphereAction.id] }, targetDummy()],
      918,
      {},
      [...content.enemyTags.values()],
    );

    const result = advanceCombat(initial, 2_000);
    const sphere = result.actors.find(({ speciesId }) => speciesId === 'kitsune:kurama-sphere');

    expect(sphere).toMatchObject({
      name: 'Esfera Elemental da Nona Cauda',
      heightMeters: 4.5,
      summonedBy: kitsune.id,
      actions: [expect.objectContaining({ damage: expect.objectContaining({ element: 'water' }) })],
    });
    expect(result.log.some(({ kind }) => kind === 'summon')).toBe(true);
    expect(result.log.some(({ actorId }) => actorId === sphere?.id)).toBe(true);
    expect(result.actors.find(({ id }) => id === 'z-dummy')?.hp.current).toBeLessThan(10_000);
  });

  it('keeps one sphere per action without blocking a different summoned ally', () => {
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'kitsune-sphere-uniqueness', raceId: 'kitsune', level: 800 },
      content.items,
      defaults,
      [],
      content.races.get('kitsune'),
    );
    const sphereAction = kitsune.actions.find(({ id }) => id === 'race:kitsune-kurama-sphere')!;
    const unrelatedSummon: CombatActor = {
      ...targetDummy('party:unrelated-summon'),
      name: 'Other summon',
      side: 'party',
      speciesId: 'mod:other-summon',
      actions: [],
      actionPriority: [],
      summonedBy: kitsune.id,
      summonedByActionId: 'mod:other-summon-action',
    };
    const legacySummon: CombatActor = {
      ...targetDummy('party:legacy-summon'),
      name: 'Legacy summon without action id',
      side: 'party',
      speciesId: 'mod:legacy-summon',
      actions: [],
      actionPriority: [],
      summonedBy: kitsune.id,
    };
    const unrelatedState = createCombatState(
      'kitsune-sphere-with-other-summon',
      [
        { ...kitsune, actions: [sphereAction], actionPriority: [sphereAction.id] },
        unrelatedSummon,
        legacySummon,
        targetDummy(),
      ],
      919,
      {},
      [...content.enemyTags.values()],
    );
    const withOtherSummon = advanceCombat(unrelatedState, 0);

    expect(withOtherSummon.log.some(({ kind }) => kind === 'summon')).toBe(true);
    expect(
      withOtherSummon.actors.filter(({ speciesId }) => speciesId === 'kitsune:kurama-sphere'),
    ).toHaveLength(1);

    const activeSphere: CombatActor = {
      ...targetDummy('party:existing-sphere'),
      name: 'Existing sphere',
      side: 'party',
      speciesId: 'kitsune:kurama-sphere',
      actions: [],
      actionPriority: [],
      summonedBy: kitsune.id,
      summonedByActionId: sphereAction.id,
    };
    const existingSphereState = createCombatState(
      'kitsune-sphere-already-active',
      [
        { ...kitsune, actions: [sphereAction], actionPriority: [sphereAction.id] },
        activeSphere,
        targetDummy(),
      ],
      920,
      {},
      [...content.enemyTags.values()],
    );
    const withExistingSphere = advanceCombat(existingSphereState, 0);

    expect(withExistingSphere.log.some(({ kind }) => kind === 'summon')).toBe(false);
    expect(
      withExistingSphere.actors.filter(({ speciesId }) => speciesId === 'kitsune:kurama-sphere'),
    ).toHaveLength(1);
  });

  it('reacts to mental states and metal contact, and unlocks Kurama effects by level', () => {
    const kitsuneRace = content.races.get('kitsune')!;
    const kitsune = {
      ...createCharacterCombatActor(
        { ...character(), id: 'kitsune', raceId: 'kitsune', level: 600 },
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [],
        kitsuneRace,
      ),
      nextEventAt: 10_000,
    };
    const metalConfusion: CombatAction = {
      id: 'test:metal-confusion',
      name: 'Iron Confusion',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 0,
        channel: 'physical',
        properties: ['iron', 'reach'],
        origin: { kind: 'ability', id: 'test:metal-confusion' },
      },
      effects: [
        { id: 'core:confusion', category: 'dot', potency: 2, counter: 4 },
        { id: 'core:taunt', category: 'control', potency: 2, counter: 4 },
      ],
    };
    const initial = createCombatState(
      'kitsune-paranoia-metal-contact',
      [targetDummy('a-metal-attacker', metalConfusion), kitsune],
      912,
      {},
      [...content.enemyTags.values()],
    );
    const hit = advanceCombat(initial, 0);
    const affectedKitsune = hit.actors.find(({ id }) => id === kitsune.id)!;

    expect(affectedKitsune.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:confusion', potency: 2, counter: 8 }),
        expect.objectContaining({ id: 'core:taunt', potency: 2, counter: 8 }),
        expect.objectContaining({ id: 'core:rupture', potency: 1, counter: 1 }),
        expect.objectContaining({ id: 'core:burn', potency: 1, counter: 1 }),
        expect.objectContaining({ id: 'core:painful-wounds', potency: 5, counter: 4 }),
      ]),
    );
    expect(kitsune.level).toBe(600);
    expect(kitsune.actions).toContainEqual(
      expect.objectContaining({ id: 'race:kitsune-kurama-taunt', requiredLevel: 400 }),
    );
    expect(kitsune.actions).toContainEqual(
      expect.objectContaining({ id: 'race:kitsune-kurama-will-o-wisp', requiredLevel: 600 }),
    );
    expect(kitsune.actions).toContainEqual(
      expect.objectContaining({ id: 'race:kitsune-kurama-sphere', requiredLevel: 800 }),
    );
  });

  it('caps Kurama Chakra at twenty only from the eighth tail milestone', () => {
    const makeChargeAtLevel = (level: number) => {
      const kitsune = {
        ...createCharacterCombatActor(
          { ...character(), id: `kitsune-charge-cap-${level}`, raceId: 'kitsune', level },
          content.items,
          defaults,
          [],
          content.races.get('kitsune'),
        ),
        effects: [{ id: 'core:charge', category: 'buff' as const, potency: 25, counter: 99 }],
      };
      const state = createCombatState(
        `kitsune-charge-cap:${level}`,
        [kitsune, targetDummy()],
        917,
        {},
        [...content.enemyTags.values()],
      );
      const effect = state.actors.find(({ id }) => id === kitsune.id)?.effects[0];
      return effect && { potency: effect.potency, counter: effect.counter };
    };

    expect(makeChargeAtLevel(699)).toEqual({ potency: 25, counter: 99 });
    expect(makeChargeAtLevel(700)).toEqual({ potency: 20, counter: 10 });

    const kitsuneDefinition = content.races.get('kitsune')!;
    const singleCaps = createCharacterCombatActor(
      { ...character(), id: 'kitsune-single-status-caps', raceId: 'kitsune', level: 700 },
      content.items,
      defaults,
      [],
      {
        ...kitsuneDefinition,
        racialMechanics: {
          ...kitsuneDefinition.racialMechanics!,
          statusCapMilestones: [
            {
              id: 'test:potency-cap-only',
              requiredLevel: 100,
              statusId: 'core:charge',
              maxPotency: 12,
            },
            {
              id: 'test:duration-cap-only',
              requiredLevel: 100,
              statusId: 'core:burn',
              maxDuration: 4,
            },
          ],
        },
      },
    );
    expect(singleCaps.statusPotencyCaps).toEqual({ 'core:charge': 12 });
    expect(singleCaps.statusDurationCaps).toEqual({ 'core:burn': 4 });

    const chargeStatus = {
      id: 'core:charge',
      category: 'buff' as const,
      potency: 25,
      counter: 99,
    };
    const charger: CombatAction = {
      id: 'test:apply-charge',
      name: 'Apply charge',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['ranged'],
      effects: [chargeStatus],
    };
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'kitsune-charge-cap-application', raceId: 'kitsune', level: 700 },
      content.items,
      defaults,
      [],
      content.races.get('kitsune'),
    );
    const applied = advanceCombat(
      createCombatState(
        'kitsune-charge-cap-application',
        [targetDummy('a-charger', charger), { ...kitsune, nextEventAt: 10_000 }],
        918,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    expect(applied.actors.find(({ id }) => id === kitsune.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 20, counter: 10 }),
    );
  });

  it('applies sixth and seventh tail status interactions to a Fogo-fátuo target', () => {
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'kitsune', raceId: 'kitsune', level: 600 },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    const target = { ...targetDummy(), nextEventAt: 10_000 };
    const firstHit = advanceCombat(
      createCombatState('kitsune-kurama-seventh-tail', [kitsune, target], 913, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    const result = advanceCombat(firstHit, 3_000);
    const affectedTarget = result.actors.find(({ id }) => id === target.id)!;
    expect(result.log.some((entry) => entry.actionId === 'race:kitsune-kurama-will-o-wisp')).toBe(
      true,
    );
    expect(affectedTarget.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:burn', potency: 6, counter: 9 }),
        expect.objectContaining({ id: 'core:confusion', potency: 6, counter: 9 }),
        expect.objectContaining({ id: 'core:fragile', potency: 3, counter: 1 }),
        expect.objectContaining({ id: 'core:painful-wounds', potency: 4, counter: 1 }),
      ]),
    );
    const chargeAfterSeventhTail = advanceCombat(firstHit, 1_200).actors.find(
      ({ id }) => id === kitsune.id,
    );
    expect(chargeAfterSeventhTail?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 4, counter: 1 }),
    );
  });

  it('limits Kurama’s six additional Fogo-fátuo turns to the seventh-tail technique', () => {
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'kitsune-other-fire-source', raceId: 'kitsune', level: 600 },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    const unrelatedBurn: CombatAction = {
      id: 'test:kitsune-unrelated-burn',
      name: 'Chama emprestada',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      effects: [{ id: 'core:burn', category: 'dot', potency: 2, counter: 2 }],
    };
    kitsune.actions = [unrelatedBurn];
    kitsune.actionPriority = [unrelatedBurn.id];
    const target = { ...targetDummy('z-unrelated-burn-target'), nextEventAt: 10_000 };

    const result = advanceCombat(
      createCombatState('kitsune-seventh-tail-duration-scope', [kitsune, target], 927, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.actors.find(({ id }) => id === target.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:burn', potency: 2, counter: 2 }),
    );
  });

  it.each([
    { statusId: 'core:charm', category: 'control' as const },
    { statusId: 'core:confusion', category: 'dot' as const },
    { statusId: 'core:terror', category: 'control' as const },
  ])('prioritizes $statusId targets for the seventh-tail Fogo-fátuo', ({ statusId, category }) => {
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'kitsune-seventh-tail-targeting', raceId: 'kitsune', level: 600 },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    kitsune.effects = [{ id: 'core:charge', category: 'buff', potency: 2, counter: 3 }];
    const plainTarget = targetDummy('a-plain-target');
    const mentalTarget = {
      ...targetDummy('z-mental-target'),
      effects: [{ id: statusId, category, potency: 1, counter: 3 }],
    };
    const initial = advanceCombat(
      createCombatState(
        'kitsune-seventh-tail-targeting',
        [kitsune, plainTarget, mentalTarget],
        928,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );
    const result = advanceCombat(initial, 2_000);

    expect(
      result.log.find(({ actionId }) => actionId === 'race:kitsune-kurama-will-o-wisp'),
    ).toMatchObject({ actorId: kitsune.id, targetId: mentalTarget.id });
  });

  it('spends eight Charge to apply Terror 20/1 with the Beast', () => {
    const race = content.races.get('beast')!;
    const beast = createCharacterCombatActor(
      { ...character(), id: 'beast-with-eight-charge', raceId: 'beast' },
      content.items,
      defaults,
      [],
      race,
    );
    const charge = content.effects.get('core:charge')!;
    beast.effects = [
      {
        id: charge.id,
        category: 'buff',
        potency: 8,
        counter: 99,
        sourceActorId: beast.id,
        mechanics: charge.payload.mechanics as CombatStatusMechanics,
      },
    ];
    const target = { ...targetDummy('beast-fear-target'), nextEventAt: 10_000 };
    const state = createCombatState(
      'beast-evolution-terror',
      [beast, target],
      915,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const opening = advanceCombat(state, 3_000);
    expect(opening.log.some((entry) => entry.actionId === 'race:beast-confrontation-terror')).toBe(
      false,
    );
    const result = advanceCombat(opening, 4_000);
    const beastAction = result.log.find(
      (entry) => entry.actionId === 'race:beast-confrontation-terror',
    );
    const resolvedTarget = result.actors.find(({ id }) => id === target.id)!;
    const resolvedBeast = result.actors.find(({ id }) => id === beast.id)!;

    expect(beastAction).toMatchObject({
      actorId: beast.id,
      targetId: target.id,
      effectsApplied: expect.arrayContaining(['charge-consumed:core:charge']),
    });
    expect(resolvedTarget.effects).toContainEqual(
      expect.objectContaining({ id: 'core:terror', potency: 20, counter: 1 }),
    );
    expect(resolvedBeast.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 1, counter: 96 }),
    );
  });

  it('spends four Charge on the Beast’s next attack to purge buffs or apply Fragile', () => {
    const race = content.races.get('beast')!;
    const charge = content.effects.get('core:charge')!;
    const run = (id: string, effects: CombatActor['effects']) => {
      const beast = createCharacterCombatActor(
        { ...character(), id, raceId: 'beast' },
        content.items,
        defaults,
        [],
        race,
      );
      beast.effects = [
        {
          id: charge.id,
          category: 'buff',
          potency: 4,
          counter: 99,
          sourceActorId: beast.id,
          mechanics: charge.payload.mechanics as CombatStatusMechanics,
        },
      ];
      const target = {
        ...targetDummy(`${id}-target`),
        effects,
        nextEventAt: 10_000,
      };
      const state = createCombatState(
        id,
        [beast, target],
        918,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      );
      const opening = advanceCombat(state, 3_000);
      expect(
        opening.log.some((entry) => entry.actionId?.startsWith('race:beast-confrontation-')),
      ).toBe(false);
      return advanceCombat(opening, 4_000);
    };

    const purged = run('beast-four-charge-purge', [
      { id: 'test:blessing', category: 'buff', potency: 1, counter: 5 },
      { id: 'test:curse', category: 'debuff', potency: 1, counter: 5 },
    ]);
    const purgeAttack = purged.log.find(
      (entry) => entry.actionId === 'race:beast-confrontation-purge',
    );
    expect(purgeAttack).toMatchObject({
      actorId: 'player:beast-four-charge-purge',
      targetId: 'beast-four-charge-purge-target',
      hit: true,
      damageFinal: expect.any(Number),
      effectsApplied: expect.arrayContaining([
        'charge-consumed:core:charge',
        'removed:test:blessing',
      ]),
    });
    expect(purgeAttack?.damageFinal).toBeGreaterThan(0);
    expect(purged.actors[1]?.effects).toContainEqual(
      expect.objectContaining({ id: 'test:curse', category: 'debuff' }),
    );
    expect(purged.actors[1]?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'test:blessing', category: 'buff' }),
    );

    const weakened = run('beast-four-charge-fragile', []);
    const fragileAttack = weakened.log.find(
      (entry) => entry.actionId === 'race:beast-confrontation-fragile',
    );
    expect(fragileAttack).toMatchObject({
      actorId: 'player:beast-four-charge-fragile',
      targetId: 'beast-four-charge-fragile-target',
      hit: true,
      damageFinal: expect.any(Number),
      effectsApplied: expect.arrayContaining(['charge-consumed:core:charge']),
    });
    expect(fragileAttack?.damageFinal).toBeGreaterThan(0);
    expect(weakened.actors[1]?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', category: 'debuff', potency: 4, counter: 4 }),
    );

    const equippedBeast = createCharacterCombatActor(
      {
        ...character(),
        id: 'beast-with-iron-maul',
        raceId: 'beast',
        equipment: { ...character().equipment, primary: 'gear:iron-maul' },
      },
      content.items,
      defaults,
      [],
      race,
    );
    const equippedBasicAttack = equippedBeast.actions.find(({ id }) => id === 'gear:iron-maul')!;
    const inheritedAttack = equippedBeast.actions.find(
      ({ id }) => id === 'race:beast-confrontation-purge',
    )!;
    expect(inheritedAttack).toMatchObject({
      accuracy: equippedBasicAttack.accuracy,
      intervalMs: equippedBasicAttack.intervalMs,
      damage: {
        amount: equippedBasicAttack.damage?.amount,
        channel: equippedBasicAttack.damage?.channel,
        subtype: equippedBasicAttack.damage?.subtype,
        origin: equippedBasicAttack.damage?.origin,
      },
    });
  });

  it('inherits the basic attack profile when a racial attack omits its property lists', () => {
    const race = {
      ...content.races.get('human')!,
      combatActions: [
        {
          id: 'race:propertyless-inherited-strike',
          name: 'Inherited strike',
          kind: 'attack' as const,
          target: 'enemy' as const,
          intervalMs: 2_000,
          accuracy: 0.5,
          inheritBasicAttack: true,
        },
      ],
    };

    const authoredAdditionalAction = {
      id: 'ability:propertyless-inherited-strike',
      name: 'Additional inherited strike',
      kind: 'attack' as const,
      target: 'enemy' as const,
      intervalMs: 2_000,
      accuracy: 0.5,
      inheritBasicAttack: true,
    };
    const actor = createCharacterCombatActor(
      character(),
      content.items,
      defaults,
      [authoredAdditionalAction],
      race,
    );
    const inherited = actor.actions.find(({ id }) => id === 'race:propertyless-inherited-strike');
    const inheritedAdditional = actor.actions.find(
      ({ id }) => id === 'ability:propertyless-inherited-strike',
    );

    expect(inherited).toMatchObject({
      accuracy: defaults.accuracy,
      intervalMs: defaults.intervalMs,
      properties: ['unarmed', 'racial'],
      damage: { properties: ['unarmed', 'racial'] },
    });
    expect(inheritedAdditional).toMatchObject({
      accuracy: defaults.accuracy,
      intervalMs: defaults.intervalMs,
      properties: ['unarmed'],
      damage: { properties: ['unarmed'] },
    });
  });

  it('does not schedule Beast terror before eight Charge are available', () => {
    const race = content.races.get('beast')!;
    const beast = createCharacterCombatActor(
      { ...character(), id: 'beast-with-seven-charge', raceId: 'beast' },
      content.items,
      defaults,
      [],
      race,
    );
    const charge = content.effects.get('core:charge')!;
    beast.effects = [
      {
        id: charge.id,
        category: 'buff',
        potency: 7,
        counter: 99,
        sourceActorId: beast.id,
        mechanics: charge.payload.mechanics as CombatStatusMechanics,
      },
    ];
    const target = { ...targetDummy('beast-fear-target-with-seven'), nextEventAt: 10_000 };
    const result = advanceCombat(
      createCombatState(
        'beast-evolution-terror-insufficient-charge',
        [beast, target],
        916,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()] as unknown as CombatStatusDefinition[],
      ),
      0,
    );

    expect(result.log.some((entry) => entry.actionId === 'race:beast-confrontation-terror')).toBe(
      false,
    );
    expect(result.actors.find(({ id }) => id === beast.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:charge', potency: 7 }),
    );
  });

  it('spends four Chakra to teleport next to a distant combat target', () => {
    const kitsune = createCharacterCombatActor(
      { ...character(), id: 'far-kitsune', raceId: 'kitsune' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('kitsune'),
    );
    const chargeMechanics: CombatStatusMechanics = {
      durationUnit: 'turns',
      operations: [{ trigger: 'turn_end', operation: 'decay', counter: { mode: 'subtract' } }],
      actionRules: {
        grantsForProperties: [
          'requires-charge-2',
          'requires-charge-4',
          'requires-charge-8',
          'requires-charge-10',
        ],
        consumePotencyForProperties: {
          'requires-charge-2': 2,
          'requires-charge-4': 4,
          'requires-charge-8': 8,
          'requires-charge-10': 10,
        },
      },
    };
    kitsune.effects = [
      { id: 'core:charge', category: 'buff', potency: 4, counter: 99, mechanics: chargeMechanics },
    ];
    const target = {
      ...targetDummy('z-far-target'),
      position: { x: 10, y: 0 },
      nextEventAt: 10_000,
    };
    const result = advanceCombat(
      createCombatState(
        'kitsune-kage-teleport',
        [kitsune, target],
        914,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(result.log[0]).toMatchObject({
      actionId: 'race:kitsune-kage-teleport',
      effectsApplied: expect.arrayContaining(['charge-consumed:core:charge']),
    });
    expect(result.actors.find(({ id }) => id === kitsune.id)).toMatchObject({
      movementState: 'teleported',
      position: { x: 9, y: 0 },
      effects: [],
    });
  });

  it('makes Giant heavy weapons fragment and doubles non-Earth elemental resource costs', () => {
    const giantRace = content.races.get('giant')!;
    const makeElementalAction = (element: 'fire' | 'earth'): CombatAction => ({
      id: `test:giant-${element}-technique`,
      name: `${element} technique`,
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      cost: { resource: 'mana', amount: 5 },
      properties: ['energy', 'elemental'],
      damage: {
        amount: 10,
        channel: 'magical',
        element,
        properties: ['elemental'],
        origin: { kind: 'ability', id: `test:giant-${element}-technique` },
      },
    });
    const fire = makeElementalAction('fire');
    const giant = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'giant',
        equipment: { ...character().equipment, primary: 'gear:iron-maul' },
      },
      content.items,
      defaults,
      [fire],
      giantRace,
    );
    giant.actionPriority = [fire.id, 'gear:iron-maul'];
    const fireResult = advanceCombat(
      createCombatState('giant-fire-cost', [giant, targetDummy()], 316, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(giant.elementalCostMultipliers).toEqual({ '*': 2, earth: 1 });
    expect(fireResult.log.find(({ actionId }) => actionId === fire.id)?.resourceChanges).toEqual([
      expect.objectContaining({ resource: 'mana', before: 30, after: 20 }),
    ]);

    const earth = makeElementalAction('earth');
    const earthActor = createCharacterCombatActor(
      { ...character(), raceId: 'giant' },
      content.items,
      defaults,
      [earth],
      giantRace,
    );
    earthActor.actionPriority = [earth.id];
    const earthResult = advanceCombat(
      createCombatState('giant-earth-cost', [earthActor, targetDummy()], 317, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(earthResult.log.find(({ actionId }) => actionId === earth.id)?.resourceChanges).toEqual([
      expect.objectContaining({ resource: 'mana', before: 30, after: 25 }),
    ]);
    expect(
      earthResult.log.find(({ actionId }) => actionId === earth.id)?.damageFinal,
    ).toBeGreaterThan(fireResult.log.find(({ actionId }) => actionId === fire.id)!.damageFinal);
    const mixedEarth = {
      ...makeElementalAction('fire'),
      id: 'test:giant-mixed-earth-technique',
      damage: {
        ...makeElementalAction('fire').damage!,
        elements: ['fire', 'earth'],
      },
    };
    const mixedEarthGiant = createCharacterCombatActor(
      { ...character(), raceId: 'giant' },
      content.items,
      defaults,
      [mixedEarth],
      giantRace,
    );
    mixedEarthGiant.actionPriority = [mixedEarth.id];
    const mixedEarthResult = advanceCombat(
      createCombatState('giant-mixed-earth', [mixedEarthGiant, targetDummy()], 320, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(
      mixedEarthResult.log.find(({ actionId }) => actionId === mixedEarth.id)?.damageFinal,
    ).toBeGreaterThan(fireResult.log.find(({ actionId }) => actionId === fire.id)!.damageFinal);
    const hammerGiant = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'giant',
        equipment: { ...character().equipment, primary: 'gear:iron-maul' },
      },
      content.items,
      defaults,
      [],
      giantRace,
    );
    const weaponResult = advanceCombat(
      createCombatState('giant-heavy-weapon', [hammerGiant, targetDummy()], 318, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(
      weaponResult.log.find(
        ({ actorId, actionId }) => actorId === hammerGiant.id && actionId === 'gear:iron-maul',
      )?.effectsApplied,
    ).toContain('z-dummy:core:fragmentation');
  });

  it('scales Jotun Body attack and protection from the character’s saved height', () => {
    const giantRace = content.races.get('giant')!;
    const makeGiant = (heightMeters?: number) =>
      createCharacterCombatActor(
        {
          ...character(),
          raceId: 'giant',
          extensions:
            heightMeters === undefined
              ? character().extensions
              : { ...character().extensions, giantHeightMeters: heightMeters },
        },
        content.items,
        defaults,
        [],
        giantRace,
      );

    expect(makeGiant().effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 1, persistent: true }),
        expect.objectContaining({ id: 'core:protection', potency: 1, persistent: true }),
      ]),
    );
    expect(makeGiant(8).effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:attack-increase', potency: 4, persistent: true }),
        expect.objectContaining({ id: 'core:protection', potency: 2, persistent: true }),
      ]),
    );

    const damageAtHeight = (heightMeters: number) => {
      const actor = makeGiant(heightMeters);
      const result = advanceCombat(
        createCombatState(
          `giant-height-damage:${heightMeters}`,
          [actor, targetDummy(`giant-height-target:${heightMeters}`)],
          319,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return (
        result.log.find(({ actorId, kind }) => actorId === actor.id && kind === 'attack')
          ?.damageFinal ?? 0
      );
    };
    expect(damageAtHeight(8)).toBeGreaterThan(damageAtHeight(5));
  });

  it('makes Giant virtual slowness affect accuracy and cadence without changing speed or raw damage', () => {
    const giantRace = content.races.get('giant')!;
    const attack: CombatAction = {
      id: 'test:giant-heavy-strike',
      name: 'Heavy strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 100,
        channel: 'physical',
        subtype: 'crushing',
        properties: [],
        origin: { kind: 'ability', id: 'test:giant-heavy-strike' },
      },
    };
    const resolve = (heightMeters: number, seed: number) => {
      const combatant = createCharacterCombatActor(
        {
          ...character(),
          raceId: 'giant',
          extensions: { ...character().extensions, giantHeightMeters: heightMeters },
        },
        content.items,
        { accuracy: 1, intervalMs: 1_000 },
        [attack],
        giantRace,
      );
      combatant.actionPriority = [attack.id];
      const result = advanceCombat(
        createCombatState(
          `giant-virtual-slowness:${heightMeters}:${seed}`,
          [combatant, targetDummy(`giant-slow-target:${heightMeters}:${seed}`)],
          seed,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()] as unknown as CombatStatusDefinition[],
        ),
        0,
      );
      return {
        actor: result.actors.find(({ id }) => id === combatant.id)!,
        attackLog: result.log.find(
          ({ actorId, actionId }) => actorId === combatant.id && actionId === attack.id,
        )!,
      };
    };

    const minimumHeight = resolve(5, 9_728);
    const taller = resolve(8, 9_728);
    expect(minimumHeight.attackLog.hit).toBe(true);
    expect(taller.attackLog.hit).toBe(false);
    expect(taller.actor.attributes).toMatchObject({ speed: 12, precision: 4 });
    expect(taller.actor.nextEventAt).toBeGreaterThan(minimumHeight.actor.nextEventAt!);
    expect(resolve(8, 319).attackLog.damageFinal).toBe(resolve(5, 319).attackLog.damageFinal);
  });

  it('makes Giant ground steps stun smaller grounded enemies every fifth action and weaken them between', () => {
    const giantRace = content.races.get('giant')!;
    const step: CombatAction = {
      id: 'test:giant-step',
      name: 'Heavy step',
      kind: 'move',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      movement: { kind: 'advance', distance: 0 },
    };
    const giant = createCharacterCombatActor(
      { ...character(), raceId: 'giant' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [step],
      giantRace,
    );
    giant.actionPriority = [step.id];
    const grounded = { ...targetDummy('grounded'), nextEventAt: 100_000 };
    const airborne = {
      ...targetDummy('airborne'),
      movementState: 'airborne',
      nextEventAt: 100_000,
      tags: ['base:flying'],
    };
    const colossal = {
      ...targetDummy('colossal'),
      nextEventAt: 100_000,
      tags: ['base:colossal'],
    };
    const initial = createCombatState(
      'giant-earthquake',
      [giant, grounded, airborne, colossal],
      321,
      {},
      [...content.enemyTags.values()],
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const firstStep = advanceCombat(initial, 0);
    expect(firstStep.actors.find(({ id }) => id === grounded.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:stun', potency: 1 })]),
    );
    for (const targetId of [airborne.id, colossal.id]) {
      expect(
        firstStep.actors
          .find(({ id }) => id === targetId)
          ?.effects.filter(({ id }) => id === 'core:stun' || id === 'core:fragile'),
      ).toEqual([]);
    }

    const movementIntervalMs =
      firstStep.actors.find(({ id }) => id === giant.id)!.nextEventAt! - firstStep.nowMs;
    const otherSteps = advanceCombat(firstStep, movementIntervalMs * 4 + 1);
    expect(otherSteps.actors.find(({ id }) => id === giant.id)?.actionsTaken).toBe(5);
    expect(
      otherSteps.log.some(({ effectsApplied }) =>
        effectsApplied.includes(`${grounded.id}:core:fragile`),
      ),
    ).toBe(true);

    const sixthStep = advanceCombat(otherSteps, otherSteps.nowMs + movementIntervalMs + 1);
    expect(
      sixthStep.actors.find(({ id }) => id === giant.id)?.tagUseCounts?.['giant-earthquake-stun'],
    ).toBe(2);
    expect(sixthStep.actors.find(({ id }) => id === grounded.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:stun', potency: 1 }),
        expect.objectContaining({ id: 'core:fragile', potency: 3 }),
      ]),
    );
  });

  it('applies Dwarf Mótsognir fragmentation after the first heavy-weapon strike', () => {
    const dwarf = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'dwarf',
        equipment: { ...character().equipment, primary: 'gear:iron-maul' },
      },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('dwarf'),
    );
    dwarf.actionPriority = ['gear:iron-maul'];
    const result = advanceCombat(
      createCombatState('dwarf-motsognir-fragmentation', [dwarf, targetDummy()], 404, {}, [
        ...content.enemyTags.values(),
      ]),
      5_000,
    );

    const maulHits = result.log.filter(
      ({ actorId, actionId }) => actorId === dwarf.id && actionId === 'gear:iron-maul',
    );
    expect(maulHits.length).toBeGreaterThan(1);
    expect(maulHits[0]?.effectsApplied).toEqual(
      expect.arrayContaining(['z-dummy:core:rupture', 'z-dummy:core:stun']),
    );
    expect(maulHits[1]?.effectsApplied).toContain('z-dummy:core:fragmentation');
    expect(maulHits.flatMap(({ effectsApplied }) => effectsApplied)).not.toContain(
      'z-dummy:core:fragile',
    );
  });

  it('grants Dwarf Mótsognir protection no more than three times per combat', () => {
    const dwarf = createCharacterCombatActor(
      { ...character(), raceId: 'dwarf' },
      content.items,
      defaults,
      [],
      content.races.get('dwarf'),
    );
    dwarf.actions = [];
    dwarf.actionPriority = [];
    dwarf.nextEventAt = 10_000;
    const bodyStrike: CombatAction = {
      id: 'test:direct-body-strike',
      name: 'Direct body strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'physical',
        properties: ['direct-body'],
        origin: { kind: 'ability', id: 'test:direct-body-strike' },
      },
    };
    const attacker = targetDummy('a-body-attacker', bodyStrike);
    attacker.nextEventAt = 0;
    const result = advanceCombat(
      createCombatState('dwarf-motsognir-protection', [attacker, dwarf], 405, {}, [
        ...content.enemyTags.values(),
      ]),
      6_000,
    );

    const incomingHits = result.log.filter(
      ({ actorId, kind }) => actorId === attacker.id && kind === 'attack',
    );
    const protectionActivations = incomingHits.filter(({ tagInteractions }) =>
      tagInteractions.some(
        ({ interactionId }) => interactionId === 'race:dwarf:motsognir-protection',
      ),
    );
    expect(incomingHits.length).toBeGreaterThan(3);
    expect(protectionActivations).toHaveLength(3);
    expect(protectionActivations[0]?.effectsApplied).toContain('core:protection');
  });

  it('lets Dwarf corporeal weapons hit ethereal targets through the shared phase gate', () => {
    const race = content.races.get('dwarf')!;
    const template = createCharacter({
      id: 'dwarf-durrin-weapon',
      name: 'Dwarf',
      raceId: 'dwarf',
      classId: 'wanderer',
    });
    const createEquipped = (raceId: string, raceDefinition?: RaceDefinition) =>
      createCharacterCombatActor(
        {
          ...template,
          raceId,
          equipment: { ...template.equipment, primary: 'gear:iron-maul' },
        },
        content.items,
        defaults,
        [],
        raceDefinition,
      );
    const dwarf = createEquipped('dwarf', race);
    const weapon = dwarf.actions.find(({ id }) => id === 'gear:iron-maul')!;
    const ghost = () => ({ ...targetDummy('z-ethereal-target'), tags: ['base:ethereal'] });
    const resolve = (attacker: CombatActor, action: CombatAction) =>
      advanceCombat(
        createCombatState(
          `durrin-ethereal:${attacker.id}:${action.id}`,
          [{ ...attacker, actions: [action], actionPriority: [action.id] }, ghost()],
          407,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
    const ordinary = createEquipped('human', content.races.get('human'));
    const ordinaryWeapon = ordinary.actions.find(({ id }) => id === 'gear:iron-maul')!;
    const unarmedStrike: CombatAction = {
      id: 'test:dwarf-unarmed-strike',
      name: 'Unarmed strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 100,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'test:dwarf-unarmed-strike' },
      },
    };

    const dwarfWeaponAttack = resolve(dwarf, {
      ...weapon,
      damage: { ...weapon.damage!, amount: 100 },
    });
    const ordinaryWeaponAttack = resolve(ordinary, {
      ...ordinaryWeapon,
      damage: { ...ordinaryWeapon.damage!, amount: 100 },
    });
    const unarmedAttack = resolve(dwarf, unarmedStrike);
    expect(weapon.properties).toEqual(expect.arrayContaining(['spiritual', 'anchoring']));
    expect(dwarf.equipment[0]?.properties).toContain('corporeal-weapon');
    expect(dwarfWeaponAttack.log.find(({ actorId }) => actorId === dwarf.id)).toMatchObject({
      kind: 'attack',
      actionId: 'gear:iron-maul',
      targetId: 'z-ethereal-target',
      blocked: false,
      damageFinal: 100,
    });
    expect(ordinaryWeaponAttack.log.find(({ actorId }) => actorId === ordinary.id)?.blocked).toBe(
      true,
    );
    expect(unarmedAttack.log.find(({ actorId }) => actorId === dwarf.id)?.blocked).toBe(true);
  });

  it('lets Dwarf armor mitigate internal damage and preserves normal armor mitigation', () => {
    const race = content.races.get('dwarf')!;
    const createDwarf = (armored: boolean) => {
      const dwarf = createCharacterCombatActor(
        {
          ...character(),
          raceId: 'dwarf',
          equipment: armored
            ? { ...character().equipment, chest: 'gear:iron-plate' }
            : character().equipment,
        },
        content.items,
        defaults,
        [],
        race,
      );
      dwarf.actions = [];
      dwarf.actionPriority = [];
      dwarf.nextEventAt = 10_000;
      return dwarf;
    };
    const strike: CombatAction = {
      id: 'test:internal-strike',
      name: 'Internal strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 100,
        channel: 'physical',
        properties: ['internal'],
        origin: { kind: 'ability', id: 'test:internal-strike' },
      },
    };
    const incomingDamage = (defender: CombatActor, properties: string[]) => {
      const attacker = targetDummy('a-internal-attacker', {
        ...strike,
        damage: { ...strike.damage!, properties },
      });
      attacker.nextEventAt = 0;
      const result = advanceCombat(
        createCombatState(
          `dwarf-internal-damage:${defender.equipment.length}:${properties.join(',')}`,
          [attacker, defender],
          406,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return result.log.find(({ actorId }) => actorId === attacker.id)?.damageFinal;
    };
    const armored = createDwarf(true);
    const unarmored = createDwarf(false);

    expect(armored.equipment.flatMap(({ properties }) => properties ?? [])).toContain(
      'corporeal-armor',
    );
    expect(incomingDamage(armored, ['internal'])).toBe(45);
    expect(incomingDamage(unarmored, ['internal'])).toBe(100);
    expect(incomingDamage(armored, [])).toBe(90);
  });

  it('grants Durrin protection for armor and shield combinations only after a hit', () => {
    const dwarfRace = content.races.get('dwarf')!;
    const incomingStrike: CombatAction = {
      id: 'test:durrin-incoming-strike',
      name: 'Incoming strike',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 10,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:durrin-incoming-strike' },
      },
    };
    const protectionAfterHit = (armor: boolean, shield: boolean) => {
      const state = { ...character(), raceId: 'dwarf' as const };
      state.id = `durrin-protection-${armor}-${shield}`;
      state.equipment = {
        ...state.equipment,
        ...(armor ? { chest: 'gear:iron-plate' } : {}),
        ...(shield ? { secondary: 'gear:iron-shield' } : {}),
      };
      const defender = createCharacterCombatActor(state, content.items, defaults, [], dwarfRace);
      defender.actions = [];
      defender.actionPriority = [];
      defender.disabledInteractionIds = ['race:dwarf:motsognir-protection'];
      defender.nextEventAt = 10_000;
      const attacker = targetDummy(`a-durrin-${armor}-${shield}`, incomingStrike);
      attacker.nextEventAt = 0;
      const result = advanceCombat(
        createCombatState(`durrin-protection-${armor}-${shield}`, [attacker, defender], 408, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );
      const protection = result.actors
        .find(({ id }) => id === defender.id)
        ?.effects.find(({ id }) => id === 'core:protection');
      return protection && { potency: protection.potency, counter: protection.counter };
    };

    expect(protectionAfterHit(true, false)).toEqual({ potency: 2, counter: 1 });
    expect(protectionAfterHit(true, true)).toEqual({ potency: 3, counter: 1 });
    expect(protectionAfterHit(false, true)).toEqual({ potency: 1, counter: 1 });
    expect(protectionAfterHit(false, false)).toBeUndefined();
  });

  it('runs Triton Fish-Man Karate without Mana and applies dry-environment penalties', () => {
    const tritonRace = content.races.get('triton')!;
    const waterTriton = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'triton',
        energy: { affinity: 'mana', affinities: ['water'], reserves: { mana: 30 } },
      },
      content.items,
      defaults,
      [],
      tritonRace,
      content.systems,
      [...content.energies.values()],
    );
    const waterCombat = advanceCombat(
      createCombatState('triton-water-karate', [waterTriton, targetDummy()], 319, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(waterCombat.log.some(({ actionId }) => actionId === 'race:triton-fish-karate')).toBe(
      true,
    );

    const dryTriton = createCharacterCombatActor(
      { ...character(), raceId: 'triton' },
      content.items,
      defaults,
      [],
      tritonRace,
      content.systems,
      [...content.energies.values()],
    );
    const dryCombat = advanceCombat(
      createCombatState('triton-desert', [dryTriton, targetDummy()], 320, { condition: 'desert' }, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(dryCombat.actors.find(({ id }) => id === dryTriton.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:slowness' }),
        expect.objectContaining({ id: 'core:confusion' }),
      ]),
    );
    expect(
      dryTriton.actions.find(({ id }) => id === 'race:triton-fish-karate')?.damage?.element,
    ).toBe('water');
    expect(dryCombat.log.some(({ actionId }) => actionId === 'race:triton-fish-karate')).toBe(true);
  });

  it('generates Triton charge on a landed water martial art and uses Siren Song for women', () => {
    const tritonRace = content.races.get('triton')!;
    const legacyCharacter = { ...character(), raceId: 'triton' };
    delete legacyCharacter.genderIdentity;
    const legacyActor = createCharacterCombatActor(
      legacyCharacter,
      content.items,
      defaults,
      [],
      tritonRace,
    );
    const woman = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'triton',
        genderIdentity: 'woman',
        energy: { affinity: 'mana', affinities: ['water'], reserves: { mana: 30 } },
      },
      content.items,
      defaults,
      [],
      tritonRace,
      content.systems,
      [...content.energies.values()],
    );
    const actorIdentity = (woman as unknown as { genderIdentity?: string }).genderIdentity;
    const songTarget = targetDummy('siren-song-target');
    songTarget.nextEventAt = 6_000;
    const songCombat = advanceCombat(
      createCombatState(
        'triton-siren-song',
        [woman, songTarget],
        9901,
        { condition: 'freshwater' },
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      3_000,
    );

    expect(actorIdentity).toBe('woman');
    expect(legacyActor.genderIdentity).toBe('unspecified');
    expect(songCombat.log.some(({ actionId }) => actionId === 'race:triton-siren-song')).toBe(true);
    expect(songCombat.actors.find(({ id }) => id === songTarget.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:charm', potency: 20, counter: 4 }),
        expect.objectContaining({ id: 'core:fragile', potency: 7, counter: 1 }),
      ]),
    );
    expect(songCombat.actors.find(({ id }) => id === woman.id)?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
  });

  it('grants a Triton one Carga after each Fish-Man Karate hit and gates Siren Song by identity', () => {
    const tritonRace = content.races.get('triton')!;
    const man = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'triton',
        genderIdentity: 'man',
        energy: { affinity: 'unaffiliated', reserves: {} },
      },
      content.items,
      defaults,
      [],
      tritonRace,
      content.systems,
      [...content.energies.values()],
    );
    const target = targetDummy('charge-target');
    target.nextEventAt = 1;
    const result = advanceCombat(
      createCombatState(
        'triton-karate-charge-generation',
        [man, target],
        9902,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );
    const resolvedTriton = result.actors.find(({ id }) => id === man.id)!;

    expect(resolvedTriton.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge', potency: 1 })]),
    );
    expect(result.log.some(({ actionId }) => actionId === 'race:triton-siren-song')).toBe(false);
    expect(result.actors.find(({ id }) => id === target.id)?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charm' })]),
    );
  });

  it('spends Siren Song charges on an immune target without applying the conditional Frágil', () => {
    const tritonRace = content.races.get('triton')!;
    const woman = createCharacterCombatActor(
      { ...character(), raceId: 'triton', genderIdentity: 'woman' },
      content.items,
      defaults,
      [],
      tritonRace,
    );
    woman.effects.push({ id: 'core:charge', category: 'buff', potency: 4, counter: 99 });
    const target = targetDummy('siren-immune-target');
    target.statusImmunities = ['core:charm'];
    target.nextEventAt = 1;
    const result = advanceCombat(
      createCombatState(
        'triton-siren-immunity',
        [woman, target],
        9903,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(result.log.some(({ actionId }) => actionId === 'race:triton-siren-song')).toBe(true);
    expect(
      result.actors
        .find(({ id }) => id === target.id)
        ?.effects.some(({ id }) => id === 'core:charm' || id === 'core:fragile'),
    ).toBe(false);
    expect(result.actors.find(({ id }) => id === woman.id)?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
  });

  it('keeps Golpe de Maré ahead of Siren Song when six Cargas are available', () => {
    const tritonRace = content.races.get('triton')!;
    const woman = createCharacterCombatActor(
      { ...character(), raceId: 'triton', genderIdentity: 'woman' },
      content.items,
      defaults,
      [],
      tritonRace,
    );
    woman.effects.push({ id: 'core:charge', category: 'buff', potency: 6, counter: 99 });
    const target = targetDummy('tide-strike-target');
    target.nextEventAt = 1;
    const result = advanceCombat(
      createCombatState(
        'triton-tide-strike-priority',
        [woman, target],
        9904,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(
      result.log.some(({ actionId }) => actionId === 'race:triton-fish-karate-empowered'),
    ).toBe(true);
    expect(result.log.some(({ actionId }) => actionId === 'race:triton-siren-song')).toBe(false);
    expect(result.actors.find(({ id }) => id === target.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile', potency: 6 })]),
    );
    expect(result.actors.find(({ id }) => id === woman.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge', potency: 1 })]),
    );
  });

  it('does not recast Siren Song on an enemy that already has Charme', () => {
    const tritonRace = content.races.get('triton')!;
    const woman = createCharacterCombatActor(
      { ...character(), raceId: 'triton', genderIdentity: 'woman' },
      content.items,
      defaults,
      [],
      tritonRace,
    );
    woman.effects.push({ id: 'core:charge', category: 'buff', potency: 4, counter: 99 });
    const target = targetDummy('already-charmed-target');
    target.effects.push({ id: 'core:charm', category: 'control', potency: 20, counter: 4 });
    target.nextEventAt = 1;
    const result = advanceCombat(
      createCombatState(
        'triton-siren-avoids-repeat-target',
        [woman, target],
        9905,
        {},
        [...content.enemyTags.values()],
        [...content.effects.values()],
      ),
      0,
    );

    expect(result.log.some(({ actionId }) => actionId === 'race:triton-siren-song')).toBe(false);
    expect(result.actors.find(({ id }) => id === woman.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
  });

  it('applies and expires a selected racial transformation through combat status mechanics', () => {
    const vampire = {
      ...character(),
      raceId: 'vampire',
      level: 100,
      racialForm: 'demonic',
      attributes: {
        physical: {
          vigor: 30,
          resistance: 30,
          speed: 10,
          dexterity: 10,
          precision: 10,
          strength: 10,
        },
        energetic: { spirit: 4 },
      },
    };
    const combatant = createCharacterCombatActor(
      vampire,
      content.items,
      defaults,
      [],
      content.races.get('vampire'),
      content.systems,
      [...content.energies.values()],
    );
    const opponent = {
      ...combatant,
      id: 'enemy:training-dummy',
      name: 'Training dummy',
      speciesId: 'enemy:dummy',
      side: 'enemy' as const,
      tags: [],
      actions: [],
      actionPriority: [],
      effects: [],
      energy: {},
      hp: { current: 10_000, maximum: 10_000 },
      tenacity: { current: 0, maximum: 0 },
      attributes: {
        vigor: 2_000,
        resistance: 0,
        speed: 10,
        dexterity: 1,
        precision: 1,
        strength: 1,
      },
      position: { x: 1, y: 0 },
      state: 'ready' as const,
      nextEventAt: 0,
      energyCapacity: undefined,
      mastery: undefined,
    };
    const state = createCombatState('vampire-demonic-form', [combatant, opponent], 21, {}, [
      ...content.enemyTags.values(),
    ]);
    expect(combatant.tags).toContain('base:soulless');
    expect(state.actors.find(({ id }) => id === combatant.id)?.hp.maximum).toBe(255);
    expect(state.actors.find(({ id }) => id === combatant.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:vampire-demonic-form' })]),
    );

    const expired = advanceCombat(state, 6_000);
    expect(expired.actors.find(({ id }) => id === combatant.id)?.hp.maximum).toBe(150);
    expect(expired.actors.find(({ id }) => id === combatant.id)?.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:vampire-demonic-form' })]),
    );
  });

  it('suppresses vampire powers and applies cumulative physical attribute loss after offline hunger', () => {
    const vampireRace = content.races.get('vampire')!;
    const hungry = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'vampire',
        racialForm: 'bat',
        extensions: {
          racialNeeds: {
            blood: {
              fedAt: 0,
              observedAt: 11 * 86_400_000,
              missedIntervals: 11,
            },
          },
        },
      },
      content.items,
      defaults,
      [],
      vampireRace,
      content.systems,
      [...content.energies.values()],
    );

    expect(hungry.disabledInteractionIds).toHaveLength(7);
    expect(hungry.attributes).toMatchObject({
      vigor: 5,
      resistance: 7,
      speed: 10,
      dexterity: 5,
      precision: 3,
      strength: 9,
    });
    expect(hungry.effects).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:vampire-bat-form' })]),
    );
  });

  it('suppresses base regeneration but retains generic vampirism after every blood power is lost', () => {
    const vampireRace = content.races.get('vampire')!;
    const createVampire = (id: string, missedIntervals: number) =>
      createCharacterCombatActor(
        {
          ...character(),
          id,
          raceId: 'vampire',
          extensions: {
            combatHp: 1,
            racialNeeds: {
              blood: {
                fedAt: 0,
                observedAt: missedIntervals * 86_400_000,
                missedIntervals,
              },
            },
          },
        },
        content.items,
        defaults,
        [],
        vampireRace,
        content.systems,
        [...content.energies.values()],
      );
    const runTurn = (actor: CombatActor) =>
      advanceCombat(
        createCombatState(
          `vampire-hunger-regeneration-${actor.id}`,
          [actor, { ...targetDummy(), nextEventAt: 1_000 }],
          21,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
    const fed = runTurn(createVampire('fed-vampire', 0));
    const starving = runTurn(createVampire('starving-vampire', 10));
    const fedActor = fed.actors.find(({ id }) => id === 'player:fed-vampire')!;
    const starvingActor = starving.actors.find(({ id }) => id === 'player:starving-vampire')!;
    expect(
      fed.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === 'player:fed-vampire' && effectsApplied.includes('regeneration:2'),
      ),
    ).toBe(true);
    expect(
      starving.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === 'player:starving-vampire' && effectsApplied.includes('regeneration:2'),
      ),
    ).toBe(false);
    expect(
      starving.log.some(
        ({ actorId, effectsApplied }) =>
          actorId === 'player:starving-vampire' && effectsApplied.includes('vampirism:8'),
      ),
    ).toBe(true);
    expect(fedActor.hp.current).toBe(3);
    expect(starvingActor.hp.current).toBe(9);
  });

  it('automates Demon gaze and Dragonborn charge spending under declared policies', () => {
    const demon = createCharacterCombatActor(
      { ...character(), raceId: 'demon' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('demon'),
    );
    const demonDummy = { ...targetDummy(), nextEventAt: 1 };
    const demonState = advanceCombat(
      createCombatState('demon-gaze-policy', [demon, demonDummy], 42, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(demonState.log.find((entry) => entry.actorId === demon.id)?.actionId).toBe(
      'race:demon-akazana-gaze',
    );
    expect(demonState.actors.find((entry) => entry.id === 'z-dummy')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:confusion', potency: 5 }),
        expect.objectContaining({ id: 'core:burn', potency: 7 }),
      ]),
    );

    const dragonborn = createCharacterCombatActor(
      { ...character(), raceId: 'dragonborn', racialElement: 'water' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('dragonborn'),
      undefined,
      [...content.energies.values()],
    );
    expect(
      dragonborn.actions.find((entry) => entry.id === 'race:dragonborn-elemental-claw')?.damage
        ?.element,
    ).toBe('water');
    const dragonbornDummy = { ...targetDummy(), nextEventAt: 1 };
    const firstHit = advanceCombat(
      createCombatState('dragonborn-charge-policy', [dragonborn, dragonbornDummy], 42, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(firstHit.actors.find((entry) => entry.id === dragonborn.id)?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:charge' })]),
    );
    const spent = advanceCombat(firstHit, 10_000);
    expect(
      spent.log.find((entry) => entry.actionId === 'race:dragonborn-elemental-claw'),
    ).toBeDefined();
  });

  it('prepares selectable Dragonborn scale forms as automatic combat actions', () => {
    const race = content.races.get('dragonborn')!;
    const dragonborn = createCharacterCombatActor(
      { ...character(), raceId: 'dragonborn', racialForm: 'hybrid' },
      content.items,
      defaults,
      [],
      race,
    );

    expect(race.racialMechanics?.forms.map(({ id }) => id)).toEqual(['scales', 'winged', 'hybrid']);
    expect(dragonborn.racialForm).toBe('hybrid');
    expect(dragonborn.actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'race:dragonborn-scales-form',
          target: 'self',
          properties: expect.arrayContaining(['requires-fury-2']),
        }),
        expect.objectContaining({
          id: 'race:dragonborn-winged-form',
          target: 'self',
          properties: expect.arrayContaining(['requires-fury-4']),
        }),
        expect.objectContaining({
          id: 'race:dragonborn-hybrid-form',
          target: 'self',
          properties: expect.arrayContaining(['requires-fury-6']),
        }),
      ]),
    );
    expect(dragonborn.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:protection', potency: 1 })]),
    );
  });

  it('spends Fúria on the selected Dragonborn form and maintains the hybrid form', () => {
    const race = content.races.get('dragonborn')!;
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const furyMechanics = content.effects.get('race:dragonborn-fury')!.payload.mechanics as
      CombatStatusMechanics | undefined;
    const startForm = (form: string, fury: number) => {
      const dragonborn = createCharacterCombatActor(
        { ...character(), raceId: 'dragonborn', racialForm: form },
        content.items,
        defaults,
        [],
        race,
      );
      dragonborn.effects.push({
        id: 'race:dragonborn-fury',
        category: 'buff',
        potency: fury,
        counter: 99,
        mechanics: furyMechanics,
      });
      const dummy = { ...targetDummy(), nextEventAt: 1_000_000 };
      return advanceCombat(
        createCombatState(
          `dragonborn-form:${form}`,
          [dragonborn, dummy],
          883,
          {},
          [...content.enemyTags.values()],
          statusRegistry,
        ),
        0,
      );
    };

    const scales = startForm('scales', 2);
    expect(scales.log.find(({ actorId }) => actorId === 'player:hero')?.actionId).toBe(
      'race:dragonborn-scales-form',
    );
    expect(scales.actors.find(({ id }) => id === 'player:hero')?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 3 }),
    );

    const winged = startForm('winged', 4);
    expect(winged.log.find(({ actorId }) => actorId === 'player:hero')?.actionId).toBe(
      'race:dragonborn-winged-form',
    );
    expect(winged.actors.find(({ id }) => id === 'player:hero')).toMatchObject({
      tags: expect.arrayContaining(['base:flying']),
      effects: expect.arrayContaining([
        expect.objectContaining({ id: 'core:protection', potency: 4 }),
        expect.objectContaining({ id: 'core:haste', potency: 4 }),
      ]),
    });

    const hybrid = startForm('hybrid', 9);
    expect(hybrid.log.find(({ actorId }) => actorId === 'player:hero')?.actionId).toBe(
      'race:dragonborn-hybrid-form',
    );
    const hybridActor = hybrid.actors.find(({ id }) => id === 'player:hero')!;
    expect(hybridActor.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:protection', potency: 6 }),
        expect.objectContaining({ id: 'core:haste', potency: 6 }),
        expect.objectContaining({ id: 'core:blessing', potency: 6 }),
        expect.objectContaining({ id: 'race:dragonborn-hybrid-form' }),
      ]),
    );
    expect(hybridActor.effects).toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-fury', potency: 2 }),
    );

    const maintained = advanceCombat(hybrid, 1_000);
    const maintainedActor = maintained.actors.find(({ id }) => id === 'player:hero')!;
    expect(maintainedActor.effects).toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-hybrid-form' }),
    );
    expect(maintainedActor.effects).not.toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-fury' }),
    );
    const unaffordable = advanceCombat(maintained, 4_000);
    const unaffordableActor = unaffordable.actors.find(({ id }) => id === 'player:hero')!;
    expect(unaffordableActor.effects).not.toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-hybrid-form' }),
    );
    expect(unaffordableActor.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:protection', potency: 6 }),
    );
    expect(unaffordableActor.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:haste', potency: 6 }),
    );
    expect(unaffordableActor.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:blessing', potency: 6 }),
    );
  });

  it('applies Dragonborn energy deprivation after three empty turns and cleanses on recovery', () => {
    const dragonborn = createCharacterCombatActor(
      { ...character(), raceId: 'dragonborn' },
      content.items,
      defaults,
      [],
      content.races.get('dragonborn'),
    );
    dragonborn.actions = [];
    dragonborn.actionPriority = [];
    const dummy = { ...targetDummy(), nextEventAt: 100_000 };
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const initial = createCombatState(
      'dragonborn-energy-dependency',
      [dragonborn, dummy],
      37,
      {},
      [...content.enemyTags.values()],
      statusRegistry,
    );

    const beforeThreshold = advanceCombat(initial, 1_000);
    expect(
      beforeThreshold.actors.find(({ id }) => id === 'player:hero')?.effects,
    ).not.toContainEqual(expect.objectContaining({ id: 'core:fragile' }));
    const deprived = advanceCombat(beforeThreshold, 2_000);
    const deprivedActor = deprived.actors.find(({ id }) => id === 'player:hero')!;
    expect(deprivedActor.effects).toContainEqual(
      expect.objectContaining({ id: 'core:fragile', potency: 1 }),
    );
    deprivedActor.effects.push(
      { id: 'core:charge', category: 'buff', potency: 4, counter: 10, persistent: true },
      {
        id: 'test:recoverable-debuff',
        category: 'debuff',
        potency: 1,
        counter: 10,
        persistent: true,
      },
    );

    const recovered = advanceCombat(deprived, 3_000);
    const recoveredActor = recovered.actors.find(({ id }) => id === 'player:hero')!;
    expect(recoveredActor.effects).not.toContainEqual(
      expect.objectContaining({ category: 'debuff' }),
    );
    expect(recoveredActor.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(recoveredActor.effects).toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-energy-dependency' }),
    );
  });

  it('lets an equipped Dragonborn Tiara suppress and clear Fury through universal rules', () => {
    const race = content.races.get('dragonborn')!;
    const dragonborn = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'dragonborn',
        racialForm: 'hybrid',
        equipment: { ...character().equipment, head: 'gear:dragonborn-tiara' },
      },
      content.items,
      defaults,
      [],
      race,
    );
    const furyMechanics = content.effects.get('race:dragonborn-fury')!.payload
      .mechanics as CombatStatusMechanics;
    dragonborn.effects.push({
      id: 'race:dragonborn-fury',
      category: 'buff',
      potency: 6,
      counter: 99,
      mechanics: furyMechanics,
    });
    const statusRegistry = [...content.effects.values()] as unknown as CombatStatusDefinition[];
    const initial = createCombatState(
      'dragonborn-tiara',
      [dragonborn, { ...targetDummy(), nextEventAt: 100_000 }],
      37,
      {},
      [...content.enemyTags.values()],
      statusRegistry,
    );
    const tiaraLock = initial.actors
      .find(({ id }) => id === dragonborn.id)!
      .effects.find(({ id }) => id === 'race:dragonborn-tiara-sealed-fury');
    const afterFirstTurn = advanceCombat(initial, 1);
    const actorAfterTurn = afterFirstTurn.actors.find(({ id }) => id === dragonborn.id)!;

    expect(dragonborn.equipment).toContainEqual(
      expect.objectContaining({
        id: 'gear:dragonborn-tiara',
        properties: expect.arrayContaining(['dragonborn-tiara']),
      }),
    );
    expect(tiaraLock).toBeDefined();
    expect(
      afterFirstTurn.log.some(({ actionId }) => actionId?.startsWith('race:dragonborn-')),
    ).toBe(false);
    expect(actorAfterTurn.effects).not.toContainEqual(
      expect.objectContaining({ id: 'race:dragonborn-fury' }),
    );
  });

  it.each(['base:divine', 'base:profane'])(
    'rejects direct buffs from %s sources while allowing indirect ally cooperation',
    (sourceTag) => {
      const race = content.races.get('dragonborn')!;
      const blessing: CombatAction = {
        id: 'test:direct-divine-blessing',
        name: 'Direct blessing',
        kind: 'support',
        target: 'ally',
        intervalMs: 1_000,
        accuracy: 1,
        effects: [{ id: 'core:blessing', category: 'buff', potency: 2, counter: 3 }],
      };
      const run = (tags: string[]) => {
        const dragonborn = createCharacterCombatActor(
          { ...character(), raceId: 'dragonborn' },
          content.items,
          defaults,
          [],
          race,
        );
        dragonborn.nextEventAt = 1_000;
        const provider = {
          ...targetDummy(`a-provider-${tags[0] ?? 'ally'}`),
          side: 'party' as const,
          tags,
          actions: [blessing],
          actionPriority: [blessing.id],
        };
        const result = advanceCombat(
          createCombatState(
            `dragonborn-blessing-${tags[0] ?? 'indirect'}`,
            [provider, dragonborn, targetDummy('z-opponent')],
            401,
            {},
            [...content.enemyTags.values()],
          ),
          0,
        );
        return result.actors.find(({ id }) => id === dragonborn.id)!;
      };

      expect(run([sourceTag]).effects).not.toContainEqual(
        expect.objectContaining({ id: 'core:blessing' }),
      );
      expect(run([]).effects).toContainEqual(expect.objectContaining({ id: 'core:blessing' }));
    },
  );

  it.each(['divine-vow', 'profane-vow'])(
    'forbids Dragonborn actions tagged %s without blocking ordinary cooperation',
    (vowProperty) => {
      const race = content.races.get('dragonborn')!;
      const dragonborn = createCharacterCombatActor(
        { ...character(), raceId: 'dragonborn' },
        content.items,
        defaults,
        [],
        race,
      );
      const vow: CombatAction = {
        id: `test:${vowProperty}`,
        name: vowProperty,
        kind: 'support',
        target: 'self',
        intervalMs: 1_000,
        accuracy: 1,
        properties: [vowProperty],
        effects: [{ id: 'test:vow-benefit', category: 'buff', potency: 1, counter: 3 }],
      };
      dragonborn.actions = [vow];
      dragonborn.actionPriority = [vow.id];
      const result = advanceCombat(
        createCombatState('dragonborn-vow-restriction', [dragonborn, targetDummy()], 402, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );

      expect(result.log.some(({ actionId }) => actionId === vow.id)).toBe(false);
      expect(result.actors.find(({ id }) => id === dragonborn.id)?.effects).not.toContainEqual(
        expect.objectContaining({ id: 'test:vow-benefit' }),
      );
    },
  );

  it('stacks Doll puppet strings and applies canonical Fragility after breakage triggers', () => {
    const doll = createCharacterCombatActor(
      { ...character(), raceId: 'doll' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('doll'),
    );
    const ordinaryTarget = { ...targetDummy(), nextEventAt: 1 };
    const first = advanceCombat(
      createCombatState('doll-puppeteer', [doll, ordinaryTarget], 42, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );
    expect(first.actors.find((entry) => entry.id === 'z-dummy')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'race:doll-puppet-strings', potency: 1, counter: 1 }),
      ]),
    );
    const stacked = advanceCombat(first, 1_000);
    expect(stacked.actors.find((entry) => entry.id === 'z-dummy')?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'race:doll-puppet-strings', potency: 1, counter: 1 }),
      ]),
    );

    const heavyHit: CombatAction = {
      id: 'dummy:heavy-hit',
      name: 'Heavy hit',
      kind: 'attack',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 100,
        channel: 'physical',
        properties: [],
        origin: { kind: 'ability', id: 'dummy:heavy-hit' },
      },
    };
    const breakageEffects = (amount: number, properties: string[] = []) => {
      const action = {
        ...heavyHit,
        id: `dummy:heavy-hit:${amount}:${properties.join(',')}`,
        damage: { ...heavyHit.damage!, amount, properties },
      };
      const attacker = targetDummy('a-heavy-dummy', action);
      const result = advanceCombat(
        createCombatState(
          `doll-breakage:${action.id}`,
          [doll, { ...attacker, hp: { current: 1_000, maximum: 1_000 } }],
          42,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return result.actors.find((entry) => entry.id === doll.id)?.effects ?? [];
    };
    const tenPercent = Math.max(1, Math.floor(doll.hp.maximum * 0.1));
    const ordinary = breakageEffects(tenPercent);
    expect(ordinary).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:fragile' })]),
    );
    expect(breakageEffects(tenPercent + 1)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'core:fragile',
          potency: 2,
          counter: 0,
          persistent: true,
          combatOnly: true,
        }),
      ]),
    );
    expect(breakageEffects(tenPercent, ['mass-strength'])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'core:fragile',
          potency: 2,
          counter: 0,
          persistent: true,
          combatOnly: true,
        }),
      ]),
    );
  });

  it('controls a Doll target as an ally after ten puppet-string hits', () => {
    const doll = createCharacterCombatActor(
      { ...character(), raceId: 'doll' },
      content.items,
      { accuracy: 1, intervalMs: 1_000 },
      [],
      content.races.get('doll'),
    );
    const slowTarget = {
      ...targetDummy(),
      attributes: { ...targetDummy().attributes, speed: 1 },
      hp: { current: 100_000, maximum: 100_000 },
      nextEventAt: 1_000_000,
    };

    const result = advanceCombat(
      createCombatState('doll-toy-control', [doll, slowTarget], 43, {}, [
        ...content.enemyTags.values(),
      ]),
      10_000,
    );

    const controlled = result.actors.find((entry) => entry.id === slowTarget.id);
    expect(controlled?.side).toBe('party');
    expect(
      result.log.some(
        (entry) =>
          entry.actorId === doll.id &&
          entry.targetId === slowTarget.id &&
          entry.actionId === 'race:doll-puppeteer-toy',
      ),
    ).toBe(true);
    expect(controlled?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'race:doll-toy', counter: 3, sourceActorId: doll.id }),
      ]),
    );
  });

  it('charges on magical and imbued hits and spends six Carga on the next unblocked enchantment', () => {
    const makeDoll = (action: CombatAction, id: string) => {
      const doll = createCharacterCombatActor(
        { ...character(), id, raceId: 'doll' },
        content.items,
        defaults,
        [],
        content.races.get('doll'),
      );
      doll.actions = [action];
      doll.actionPriority = [action.id];
      return doll;
    };
    const magicHit: CombatAction = {
      id: 'test:doll-magical-hit',
      name: 'Magical hit',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 1,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:doll-magical-hit' },
      },
    };
    const imbuedHit: CombatAction = {
      ...magicHit,
      id: 'test:doll-imbued-hit',
      name: 'Imbued hit',
      kind: 'attack',
      damage: {
        ...magicHit.damage!,
        channel: 'physical',
        properties: ['imbued'],
        origin: { kind: 'weapon', id: 'test:doll-imbued-hit' },
      },
    };
    const ordinaryHit: CombatAction = {
      ...imbuedHit,
      id: 'test:doll-ordinary-hit',
      name: 'Ordinary hit',
      damage: { ...imbuedHit.damage!, properties: [] },
    };
    const chargeAfter = (action: CombatAction, id: string) => {
      const doll = makeDoll(action, id);
      const target = { ...targetDummy(`z-${id}`), nextEventAt: 1_000 };
      const result = advanceCombat(
        createCombatState(`doll-charge:${id}`, [doll, target], 45, {}, [
          ...content.enemyTags.values(),
        ]),
        0,
      );
      return result.actors
        .find(({ id: actorId }) => actorId === doll.id)
        ?.effects.find(({ id: effectId }) => effectId === 'core:charge')?.potency;
    };

    expect(chargeAfter(magicHit, 'doll-magic')).toBe(1);
    expect(chargeAfter(imbuedHit, 'doll-imbued')).toBe(1);
    expect(chargeAfter(ordinaryHit, 'doll-ordinary')).toBeUndefined();

    const doll = createCharacterCombatActor(
      { ...character(), id: 'doll-enchanter', raceId: 'doll' },
      content.items,
      defaults,
      [],
      content.races.get('doll'),
    );
    doll.effects = [{ id: 'core:charge', category: 'buff', potency: 6, counter: 99 }];
    doll.nextEventAt = 0;
    const target = { ...targetDummy('z-enchantment-target'), nextEventAt: 1_000 };
    const spent = advanceCombat(
      createCombatState('doll-charge-six-enchantment', [doll, target], 46, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(spent.log.find(({ actorId }) => actorId === doll.id)?.actionId).toBe(
      'race:doll-enchantment-terror-6',
    );
    expect(spent.actors.find(({ id }) => id === target.id)?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:terror', potency: 8, counter: 3 }),
      ]),
    );
    expect(spent.actors.find(({ id }) => id === doll.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
  });

  it('doubles Doll enchantment Potency or Duration when the actor spends twelve Cargas', () => {
    const makeChargedDoll = (preferredActionId?: string) => {
      const prepared = character();
      const doll = createCharacterCombatActor(
        {
          ...prepared,
          id: 'doll-twelve-charge',
          raceId: 'doll',
          extensions: {
            ...prepared.extensions,
            racialCombatActionPriority: {
              doll: preferredActionId ? [preferredActionId] : [],
            },
          },
        },
        content.items,
        defaults,
        [],
        content.races.get('doll'),
      );
      doll.effects = [{ id: 'core:charge', category: 'buff', potency: 12, counter: 99 }];
      doll.nextEventAt = 0;
      return doll;
    };
    const resolve = (priorityActionId?: string) => {
      const doll = makeChargedDoll(priorityActionId);
      const target = { ...targetDummy(`z-${priorityActionId ?? 'potency'}`), nextEventAt: 1_000 };
      const state = advanceCombat(
        createCombatState(
          `doll-enchantment-twelve:${priorityActionId ?? 'potency'}`,
          [doll, target],
          47,
          {},
          [...content.enemyTags.values()],
        ),
        0,
      );
      return {
        actionId: state.log.find(({ actorId }) => actorId === doll.id)?.actionId,
        target: state.actors.find(({ id }) => id === target.id),
      };
    };

    const stronger = resolve();
    expect(stronger.actionId).toBe('race:doll-enchantment-terror-potency-12');
    expect(stronger.target?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:terror', potency: 16, counter: 3 }),
      ]),
    );

    const longer = resolve('race:doll-enchantment-terror-duration-12');
    expect(longer.actionId).toBe('race:doll-enchantment-terror-duration-12');
    expect(longer.target?.effects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'core:terror', potency: 8, counter: 6 }),
      ]),
    );
  });

  it('reduces a target’s real combat action speed by ten percent per puppet-string potency', () => {
    const makeState = (withStrings: boolean) => {
      const speedTester = {
        ...createCharacterCombatActor(
          { ...character(), id: `speed-tester-${withStrings}`, raceId: 'human' },
          content.items,
          defaults,
        ),
        nextEventAt: 0,
        ...(withStrings
          ? {
              effects: [
                {
                  id: 'race:doll-puppet-strings',
                  category: 'control' as const,
                  potency: 2,
                  counter: 1,
                },
              ],
            }
          : {}),
      };
      const target = { ...targetDummy(`z-speed-target-${withStrings}`), nextEventAt: 10_000 };
      return advanceCombat(
        createCombatState(
          `doll-string-speed-${withStrings}`,
          [speedTester, target],
          44,
          {},
          [...content.enemyTags.values()],
          [...content.effects.values()],
        ),
        0,
      ).actors.find(({ id }) => id === speedTester.id)!.nextEventAt;
    };

    expect(makeState(true)).toBeGreaterThan(makeState(false));
  });

  it('adds Mana Spirit damage to magical weapons and node actions', () => {
    const weaponId = 'gear:spirit-focus';
    const magicWeapon: ItemDefinition = {
      ...content.items.get('gear:mithril-spear')!,
      id: weaponId,
      name: 'Spirit focus',
      combat: {
        damage: {
          amount: 10,
          channel: 'magical',
          properties: ['elemental'],
          origin: { kind: 'weapon', id: weaponId },
        },
      },
    };
    const nodeAction: CombatAction = {
      id: 'node:spirit-bolt',
      name: 'Spirit Bolt',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      damage: {
        amount: 11,
        channel: 'magical',
        element: 'fire',
        properties: ['elemental'],
        origin: { kind: 'node', id: 'node:spirit-bolt' },
      },
    };
    const prepared = {
      ...character(),
      attributes: { ...character().attributes, energetic: { spirit: 4 } },
      equipment: { ...character().equipment, primary: weaponId },
    };
    const items = new Map(content.items).set(weaponId, magicWeapon);
    const actor = createCharacterCombatActor(
      prepared,
      items,
      defaults,
      [nodeAction],
      undefined,
      undefined,
      [...content.energies.values()],
    );

    expect(actor.actions.find((action) => action.id === weaponId)?.damage?.amount).toBe(24);
    expect(actor.actions.find((action) => action.id === nodeAction.id)?.damage?.amount).toBe(25);
    const unarmed = createCharacterCombatActor(
      { ...prepared, equipment: { ...prepared.equipment, primary: null } },
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      [...content.energies.values()],
    );
    expect(
      unarmed.actions.find((action) => action.id === 'base:unarmed-strike')?.damage?.amount,
    ).toBe(35);
  });

  it('applies trained combat skill milestones to the actor action set', () => {
    const hero = {
      ...character(),
      skills: {
        'magic-skill': { level: 5, experience: 0, extensions: {} },
        'archery-skill': { level: 10, experience: 0, extensions: {} },
        'targeting-skill': { level: 5, experience: 0, extensions: {} },
      },
    };
    const magic: CombatAction = {
      id: 'node:test-magic',
      name: 'Test spell',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 0.8,
      damage: {
        amount: 100,
        channel: 'magical',
        properties: [],
        origin: { kind: 'node', id: 'node:test-magic' },
      },
    };
    const ranged: CombatAction = {
      id: 'gear:test-bow',
      name: 'Test bow',
      kind: 'ranged',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 0.8,
      damage: {
        amount: 100,
        channel: 'physical',
        properties: ['ranged'],
        origin: { kind: 'weapon', id: 'gear:test-bow' },
      },
    };
    const actor = createCharacterCombatActor(
      hero,
      content.items,
      defaults,
      [magic, ranged],
      undefined,
      undefined,
      [],
      [...content.skills.values()],
    );

    expect(actor.actions.find((entry) => entry.id === magic.id)).toMatchObject({
      damage: { amount: 110 },
    });
    expect(actor.actions.find((entry) => entry.id === ranged.id)).toMatchObject({
      damage: { amount: 130 },
    });
    expect(actor.actions.find((entry) => entry.id === ranged.id)?.accuracy).toBeCloseTo(0.85);
  });

  it('applies Incomplete Sem Afinidade attributes, mitigation, and absent energy reserves', () => {
    const prepared = {
      ...character(),
      energy: { affinity: 'unaffiliated', reserves: { mana: 120, aura: 40 } },
      attributes: { ...character().attributes, energetic: { mana: 8, chi: 6 } },
    };
    const actor = createCharacterCombatActor(
      prepared,
      content.items,
      defaults,
      [],
      undefined,
      content.systems,
      [...content.energies.values()],
    );

    expect(actor.attributes).toMatchObject({
      vigor: 46,
      resistance: 48,
      speed: 52,
      dexterity: 46,
      precision: 44,
      strength: 50,
    });
    expect(actor.damageReduction).toBe(0.2);
    expect(actor.energy).toMatchObject({ mana: 0, aura: 0 });
    expect(actor.energyActionRestrictions).toEqual({
      forbiddenProperties: ['mana', 'aura', 'chi', 'spirit'],
      forbiddenResources: ['mana', 'aura', 'chi', 'spirit'],
      exemptProperties: ['physical-weapon', 'mechanical-weapon', 'passive-weapon'],
    });
    expect(actor.hp.maximum).toBe(230);
    expect(actor.tenacity.maximum).toBe(480);
  });

  it('grants Sem Afinidade sensory tags and lets Restrição Celestial see energy', () => {
    const incomplete = createCharacterCombatActor(
      { ...character(), energy: { affinity: 'unaffiliated', reserves: {} } },
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      [...content.energies.values()],
    );
    const celestial = createCharacterCombatActor(
      {
        ...character(),
        energy: {
          affinity: 'unaffiliated',
          unaffiliatedStage: 'celestial-restriction',
          reserves: {},
        },
      },
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      [...content.energies.values()],
    );

    expect(incomplete.tags).toContain('energy:unaffiliated-sixth-sense');
    expect(incomplete.tags).not.toContain('energy:unaffiliated-energy-sight');
    expect(incomplete.tags).toContain('base:invisible');
    expect(incomplete.tags).toContain('energy:unaffiliated-invisible');
    expect(celestial.tags).toContain('energy:unaffiliated-sixth-sense');
    expect(celestial.tags).toContain('energy:unaffiliated-energy-sight');
    expect(celestial.tags).toContain('base:invisible');
    expect(celestial.tags).toContain('energy:unaffiliated-invisible');
    expect(incomplete.tags).not.toContain('energy:unaffiliated-chosen-by-death');
    expect(incomplete.tags).not.toContain('energy:unaffiliated-premonition');
    expect(celestial.tags).toContain('energy:unaffiliated-chosen-by-death');
    expect(celestial.tags).toContain('energy:unaffiliated-premonition');
    expect(incomplete.statusImmunities).toEqual([]);
    expect(incomplete.tags).not.toContain('energy:unaffiliated-vitality-drain');
    expect(celestial.statusImmunities).toEqual([
      'core:confusion',
      'core:illusion-dot',
      'core:illusion-cc',
      'core:mental-control',
      'core:terror',
      'core:charm',
    ]);
    expect(celestial.tags).toContain('energy:unaffiliated-vitality-drain');
  });

  it('halves numeric level requirements on Sem Afinidade combat techniques', () => {
    const technique: CombatAction = {
      id: 'test:required-level-technique',
      name: 'Required level technique',
      kind: 'support',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      requiredLevel: 40,
    };
    const actor = createCharacterCombatActor(
      {
        ...character(),
        level: 20,
        energy: {
          affinity: 'unaffiliated',
          unaffiliatedStage: 'incomplete',
          reserves: {},
        },
      },
      content.items,
      defaults,
      [technique],
      undefined,
      undefined,
      [...content.energies.values()],
    );

    expect(actor.actions.find(({ id }) => id === technique.id)?.requiredLevel).toBe(20);
  });

  it('applies installed alchemical attribute bonuses before deriving combat bars and weapon damage', () => {
    const actor = createCharacterCombatActor(
      {
        ...character(),
        extensions: { installedImplants: ['implant-01', 'implant-02', 'implant-05', 'implant-13'] },
      },
      content.items,
      defaults,
      [],
      undefined,
      content.systems,
    );

    expect(actor.attributes).toMatchObject({ strength: 110, speed: 112, resistance: 162 });
    expect(actor.hp.maximum).toBe(30);
    expect(actor.tenacity.maximum).toBe(1_620);
    expect(actor.actions[0]?.damage?.amount).toBe(385);
  });

  it('converts the regeneration core percentage into combat healing per turn', () => {
    const actor = createCharacterCombatActor(
      {
        ...character(),
        extensions: { installedImplants: ['implant-14'] },
      },
      content.items,
      defaults,
      [],
      undefined,
      content.systems,
    );

    expect(actor.regenerationPerAction).toBe(1);
  });

  it('activates an unused installed soul anchor and keeps consumed anchors disabled', () => {
    const installed = {
      ...character(),
      extensions: { installedImplants: ['implant-20'] },
    };
    const available = createCharacterCombatActor(
      installed,
      content.items,
      defaults,
      [],
      undefined,
      content.systems,
    );
    const broken = createCharacterCombatActor(
      {
        ...installed,
        extensions: { ...installed.extensions, brokenImplants: ['implant-20'] },
      },
      content.items,
      defaults,
      [],
      undefined,
      content.systems,
    );

    expect(available.soulAnchorAvailable).toBe(true);
    expect(broken.soulAnchorAvailable).toBe(false);
  });

  it('uses equipped weapons, item properties, armor mitigation, speed, and configured abilities', () => {
    const ability: CombatAction = {
      id: 'build:fire',
      name: 'Fire',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 2_000,
      accuracy: 1,
      damage: {
        amount: 4,
        channel: 'magical',
        element: 'fire',
        properties: [],
        origin: { kind: 'node', id: 'build:fire' },
      },
    };
    const equipped = {
      ...character(),
      equipment: {
        ...character().equipment,
        primary: 'gear:adamantite-breaker',
        chest: 'gear:vibranium-plate',
      },
    };
    const actor = createCharacterCombatActor(equipped, content.items, defaults, [ability]);
    expect(actor.actions.map((action) => action.id)).toEqual([
      'gear:adamantite-breaker',
      ability.id,
    ]);
    expect(actor.actions[0]).toMatchObject({
      damage: { amount: 57, subtype: 'crushing', properties: ['armor-penetrating', 'adamantite'] },
      properties: ['armor-penetrating', 'adamantite'],
    });
    expect(actor.mitigation.physical).toBeCloseTo(0.2);
    expect(actor.attributes.speed).toBe(12);
    expect(actor.equipment).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'gear:adamantite-breaker',
          properties: expect.arrayContaining(['armor-penetrating', 'adamantite']),
        }),
        expect.objectContaining({
          id: 'gear:vibranium-plate',
          properties: expect.arrayContaining([
            'impact-absorbing',
            'metallic-armor',
            'corporeal-armor',
          ]),
        }),
      ]),
    );
  });

  it('carries the equipped heart stake property into the combat action', () => {
    const equipped = {
      ...character(),
      equipment: { ...character().equipment, primary: 'gear:vampire-stake' },
    };
    const actor = createCharacterCombatActor(equipped, content.items, defaults);

    expect(actor.actions[0]).toMatchObject({
      id: 'gear:vampire-stake',
      damage: { properties: expect.arrayContaining(['stake-to-heart']) },
    });
  });

  it('carries the equipped soul blade property into the combat action', () => {
    const equipped = {
      ...character(),
      equipment: { ...character().equipment, primary: 'gear:soul-piercer' },
    };
    const actor = createCharacterCombatActor(equipped, content.items, defaults);

    expect(actor.actions[0]).toMatchObject({
      id: 'gear:soul-piercer',
      damage: { properties: expect.arrayContaining(['soul-strike']) },
    });
  });

  it('uses the declared slot weapon and rejects impossible combat profiles', () => {
    const mithril = {
      ...character(),
      equipment: { ...character().equipment, primary: 'gear:mithril-spear' },
    };
    expect(createCharacterCombatActor(mithril, content.items, defaults).attributes.speed).toBe(14);
    expect(() =>
      createCharacterCombatActor(
        {
          ...character(),
          attributes: {
            ...character().attributes,
            physical: { ...character().attributes.physical, speed: 0 },
          },
        },
        content.items,
        defaults,
      ),
    ).toThrow('Character needs positive Speed for combat.');
    expect(() =>
      createCharacterCombatActor(
        { ...character(), equipment: { ...character().equipment, primary: 'missing' } },
        content.items,
        defaults,
      ),
    ).toThrow('Unknown equipped item: missing.');
    expect(() =>
      createCharacterCombatActor(character(), content.items, { ...defaults, accuracy: 2 }),
    ).toThrow('Combat defaults have invalid accuracy or interval.');
  });

  it('carries material interactions, resource costs, and energy reserves into combat', () => {
    const anchored = createCharacterCombatActor(
      { ...character(), equipment: { ...character().equipment, primary: 'gear:unobtanio-spear' } },
      content.items,
      defaults,
    );
    const focusCharacter = {
      ...character(),
      energy: { affinity: 'mana', reserves: { mana: 4 } },
      equipment: { ...character().equipment, primary: 'gear:dilthio-wand' },
    };
    const focus = createCharacterCombatActor(focusCharacter, content.items, defaults);
    expect(anchored.actions[0]?.damage?.properties).toContain('anchoring');
    expect(focus.actions[0]?.cost).toEqual({ resource: 'mana', amount: 1 });
    expect(focus.energy.mana).toBe(9);
    const gold = createCharacterCombatActor(
      { ...character(), equipment: { ...character().equipment, primary: 'gear:gold-conductor' } },
      content.items,
      defaults,
    );
    expect(gold.actions[0]?.damage).toMatchObject({
      channel: 'magical',
      element: 'lightning',
      properties: expect.arrayContaining(['conductive']),
    });
  });

  it('derives Mana and Aura reserves from energy attributes and restores saved HP', () => {
    const prepared = {
      ...character(),
      attributes: {
        ...character().attributes,
        energetic: { mana: 5, chi: 3 },
      },
      energy: { affinity: 'mana', reserves: {} },
      extensions: { combatHp: 17 },
    };
    const actor = createCharacterCombatActor(prepared, content.items, defaults);
    expect(actor.energy).toMatchObject({ mana: 50, aura: 0 });
    expect(actor.hp).toEqual({ current: 17, maximum: 30 });
    expect(() =>
      createCharacterCombatActor(
        { ...prepared, extensions: { combatHp: 31 } },
        content.items,
        defaults,
      ),
    ).toThrow('Character has invalid saved HP.');
  });

  it('activates only the reserve belonging to an awakened energy path', () => {
    const aura = createCharacterCombatActor(
      {
        ...character(),
        attributes: {
          ...character().attributes,
          energetic: { mana: 5, chi: 3 },
        },
        energy: { affinity: 'aura', reserves: { mana: 40, aura: 2 } },
      },
      content.items,
      defaults,
    );
    const mana = createCharacterCombatActor(
      {
        ...character(),
        energy: { affinity: 'mana', reserves: { mana: 2, aura: 40 } },
      },
      content.items,
      defaults,
    );
    const derivedAura = createCharacterCombatActor(
      {
        ...character(),
        attributes: { ...character().attributes, energetic: { chi: 3 } },
        energy: { affinity: 'aura', reserves: {} },
      },
      content.items,
      defaults,
    );
    const derivedMana = createCharacterCombatActor(
      { ...character(), energy: { affinity: 'mana', reserves: {} } },
      content.items,
      defaults,
    );

    expect(aura.energy).toMatchObject({ mana: 0, aura: 2 });
    expect(mana.energy).toMatchObject({ mana: 2, aura: 0 });
    expect(derivedAura.energy).toMatchObject({ mana: 0, aura: 3 });
    expect(derivedMana.energy).toMatchObject({ mana: 0 });
  });

  it('activates Devoto Aura sensing and Equal to Heavens sixth sense at their Chi thresholds', () => {
    const beforeDevoto = {
      ...character(),
      attributes: {
        ...character().attributes,
        energetic: { chi: 14_999 },
      },
      energy: { affinity: 'aura', reserves: {} },
    };
    const atDevoto = {
      ...beforeDevoto,
      attributes: { ...beforeDevoto.attributes, energetic: { chi: 15_000 } },
    };
    const atEqualToHeavens = {
      ...beforeDevoto,
      attributes: { ...beforeDevoto.attributes, energetic: { chi: 100_000 } },
    };
    const concealingEqualToHeavens = {
      ...atEqualToHeavens,
      energy: { affinity: 'aura', reserves: {}, auraDensityConcealed: true },
    };
    const concealingBeforeEqualToHeavens = {
      ...beforeDevoto,
      energy: { affinity: 'aura', reserves: {}, auraDensityConcealed: true },
    };
    const definitions = [...content.energies.values()];
    const beforeActor = createCharacterCombatActor(
      beforeDevoto,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      definitions,
    );
    const devotoActor = createCharacterCombatActor(
      atDevoto,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      definitions,
    );
    const equalToHeavensActor = createCharacterCombatActor(
      atEqualToHeavens,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      definitions,
    );
    const concealedEqualToHeavensActor = createCharacterCombatActor(
      concealingEqualToHeavens,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      definitions,
    );
    const concealedBeforeEqualToHeavensActor = createCharacterCombatActor(
      concealingBeforeEqualToHeavens,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      definitions,
    );

    expect(beforeActor.tags).not.toContain('energy:aura-sense');
    expect(devotoActor.tags).toContain('energy:aura-sense');
    expect(devotoActor.tags).not.toContain('energy:aura-sixth-sense');
    expect(equalToHeavensActor.tags).toContain('energy:aura-sixth-sense');
    expect(equalToHeavensActor.energyPower).toBe(100_000);
    expect(equalToHeavensActor.perceivedEnergyPower).toBeUndefined();
    expect(concealedEqualToHeavensActor.energyPower).toBe(100_000);
    expect(concealedEqualToHeavensActor.perceivedEnergyPower).toBe(1_000);
    expect(concealedBeforeEqualToHeavensActor.perceivedEnergyPower).toBeUndefined();
  });

  it('executes player-authored Aura Ego status effects in simulated combat', () => {
    const authored = saveAuraEgoManifestation(
      {
        ...character(),
        attributes: { ...character().attributes, energetic: { chi: 1_000 } },
        energy: { affinity: 'aura', reserves: { aura: 1_000 } },
      },
      {
        style: 'controller',
        name: 'Laço da Aurora',
        description: 'Fios prendem a intenção hostil.',
        effects: [{ id: 'core:poison', category: 'dot', potency: 4, counter: 6 }],
      },
    );
    const player = createCharacterCombatActor(
      authored,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      [...content.energies.values()],
    );
    const combat = createCombatState(
      'aura-ego-authored-effect',
      [player, targetDummy()],
      41,
      {},
      undefined,
      [...content.effects.values()] as unknown as CombatStatusDefinition[],
    );

    const result = advanceCombat(combat, 1_500);
    const target = result.actors.find(({ id }) => id === 'z-dummy');
    expect(player.actions.find(({ id }) => id === 'aura:ego-controller')).toMatchObject({
      name: 'Laço da Aurora',
      effects: expect.arrayContaining([
        { id: 'core:poison', category: 'dot', potency: 4, counter: 6 },
      ]),
    });
    expect(target?.effects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'core:poison', potency: 4 })]),
    );
    expect(result.log.some(({ effectsApplied }) => effectsApplied.includes('core:poison'))).toBe(
      true,
    );
  });

  it('keeps the perceived Aura value finite for modded realms and legacy characters without Chi', () => {
    const aura = content.energies.get('energy:aura')!;
    const moddedAura: EnergyDefinition = {
      ...aura,
      realms: aura.realms?.map((realm) => ({
        ...realm,
        minimumChi: 0,
        benefits: { ...realm.benefits, sixthSense: true, auraDensityMultiplier: 100 },
      })),
    };
    const noChiCharacter = {
      ...character(),
      attributes: { ...character().attributes, energetic: {} },
      energy: { affinity: 'aura', reserves: {}, auraDensityConcealed: true },
    };
    const actor = createCharacterCombatActor(
      noChiCharacter,
      content.items,
      defaults,
      [],
      undefined,
      undefined,
      [...content.energies.values()].map((definition) =>
        definition.id === 'energy:aura' ? moddedAura : definition,
      ),
    );

    expect(actor.energyPower).toBe(0);
    expect(actor.perceivedEnergyPower).toBe(0);
  });

  it('applies Aura realm density to every Aura-tagged attack including mod actions', () => {
    const auraAction: CombatAction = {
      id: 'mod:aura-beam',
      name: 'Aura beam',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['energy', 'aura'],
      damage: {
        amount: 50,
        channel: 'magical',
        properties: ['aura'],
        origin: { kind: 'mod', id: 'mod:aura-beam' },
      },
    };
    const ordinaryAction: CombatAction = {
      ...auraAction,
      id: 'mod:ordinary-beam',
      name: 'Ordinary beam',
      properties: ['magic'],
      damage: {
        ...auraAction.damage!,
        properties: ['magic'],
        origin: { kind: 'mod', id: 'mod:ordinary-beam' },
      },
    };
    const damageMarkedAction: CombatAction = {
      ...auraAction,
      id: 'mod:aura-damage-mark',
      properties: ['energy'],
      damage: {
        ...auraAction.damage!,
        origin: { kind: 'mod', id: 'mod:aura-damage-mark' },
      },
    };
    const actionMarkedAction: CombatAction = {
      ...auraAction,
      id: 'mod:aura-action-mark',
      damage: {
        ...auraAction.damage!,
        properties: ['magic'],
        origin: { kind: 'mod', id: 'mod:aura-action-mark' },
      },
    };
    const officialEnergies = [...content.energies.values()];
    const actorAtChi = (
      chi: number,
      energyDefinitions = officialEnergies,
      actionDefinitions: CombatAction[] = [
        auraAction,
        damageMarkedAction,
        actionMarkedAction,
        ordinaryAction,
      ],
    ) =>
      createCharacterCombatActor(
        {
          ...character(),
          attributes: { ...character().attributes, energetic: { chi } },
          energy: { affinity: 'aura', reserves: { aura: chi } },
        },
        content.items,
        defaults,
        actionDefinitions,
        undefined,
        undefined,
        energyDefinitions,
      );
    const initiated = actorAtChi(0);
    const sage = actorAtChi(30_000);
    const heavens = actorAtChi(100_000);

    expect(initiated.actions.find(({ id }) => id === auraAction.id)?.damage?.amount).toBe(50);
    expect(sage.actions.find(({ id }) => id === auraAction.id)?.damage?.amount).toBe(500);
    expect(sage.actions.find(({ id }) => id === damageMarkedAction.id)?.damage?.amount).toBe(500);
    expect(sage.actions.find(({ id }) => id === actionMarkedAction.id)?.damage?.amount).toBe(500);
    expect(sage.actions.find(({ id }) => id === 'aura:materialize')?.damage?.amount).toBe(3_000);
    expect(heavens.actions.find(({ id }) => id === auraAction.id)?.damage?.amount).toBe(5_000);
    expect(heavens.actions.find(({ id }) => id === 'aura:materialize')?.damage?.amount).toBe(
      30_000,
    );
    expect(sage.actions.find(({ id }) => id === ordinaryAction.id)?.damage?.amount).toBe(50);

    const fractionalAuraAction: CombatAction = {
      ...auraAction,
      id: 'mod:fractional-aura-beam',
      damage: {
        ...auraAction.damage!,
        amount: 51,
        origin: { kind: 'mod', id: 'mod:fractional-aura-beam' },
      },
    };
    const fractionalEnergyDefinitions = officialEnergies.map((energy) =>
      energy.id === 'energy:aura'
        ? {
            ...energy,
            realms: energy.realms?.map((realm) =>
              realm.id === 'aura:sage'
                ? {
                    ...realm,
                    benefits: { ...realm.benefits, auraDensityMultiplier: 1.5 },
                  }
                : realm,
            ),
          }
        : energy,
    );
    const fractionalAuraActor = actorAtChi(30_000, fractionalEnergyDefinitions, [
      fractionalAuraAction,
    ]);
    expect(
      fractionalAuraActor.actions.find(({ id }) => id === fractionalAuraAction.id)?.damage?.amount,
    ).toBe(76);
  });

  it('uses secondary weapons, ranged precision, and unequipped items without combat profiles', () => {
    const secondaryItem = {
      ...content.items.get('gear:mithril-spear')!,
      id: 'gear:secondary-spear',
      slot: 'secondary' as const,
    };
    const rangedItem = {
      ...content.items.get('gear:mithril-spear')!,
      id: 'gear:ranged-bow',
      slot: 'primary' as const,
      combat: {
        damage: {
          amount: 10,
          channel: 'physical' as const,
          properties: ['ranged'],
          origin: { kind: 'weapon' as const, id: 'gear:ranged-bow' },
        },
      },
    };
    const noProfile = { ...content.items.get('gear:iron-plate')!, id: 'gear:plain-plate' };
    const modifiedItem = {
      ...rangedItem,
      id: 'gear:plain-modified',
      properties: undefined,
      combat: {
        damage: {
          ...rangedItem.combat!.damage!,
          properties: [],
          modifiers: [
            {
              id: 'edge',
              operation: 'add' as const,
              value: 2,
              potency: 1,
              origin: { kind: 'item' as const, id: 'edge' },
            },
          ],
        },
      },
    };
    const implicitPropertiesItem = {
      ...rangedItem,
      id: 'gear:implicit-properties',
      combat: { damage: { ...rangedItem.combat!.damage!, properties: undefined } },
    } as unknown as ItemDefinition;
    const extendedItems = new Map<string, ItemDefinition>(content.items);
    extendedItems.set(secondaryItem.id, secondaryItem);
    extendedItems.set(rangedItem.id, rangedItem);
    extendedItems.set(noProfile.id, noProfile);
    extendedItems.set(modifiedItem.id, modifiedItem);
    extendedItems.set(implicitPropertiesItem.id, implicitPropertiesItem);
    const extended = { ...content, items: extendedItems };
    const secondary = createCharacterCombatActor(
      {
        ...character(),
        equipment: { ...character().equipment, secondary: secondaryItem.id, chest: noProfile.id },
      },
      extended.items,
      defaults,
    );
    expect(secondary.actions[0]?.id).toBe(secondaryItem.id);
    expect(secondary.actions[0]?.damage?.amount).toBe(41);
    const ranged = createCharacterCombatActor(
      { ...character(), equipment: { ...character().equipment, primary: rangedItem.id } },
      extended.items,
      defaults,
    );
    expect(ranged.actions[0]).toMatchObject({
      kind: 'ranged',
      damage: { amount: 24, properties: expect.arrayContaining(['ranged']) },
    });
    const modified = createCharacterCombatActor(
      { ...character(), equipment: { ...character().equipment, primary: modifiedItem.id } },
      extended.items,
      defaults,
    );
    expect(modified.actions[0]?.damage?.modifiers?.[0]?.origin).toEqual({
      kind: 'item',
      id: 'edge',
    });
    const implicit = createCharacterCombatActor(
      {
        ...character(),
        equipment: { ...character().equipment, primary: implicitPropertiesItem.id },
      },
      extended.items,
      defaults,
    );
    expect(implicit.actions[0]?.kind).toBe('attack');
  });

  it('rejects invalid character bars, equipped profiles, and malformed combat defaults', () => {
    expect(() =>
      createCharacterCombatActor(
        {
          ...character(),
          attributes: {
            ...character().attributes,
            physical: { ...character().attributes.physical, vigor: Number.MAX_SAFE_INTEGER },
          },
        },
        content.items,
        defaults,
      ),
    ).toThrow('invalid combat bars');
    const badMitigation = {
      ...content.items.get('gear:iron-plate')!,
      combat: { mitigation: { physical: 1, magical: 0 } },
    };
    const invalidMitigationContent = {
      ...content,
      items: new Map([
        ...content.items,
        ['gear:bad-armor', { ...badMitigation, id: 'gear:bad-armor' }],
      ]),
    };
    expect(() =>
      createCharacterCombatActor(
        { ...character(), equipment: { ...character().equipment, chest: 'gear:bad-armor' } },
        invalidMitigationContent.items,
        defaults,
      ),
    ).toThrow('invalid physical mitigation');
    expect(() =>
      createCharacterCombatActor(character(), content.items, { ...defaults, intervalMs: 0 }),
    ).toThrow('invalid accuracy or interval');
    expect(() =>
      createCharacterCombatActor(
        {
          ...character(),
          attributes: {
            ...character().attributes,
            physical: { ...character().attributes.physical, strength: Number.NaN },
          },
        },
        content.items,
        defaults,
      ),
    ).toThrow('invalid physical attributes');
    expect(
      createCharacterCombatActor(
        { ...character(), extensions: { combatEvasion: { chance: 'bad', guaranteed: 1 } } },
        content.items,
        defaults,
      ).evasion,
    ).toBeUndefined();
    expect(
      createCharacterCombatActor(
        { ...character(), extensions: { combatEvasion: { chance: 0.2, guaranteed: 2 } } },
        content.items,
        defaults,
      ).evasion,
    ).toEqual({ chance: 0.2, guaranteed: 2 });
    const negativeSpeed = {
      ...content.items.get('gear:iron-plate')!,
      id: 'gear:negative-speed',
      combat: { speed: -20 },
    };
    const negativeSpeedItems = new Map<string, ItemDefinition>(content.items);
    negativeSpeedItems.set(negativeSpeed.id, negativeSpeed);
    expect(() =>
      createCharacterCombatActor(
        { ...character(), equipment: { ...character().equipment, chest: negativeSpeed.id } },
        negativeSpeedItems,
        defaults,
      ),
    ).toThrow('Character needs positive Speed for combat.');
    const energyItem = {
      ...content.items.get('gear:iron-plate')!,
      id: 'gear:energy-item',
      combat: { energyBonus: { focus: 5 } },
    };
    const energyItems = new Map<string, ItemDefinition>(content.items);
    energyItems.set(energyItem.id, energyItem);
    expect(
      createCharacterCombatActor(
        { ...character(), equipment: { ...character().equipment, chest: energyItem.id } },
        energyItems,
        defaults,
      ).energy.focus,
    ).toBe(5);
    const manaBonusItem = {
      ...energyItem,
      id: 'gear:mana-bonus',
      combat: { energyBonus: { mana: 5 } },
    };
    energyItems.set(manaBonusItem.id, manaBonusItem);
    expect(
      createCharacterCombatActor(
        {
          ...character(),
          energy: { affinity: 'aura', reserves: { mana: 10 } },
          equipment: { ...character().equipment, chest: manaBonusItem.id },
        },
        energyItems,
        defaults,
      ).energy.mana,
    ).toBe(0);
  });

  it('copies racial actions and effects, preserves legacy stat gaps, and rejects overflowing regeneration', () => {
    const action: CombatAction = {
      id: 'race:test-action',
      name: 'Racial action',
      kind: 'heal',
      target: 'self',
      intervalMs: 1_000,
      accuracy: 1,
      healing: 1,
    };
    const race = {
      ...content.races.get('human')!,
      combatTag: { id: 'race:test-tag' },
      combatActions: [action],
      combatStartEffects: [{ id: 'race:test-effect', category: 'buff', potency: 1, counter: 1 }],
    } as unknown as RaceDefinition;
    const physical = { ...character().attributes.physical, legacy: undefined as unknown as number };
    const actorWithRace = createCharacterCombatActor(
      { ...character(), attributes: { ...character().attributes, physical } },
      content.items,
      defaults,
      [action],
      race,
    );
    expect(actorWithRace.attributes.legacy).toBe(0);
    expect(actorWithRace.actions.map((entry) => entry.id)).toEqual([
      'base:unarmed-strike',
      action.id,
      action.id,
    ]);
    expect(actorWithRace.tags).toContain('race:test-tag');
    expect(actorWithRace.effects).toEqual([
      {
        id: 'race:test-effect',
        category: 'buff',
        potency: 1,
        counter: 1,
        source: { kind: 'race', id: 'human' },
      },
    ]);

    const system = content.systems.get('system:alchemy')!;
    const entries = system.entries.map((entry) =>
      entry.id === 'implant-14' ? { ...entry, regenerationPercentPerTurn: 1e308 } : entry,
    );
    const systems = new Map(content.systems).set('system:alchemy', {
      ...system,
      entries,
    } as SystemDefinition);
    expect(() =>
      createCharacterCombatActor(
        { ...character(), extensions: { installedImplants: ['implant-14'] } },
        content.items,
        defaults,
        [],
        undefined,
        systems,
      ),
    ).toThrow('Character implants produce invalid regeneration.');
    expect(
      createCharacterCombatActor(
        { ...character(), extensions: { combatEvasion: { chance: 0.5 } } },
        content.items,
        defaults,
      ).evasion,
    ).toBeUndefined();
  });

  it('applies the Fairy small form and Dragon complete form to combat bars and attributes', () => {
    const fairy = createCharacterCombatActor(
      {
        ...character(),
        raceId: 'fairy',
        racialForm: 'small',
        extensions: { combatHp: 30 },
      },
      content.items,
      defaults,
      [],
      content.races.get('fairy'),
    );
    expect(fairy.attributes).toMatchObject({ vigor: 6, resistance: 8, speed: 12 });
    expect(fairy.hp).toEqual({ current: 6, maximum: 6 });
    expect(fairy.tenacity.maximum).toBe(16);
    expect(fairy.guarantees?.evasions).toBe(2);
    expect(fairy.effects).toContainEqual(
      expect.objectContaining({ id: 'core:haste', counter: 0, persistent: true }),
    );
    const fairyState = createCombatState('fairy-small-form', [fairy, targetDummy()], 51, {}, [
      ...content.enemyTags.values(),
    ]);
    expect(fairyState.actors.find(({ id }) => id === fairy.id)?.hp).toEqual({
      current: 6,
      maximum: 6,
    });
    expect(fairyState.actors.find(({ id }) => id === fairy.id)?.tenacity.maximum).toBe(16);

    const dragon = createCharacterCombatActor(
      { ...character(), raceId: 'dragon', racialForm: 'complete' },
      content.items,
      defaults,
      [],
      content.races.get('dragon'),
    );
    expect(dragon.attributes).toMatchObject({
      vigor: 12,
      resistance: 16,
      speed: 24,
      dexterity: 12,
      precision: 8,
      strength: 20,
    });
    expect(dragon.hp.maximum).toBe(60);
    expect(dragon.tenacity.maximum).toBe(160);
    expect(dragon.effects).toContainEqual(
      expect.objectContaining({ id: 'core:dragon-complete-form', persistent: true }),
    );
    const dragonState = advanceCombat(
      createCombatState('dragon-complete-form', [dragon, targetDummy()], 52),
      0,
    );
    const dragonCombatant = dragonState.actors.find(({ id }) => id === dragon.id);
    expect(dragonCombatant?.hp.maximum).toBe(60);
    expect(dragonCombatant?.tenacity.maximum).toBe(160);
    expect(dragonState.log.find(({ actorId }) => actorId === dragon.id)?.damageInitial).toBe(70);

    const partialDragon = createCharacterCombatActor(
      { ...character(), raceId: 'dragon', racialForm: 'partial' },
      content.items,
      defaults,
      [],
      content.races.get('dragon'),
    );
    expect(partialDragon.attributes).toMatchObject({
      vigor: 9,
      resistance: 12,
      speed: 18,
      dexterity: 9,
      precision: 6,
      strength: 15,
    });
    expect(partialDragon.hp.maximum).toBe(45);
    expect(partialDragon.tenacity.maximum).toBe(120);

    const humanoidDragon = createCharacterCombatActor(
      { ...character(), raceId: 'dragon' },
      content.items,
      defaults,
      [],
      content.races.get('dragon'),
    );
    expect(humanoidDragon.attributes).toMatchObject({
      vigor: 6,
      resistance: 8,
      speed: 12,
      dexterity: 6,
      precision: 4,
      strength: 10,
    });
  });

  it('expresses Mutant emotional instability through a declarative response to non-Gene-X costs', () => {
    const race = content.races.get('mutant')!;
    const paidMagic: CombatAction = {
      id: 'test:mutant-paid-magic',
      name: 'Paid Magic',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      cost: { resource: 'mana', amount: 1 },
      damage: {
        amount: 1,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-paid-magic' },
      },
    };
    const mutant = createCharacterCombatActor(
      { ...character(), id: 'mutant-emotional-instability', raceId: 'mutant' },
      content.items,
      defaults,
      [],
      race,
    );
    mutant.actions = [paidMagic];
    mutant.actionPriority = [paidMagic.id];
    mutant.energy = { mana: 4 };

    const result = advanceCombat(
      createCombatState('mutant-emotional-instability', [mutant, targetDummy()], 61, {}, [
        ...content.enemyTags.values(),
      ]),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === mutant.id)?.resourceChanges).toContainEqual(
      {
        actorId: mutant.id,
        resource: 'mana',
        before: 4,
        after: 2,
      },
    );
    expect(result.actors.find(({ id }) => id === mutant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 1, counter: 1 }),
    );

    const geneX = createCharacterCombatActor(
      { ...character(), id: 'mutant-stable-gene-x', raceId: 'mutant' },
      content.items,
      defaults,
      [],
      race,
    );
    geneX.actions = [{ ...paidMagic, id: 'test:mutant-gene-x-paid-magic', properties: ['gene-x'] }];
    geneX.actionPriority = [geneX.actions[0]!.id];
    geneX.energy = { mana: 4 };
    const geneXResult = advanceCombat(
      createCombatState(
        'mutant-gene-x-emotional-stability',
        [geneX, targetDummy('gene-x-instability-target')],
        62,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(
      geneXResult.log.find(({ actorId }) => actorId === geneX.id)?.resourceChanges,
    ).toContainEqual({
      actorId: geneX.id,
      resource: 'mana',
      before: 4,
      after: 3,
    });
    expect(geneXResult.actors.find(({ id }) => id === geneX.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:confusion' }),
    );
  });

  it('applies Mutant emotional instability after a doubled status-resource cost', () => {
    const race = content.races.get('mutant')!;
    const chargedSkill: CombatAction = {
      id: 'test:mutant-charged-skill',
      name: 'Charged Skill',
      kind: 'magic',
      target: 'enemy',
      intervalMs: 1_000,
      accuracy: 1,
      properties: ['requires-charge-2'],
      damage: {
        amount: 1,
        channel: 'magical',
        properties: [],
        origin: { kind: 'ability', id: 'test:mutant-charged-skill' },
      },
    };
    const mutant = createCharacterCombatActor(
      { ...character(), id: 'mutant-charge-instability', raceId: 'mutant' },
      content.items,
      defaults,
      [],
      race,
    );
    mutant.actions = [chargedSkill];
    mutant.actionPriority = [chargedSkill.id];
    mutant.effects.push({
      id: 'core:charge',
      category: 'buff',
      potency: 4,
      counter: 1,
      mechanics: {
        operations: [],
        actionRules: {
          grantsForProperties: ['requires-charge-2'],
          consumePotencyForProperties: { 'requires-charge-2': 2 },
        },
      },
    });

    const result = advanceCombat(
      createCombatState(
        'mutant-charge-instability',
        [mutant, targetDummy('charge-instability-target')],
        63,
        {},
        [...content.enemyTags.values()],
      ),
      0,
    );

    expect(result.log.find(({ actorId }) => actorId === mutant.id)?.actionId).toBe(chargedSkill.id);
    expect(result.actors.find(({ id }) => id === mutant.id)?.effects).not.toContainEqual(
      expect.objectContaining({ id: 'core:charge' }),
    );
    expect(result.actors.find(({ id }) => id === mutant.id)?.effects).toContainEqual(
      expect.objectContaining({ id: 'core:confusion', potency: 1, counter: 1 }),
    );
  });
});
