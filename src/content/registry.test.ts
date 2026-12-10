import { describe, expect, it } from 'vitest';
import {
  ContentRecordSchema,
  ActivitySchema,
  EffectSchema,
  RaceSchema,
  ShopSchema,
  SystemSchema,
  type RaceDefinition,
} from './schema';
import { loadContentPacks, loadOfficialContent } from './registry';
import { testPack } from '../test/fixtures';

describe('declarative content registry', () => {
  it('validates racial transition costs, deactivated features, and disabled interactions', () => {
    const doll = loadOfficialContent().races.get('doll')!;
    const transition = doll.racialMechanics!.transitions[0]!;
    expect(transition).toMatchObject({
      id: 'heart-transplant',
      requiredLevel: 101,
      requiredItems: [{ itemId: 'human-heart', quantity: 1 }],
      deactivatedFeatureIds: ['artificial-being', 'heartless'],
    });
    expect(RaceSchema.safeParse(doll).success).toBe(true);
    expect(
      RaceSchema.safeParse({
        ...doll,
        racialMechanics: {
          ...doll.racialMechanics,
          transitions: [
            {
              ...transition,
              requiredItems: [
                { itemId: 'human-heart', quantity: 1 },
                { itemId: 'human-heart', quantity: 2 },
              ],
            },
          ],
        },
      }).success,
    ).toBe(false);
    expect(
      RaceSchema.safeParse({
        ...doll,
        racialMechanics: {
          ...doll.racialMechanics,
          transitions: [
            {
              ...transition,
              disabledInteractionIds: ['duplicate:interaction', 'duplicate:interaction'],
              deactivatedFeatureIds: ['duplicate:feature', 'duplicate:feature'],
            },
          ],
        },
      }).success,
    ).toBe(false);

    const makeRacePack = (nextTransition: Record<string, unknown>) => ({
      manifest: { id: 'test.racial-transitions', name: 'Transition references', version: '1.0.0' },
      records: [
        {
          id: 'human',
          kind: 'race',
          name: 'Human',
          description: 'A test race.',
          racialMechanics: {
            features: [{ id: 'test:feature', name: 'Feature', description: '' }],
            transitions: [nextTransition],
          },
        },
      ],
    });
    const baseTransition = {
      id: 'test:transition',
      name: 'Transition',
      description: '',
      requiredLevel: 1,
      requiredItems: [],
      disabledInteractionIds: [],
      deactivatedFeatureIds: [],
    };

    expect(() =>
      loadContentPacks([
        testPack,
        makeRacePack({
          ...baseTransition,
          requiredItems: [{ itemId: 'missing', quantity: 1 }],
        }),
      ]),
    ).toThrow('Race "human" transition "test:transition" references missing item "missing".');
    expect(() =>
      loadContentPacks([
        testPack,
        makeRacePack({
          ...baseTransition,
          deactivatedFeatureIds: ['missing'],
        }),
      ]),
    ).toThrow('Race "human" transition "test:transition" references missing feature "missing".');
    expect(() =>
      loadContentPacks([
        testPack,
        makeRacePack({
          ...baseTransition,
          disabledInteractionIds: ['missing'],
        }),
      ]),
    ).toThrow(
      'Race "human" transition "test:transition" references missing interaction "missing".',
    );
  });

  it('validates default racial forms against the declared form registry', () => {
    const dragon = loadOfficialContent().races.get('dragon')!;

    expect(dragon.racialMechanics?.defaultFormId).toBe('humanoid');
    expect(RaceSchema.safeParse(dragon).success).toBe(true);
    expect(
      RaceSchema.safeParse({
        ...dragon,
        racialMechanics: {
          ...dragon.racialMechanics,
          defaultFormId: 'missing-form',
        },
      }).success,
    ).toBe(false);
  });

  it('validates Warforged shutdown ratio and duration from racial content', () => {
    const warforged = loadOfficialContent().races.get('warforged')!;
    const shutdown = warforged.racialMechanics!.combatShutdown!;

    expect(shutdown).toEqual({
      extensionKey: 'warforgedShutdownUntilMs',
      damageLossRatio: 0.8,
      durationMs: 43_200_000,
      label: 'Kernel Panic / Thermal Throttling',
      description: expect.any(String),
    });
    expect(RaceSchema.safeParse(warforged).success).toBe(true);
    for (const damageLossRatio of [0, 1.1]) {
      expect(
        RaceSchema.safeParse({
          ...warforged,
          racialMechanics: {
            ...warforged.racialMechanics,
            combatShutdown: { ...shutdown, damageLossRatio },
          },
        }).success,
      ).toBe(false);
    }
    expect(
      RaceSchema.safeParse({
        ...warforged,
        racialMechanics: {
          ...warforged.racialMechanics,
          combatShutdown: { ...shutdown, durationMs: 0 },
        },
      }).success,
    ).toBe(false);
  });

  it('declares a one-time Warforged material preference with reusable combat effects', () => {
    const warforged = loadOfficialContent().races.get('warforged')!;

    expect(warforged.racialMechanics?.combatPreferences).toContainEqual(
      expect.objectContaining({
        id: 'material',
        defaultValue: 'iron',
        lockedAfterSet: true,
        options: [
          { id: 'silver', name: 'Prata' },
          { id: 'iron', name: 'Ferro' },
          { id: 'bronze', name: 'Bronze' },
          { id: 'gold', name: 'Ouro' },
        ],
      }),
    );
    expect(warforged.combatTag?.modifiers.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        'warforged-silver-cursed-damage',
        'warforged-silver-cursed-wounds',
        'warforged-gold-magic-damage',
        'warforged-gold-conjuration-speed',
      ]),
    );
    expect(RaceSchema.safeParse(warforged).success).toBe(true);
  });

  it('registers Intelligent Weapon Rigidity as a scaled exception to status immunity', () => {
    const race = loadOfficialContent().races.get('intelligent-weapon')!;
    const mechanics = race.racialMechanics!;

    expect(mechanics.statusImmunityCategories).toContain('debuff');
    expect(mechanics.statusImmunityExemptions).toEqual(
      expect.arrayContaining(['core:fragile', 'core:rupture', 'core:fragmentation']),
    );
    expect(mechanics.statusPotencyMultipliers).toMatchObject({
      'core:fragile': 2,
      'core:rupture': 2,
      'core:fragmentation': 2,
    });
    expect(mechanics.statusDurationMultipliers).toEqual({});
    expect(RaceSchema.safeParse(race).success).toBe(true);
  });

  it('registers Kong immunity to disease and stopped biological aging', () => {
    const race = loadOfficialContent().races.get('kong')!;

    expect(race.racialMechanics).toMatchObject({
      statusImmunities: ['core:poison'],
      statusImmunityCategories: ['disease'],
      biologicalAgeRateMultiplier: 0,
    });
    expect(RaceSchema.safeParse(race).success).toBe(true);
    expect(
      RaceSchema.safeParse({
        ...race,
        racialMechanics: { ...race.racialMechanics, biologicalAgeRateMultiplier: -1 },
      }).success,
    ).toBe(false);
  });

  it('declares Intelligent Weapon carrier selection and non-autonomous actions', () => {
    const race = loadOfficialContent().races.get('intelligent-weapon')!;

    expect(race.racialMechanics).toMatchObject({
      autonomousActions: false,
      combatPreferences: [
        expect.objectContaining({
          id: 'carrier',
          optionsSource: 'enemy-registry',
          requiredTags: ['base:human'],
        }),
      ],
    });
    expect(RaceSchema.safeParse(race).success).toBe(true);
    expect(
      RaceSchema.safeParse({
        ...race,
        racialMechanics: {
          ...race.racialMechanics,
          combatPreferences: race.racialMechanics!.combatPreferences.map((preference) => ({
            ...preference,
            optionsSource: undefined,
          })),
        },
      }).success,
    ).toBe(false);
  });

  it('declares the Darkin kill reaction as a form-gated universal rule', () => {
    const darkin = loadOfficialContent().races.get('darkin')!;
    const tag = darkin.combatTag!;

    expect(tag).toMatchObject({
      id: 'race:darkin-world-destroyer',
      eventsObserved: ['combat.kill'],
      modifiers: [
        expect.objectContaining({
          id: 'darkin-world-destroyer-refresh-on-kill',
          event: 'combat.kill',
          conditions: [{ path: 'actor.racialForm', op: 'eq', value: 'world-destroyer' }],
          effect: {
            type: 'status_duration_refresh',
            value: { statusId: 'core:darkin-world-destroyer-form', counter: 7 },
          },
        }),
        expect.objectContaining({
          id: 'darkin-world-destroyer-fear-on-kill',
          event: 'combat.kill',
          effect: {
            type: 'area_effect',
            value: expect.objectContaining({
              range: 10,
              scope: 'opposing_side',
              statuses: [{ id: 'core:terror', category: 'control', potency: 5, counter: 1 }],
            }),
          },
        }),
      ],
    });
    expect(RaceSchema.safeParse(darkin).success).toBe(true);
  });

  it('ships a discoverable Kitsune true name on an encounter players can enter', () => {
    const content = loadOfficialContent();
    const kitsune = content.enemies.get('core:p4-kitsune-sora');
    const expedition = content.expeditions.get('core:p4-apexia-quest-1');

    expect(kitsune).toMatchObject({
      name: 'Sora, a raposa errante',
      trueName: 'Sora',
      tags: expect.arrayContaining(['base:deceiver']),
    });
    expect(expedition?.encounters).toContainEqual(
      expect.objectContaining({ enemyId: 'core:p4-kitsune-sora' }),
    );
  });

  it('validates the bounded racial height profile declared for Dwarves', () => {
    const dwarf = loadOfficialContent().races.get('dwarf')!;
    const profile = dwarf.racialMechanics!.heightProfile!;

    expect(profile).toMatchObject({
      extensionKey: 'dwarfHeightMeters',
      label: 'Altura do Anão em metros',
      defaultMeters: 1.3,
      maximumMeters: 1.4,
    });
    expect(RaceSchema.safeParse(dwarf).success).toBe(true);
    expect(
      RaceSchema.safeParse({
        ...dwarf,
        racialMechanics: {
          ...dwarf.racialMechanics,
          heightProfile: { ...profile, defaultMeters: 1.5 },
        },
      }).success,
    ).toBe(false);
    const invalidRange = RaceSchema.safeParse({
      ...dwarf,
      racialMechanics: {
        ...dwarf.racialMechanics,
        heightProfile: {
          ...profile,
          defaultMeters: 1.3,
          minimumMeters: 1.5,
          maximumMeters: 1.4,
        },
      },
    });
    expect(invalidRange.success).toBe(false);
    if (!invalidRange.success) {
      expect(invalidRange.error.issues.map(({ message }) => message)).toEqual(
        expect.arrayContaining([
          'Minimum racial height exceeds its maximum.',
          'Default racial height is below its minimum.',
        ]),
      );
    }
    expect(
      RaceSchema.safeParse({
        ...dwarf,
        racialMechanics: {
          ...dwarf.racialMechanics,
          heightProfile: { ...profile, minimumMeters: 1.2, maximumMeters: 1.5 },
        },
      }).success,
    ).toBe(true);
  });

  it('validates universal combat actions and their status references', () => {
    const system = loadOfficialContent().systems.get('system:true-name-curses')!;
    const action = system.combatActions![0]!;
    expect(SystemSchema.safeParse(system).success).toBe(true);
    expect(action.requirements).toContainEqual({
      path: 'actor.knownTrueNames',
      operator: 'includes_field',
      value: 'target.trueName',
    });

    const missingStatusSystem = {
      id: 'system:test-combat-actions',
      kind: 'system',
      name: 'Test combat actions',
      description: '',
      systemType: 'combat-actions',
      entries: [],
      combatActions: [
        {
          id: 'test:missing-status-action',
          name: 'Missing status',
          kind: 'support',
          target: 'enemy',
          intervalMs: 1_000,
          accuracy: 1,
          effects: [{ id: 'missing:status', category: 'control' }],
        },
      ],
    };
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: [...testPack.records, missingStatusSystem],
        },
      ]),
    ).toThrow('references missing status effect "missing:status"');

    const missingStatusCostSystem = {
      ...missingStatusSystem,
      id: 'system:test-missing-status-cost',
      combatActions: [
        {
          id: 'test:missing-status-cost',
          name: 'Missing status cost',
          kind: 'support',
          target: 'self',
          intervalMs: 1_000,
          accuracy: 1,
          statusCost: { statusId: 'missing:tribute', amount: 2 },
        },
      ],
    };
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: [...testPack.records, missingStatusCostSystem],
        },
      ]),
    ).toThrow('references missing status effect "missing:tribute"');
  });

  it('accepts universal combat actions that do not apply statuses', () => {
    const system = {
      id: 'system:test-no-status-action',
      kind: 'system',
      name: 'Action without status',
      description: '',
      systemType: 'combat-actions',
      entries: [],
      combatActions: [
        {
          id: 'test:no-status-action',
          name: 'Wait',
          kind: 'support',
          target: 'self',
          intervalMs: 1_000,
          accuracy: 1,
        },
      ],
    };
    const content = loadContentPacks([
      {
        ...testPack,
        records: [...testPack.records, system],
      },
    ]);

    expect(content.systems.get(system.id)?.combatActions?.[0]?.effects).toBeUndefined();
  });

  it('validates mount operation constraints on declarative race actions', () => {
    const kong = loadOfficialContent().races.get('kong')!;
    const mountAction = kong.combatActions!.find(({ id }) => id === 'race:kong-cloud-step')!;
    expect(RaceSchema.safeParse(kong).success).toBe(true);

    const invalidActions = [
      { ...mountAction, mount: undefined },
      { ...mountAction, target: 'enemy' },
      {
        ...mountAction,
        damage: {
          amount: 1,
          channel: 'physical',
          properties: [],
          origin: { kind: 'race', id: 'race:kong' },
        },
      },
      { ...mountAction, healing: 1 },
      { ...mountAction, summon: {} },
      { ...mountAction, kind: 'support' },
    ];
    for (const action of invalidActions) {
      expect(
        RaceSchema.safeParse({
          ...kong,
          combatActions: kong.combatActions!.map((candidate) =>
            candidate.id === mountAction.id ? action : candidate,
          ),
        }).success,
      ).toBe(false);
    }
  });

  it('validates the Kong last-order rule and compound Elixir strength gates', () => {
    const kong = loadOfficialContent().races.get('kong')!;
    const blessing = kong.combatActions!.find(
      ({ id }) => id === 'race:kong-golden-elixir-blessing',
    )!;

    expect(kong.combatOrder).toBe('last');
    expect(blessing.requirementsAny).toHaveLength(7);
    expect(RaceSchema.safeParse(kong).success).toBe(true);
    expect(
      RaceSchema.safeParse({
        ...kong,
        combatActions: kong.combatActions!.map((action) =>
          action.id === blessing.id ? { ...action, requirementsAny: [] } : action,
        ),
      }).success,
    ).toBe(false);
  });

  it('validates mod-declared authored combat action fields before runtime use', () => {
    const mutant = loadOfficialContent().races.get('mutant')!;
    const action = mutant.combatActions!.find(({ id }) => id === 'race:mutant-gene-x')!;
    expect(RaceSchema.safeParse(mutant).success).toBe(true);

    const malformedField = {
      ...mutant,
      combatActions: mutant.combatActions!.map((candidate) =>
        candidate.id === action.id
          ? {
              ...candidate,
              authoring: {
                ...candidate.authoring!,
                fields: candidate.authoring!.fields.map((field, index) =>
                  index === 0 ? { ...field, input: 'number' } : field,
                ),
              },
            }
          : candidate,
      ),
    };
    expect(RaceSchema.safeParse(malformedField).success).toBe(false);

    const selectWithoutOptions = {
      ...mutant,
      combatActions: mutant.combatActions!.map((candidate) =>
        candidate.id === action.id
          ? {
              ...candidate,
              authoring: {
                ...candidate.authoring!,
                fields: candidate.authoring!.fields.map((field) =>
                  field.property === 'damage.channel' ? { ...field, options: undefined } : field,
                ),
              },
            }
          : candidate,
      ),
    };
    expect(RaceSchema.safeParse(selectWithoutOptions).success).toBe(false);

    const optionsOnTextField = {
      ...mutant,
      combatActions: mutant.combatActions!.map((candidate) =>
        candidate.id === action.id
          ? {
              ...candidate,
              authoring: {
                ...candidate.authoring!,
                fields: candidate.authoring!.fields.map((field) =>
                  field.property === 'name'
                    ? { ...field, options: [{ value: 'name', label: 'Name' }] }
                    : field,
                ),
              },
            }
          : candidate,
      ),
    };
    expect(RaceSchema.safeParse(optionsOnTextField).success).toBe(false);

    const invalidSelectDefault = {
      ...mutant,
      combatActions: mutant.combatActions!.map((candidate) =>
        candidate.id === action.id
          ? {
              ...candidate,
              authoring: {
                ...candidate.authoring!,
                fields: candidate.authoring!.fields.map((field) =>
                  field.property === 'damage.channel'
                    ? { ...field, defaultValue: 'unknown-channel' }
                    : field,
                ),
              },
            }
          : candidate,
      ),
    };
    expect(RaceSchema.safeParse(invalidSelectDefault).success).toBe(false);

    const damageWithoutTemplate = {
      ...mutant,
      combatActions: mutant.combatActions!.map((candidate) =>
        candidate.id === action.id ? { ...candidate, damage: undefined } : candidate,
      ),
    };
    expect(RaceSchema.safeParse(damageWithoutTemplate).success).toBe(false);

    const duplicateProperty = {
      ...mutant,
      combatActions: mutant.combatActions!.map((candidate) =>
        candidate.id === action.id
          ? {
              ...candidate,
              authoring: {
                ...candidate.authoring!,
                fields: [...candidate.authoring!.fields, candidate.authoring!.fields[0]!],
              },
            }
          : candidate,
      ),
    };
    expect(RaceSchema.safeParse(duplicateProperty).success).toBe(false);
  });

  it('validates declared values and defaults for racial behavioral preferences', () => {
    const demon = loadOfficialContent().races.get('demon')!;
    const preferences = demon.racialMechanics!.combatPreferences;
    const obedience = preferences.find(({ id }) => id === 'demonObedience')!;
    expect(RaceSchema.safeParse(demon).success).toBe(true);

    const invalidDefault = {
      ...demon,
      racialMechanics: {
        ...demon.racialMechanics,
        combatPreferences: preferences.map((preference) =>
          preference.id === obedience.id ? { ...preference, defaultValue: 'missing' } : preference,
        ),
      },
    };
    expect(RaceSchema.safeParse(invalidDefault).success).toBe(false);

    const mixedChoiceModes = {
      ...demon,
      racialMechanics: {
        ...demon.racialMechanics,
        combatPreferences: preferences.map((preference) =>
          preference.id === obedience.id
            ? { ...preference, statusTag: 'mental-negative' }
            : preference,
        ),
      },
    };
    expect(RaceSchema.safeParse(mixedChoiceModes).success).toBe(false);
  });

  it('validates physical transformation and attribute-scaled guarantee operations in race actions', () => {
    const yordle = loadOfficialContent().races.get('yordle')!;
    const grow = yordle.combatActions!.find(({ id }) => id === 'race:yordle:polymorph-grow')!;
    const valid = RaceSchema.safeParse(yordle);
    expect(valid.success).toBe(true);

    const invalidHeight = RaceSchema.safeParse({
      ...yordle,
      racialMechanics: { ...yordle.racialMechanics!, defaultHeightMeters: 0 },
    });
    expect(invalidHeight.success).toBe(false);

    const invalidTransform = RaceSchema.safeParse({
      ...yordle,
      combatActions: yordle.combatActions!.map((action) =>
        action.id === grow.id
          ? {
              ...action,
              effects: action.effects!.map((effect) =>
                effect.id === 'race:yordle:growth-form'
                  ? {
                      ...effect,
                      mechanics: {
                        ...effect.mechanics!,
                        operations: [
                          {
                            trigger: 'on_apply',
                            operation: 'transform_actor',
                            side: 'unchanged',
                            heightMeters: 0,
                          },
                        ],
                      },
                    }
                  : effect,
              ),
            }
          : action,
      ),
    });
    expect(invalidTransform.success).toBe(false);

    const shrink = yordle.combatActions!.find(({ id }) => id === 'race:yordle:polymorph-shrink')!;
    const invalidGuarantee = RaceSchema.safeParse({
      ...yordle,
      combatActions: yordle.combatActions!.map((action) =>
        action.id === shrink.id
          ? {
              ...action,
              effects: action.effects!.map((effect) =>
                effect.id === 'race:yordle:mini-form'
                  ? {
                      ...effect,
                      mechanics: {
                        ...effect.mechanics!,
                        operations: [
                          {
                            trigger: 'on_apply',
                            operation: 'grant_guarantees',
                            target: 'self',
                            guarantee: 'evasions',
                            attribute: 'speed',
                            amountPerAttribute: -1,
                          },
                        ],
                      },
                    }
                  : effect,
              ),
            }
          : action,
      ),
    });
    expect(invalidGuarantee.success).toBe(false);
  });

  it('validates source actions and node IDs declared for derived techniques', () => {
    const content = loadOfficialContent();
    const dragonborn = content.races.get('dragonborn')!;
    const derivative = dragonborn.racialMechanics!.derivedTechniques[0]!;
    const nodeIds = new Set(content.nodes.map(({ id }) => id));
    expect(dragonborn.combatActions?.some(({ id }) => id === derivative.sourceActionId)).toBe(true);
    expect(
      Object.values(derivative.nodeUnlocksByElement)
        .flat()
        .every((id) => nodeIds.has(id)),
    ).toBe(true);

    const raceWithTechnique = (sourceActionId: string, nodeId: string) => ({
      id: 'mod:derived-race',
      kind: 'race',
      name: 'Derived Race',
      description: 'A race that derives techniques.',
      combatActions: [
        {
          id: 'mod:claw',
          name: 'Claw',
          kind: 'attack',
          target: 'enemy',
          intervalMs: 1_000,
          accuracy: 1,
        },
      ],
      racialMechanics: {
        derivedTechniques: [
          {
            id: 'mod:derived-claw',
            name: 'Derived Claw',
            sourceActionId,
            sourceActionName: 'Claw',
            description: 'Build from the source action.',
            nodeUnlocksByElement: { fire: [nodeId] },
          },
        ],
      },
    });
    const packWithRace = (race: object) => ({
      manifest: { id: 'test.derived', name: 'Derived Test', version: '1.0.0' },
      records: [race],
    });

    expect(() =>
      loadOfficialContent([
        packWithRace(raceWithTechnique('mod:missing-action', 'core:source-caster')),
      ]),
    ).toThrow('references missing source action "mod:missing-action"');
    expect(() =>
      loadOfficialContent([packWithRace(raceWithTechnique('mod:claw', 'mod:missing-node'))]),
    ).toThrow('references missing node "mod:missing-node"');
  });

  it('rejects racial height defaults below the configured species minimum', () => {
    const giant = loadOfficialContent().races.get('giant')!;
    const scaling = giant.racialMechanics!.heightScaling!;

    expect(() =>
      RaceSchema.parse({
        ...giant,
        racialMechanics: {
          ...giant.racialMechanics,
          heightScaling: { ...scaling, defaultMeters: scaling.minimumMeters - 1 },
        },
      }),
    ).toThrow('Default racial height cannot be below its minimum.');
  });

  it('configures Slime organic digestion through reusable race and item properties', () => {
    const content = loadOfficialContent();
    const slime = content.races.get('slime')!;
    expect(slime.racialMechanics?.organicDigestion).toEqual({
      itemProperty: 'organic',
      hpPerItem: 10,
    });
    expect(content.items.get('wild-herb')?.properties).toContain('organic');
    expect(content.items.get('human-meat')?.properties).toContain('organic');
    expect(content.items.get('iron-ore')?.properties ?? []).not.toContain('organic');
  });

  it('configures Caelum time distortion and unlocks the celestial countermeasure by stage', () => {
    const content = loadOfficialContent();
    const energy = content.energies.get('energy:unaffiliated')!;
    const celestial = energy.progression.find(({ stage }) => stage === 'celestial-restriction')!;
    const incomplete = energy.progression.find(({ stage }) => stage === 'incomplete')!;
    const expedition = content.expeditions.get('core:p4-caelum-quest-1')!;

    expect(expedition.environment).toMatchObject({
      hazard: 'time-distortion',
      actionIntervalMultiplier: 2,
    });
    expect(celestial.combatTags).toContain('energy:unaffiliated-chosen-by-death');
    expect(incomplete.combatTags).not.toContain('energy:unaffiliated-chosen-by-death');
  });

  it('validates invitation items and race tags on residential expeditions', () => {
    const expedition = {
      id: 'mod:ferros-estate',
      kind: 'expedition',
      name: 'Ferros Estate',
      description: 'A residential encounter.',
      activityKind: 'quest',
      spawnIntervalMs: 60_000,
      deathRewardRetention: 0.25,
      environment: { regionId: 'apexia', type: 'estate', timeOfDay: 'night' },
      encounters: [{ id: 'entry', enemyId: 'core:quarry-stalker', weight: 1 }],
      residentialAccess: {
        residenceId: 'apexia:ferros-estate',
        restrictedRaceTags: ['base:vampiric'],
        invitationItemId: 'blood-vial',
      },
    };
    const pack = (record: object) => ({
      manifest: { id: 'test.residence', name: 'Residence Test', version: '1.0.0' },
      records: [record],
    });

    expect(() => loadOfficialContent([pack(expedition)])).not.toThrow();
    expect(() =>
      loadOfficialContent([
        pack({
          ...expedition,
          residentialAccess: { ...expedition.residentialAccess, invitationItemId: 'missing-item' },
        }),
      ]),
    ).toThrow('requires missing invitation item "missing-item"');
    expect(() =>
      loadOfficialContent([
        pack({
          ...expedition,
          residentialAccess: {
            ...expedition.residentialAccess,
            restrictedRaceTags: ['base:missing-race-tag'],
          },
        }),
      ]),
    ).toThrow('residential access references missing race tag "base:missing-race-tag"');
  });

  it('connects Celestial Premonition to the official quarry stalker ambush', () => {
    const content = loadOfficialContent();
    const energy = content.energies.get('energy:unaffiliated')!;
    const celestial = energy.progression.find(({ stage }) => stage === 'celestial-restriction')!;
    const incomplete = energy.progression.find(({ stage }) => stage === 'incomplete')!;
    const stalker = content.enemies.get('core:quarry-stalker')!;
    const premonition = content.effects.get('energy:unaffiliated-premonition')!;

    expect(celestial.combatTags).toContain('energy:unaffiliated-premonition');
    expect(incomplete.combatTags).not.toContain('energy:unaffiliated-premonition');
    expect(stalker.actions[0]).toMatchObject({
      id: 'core:stalker-pounce',
      kind: 'area',
      properties: expect.arrayContaining(['surprise', 'blind_spot']),
      damage: { properties: expect.arrayContaining(['surprise']) },
    });
    expect(premonition.payload).toMatchObject({
      system: 'status-effect',
      family: 'special',
      canonicalRule: expect.stringContaining('premonição instintiva'),
      mechanics: { durationUnit: 'turns', actionRules: { keepUntilConsumed: true } },
    });
  });

  it('registers usable vertical traversal on Celestial Restriction and the matching Caelum routes', () => {
    const content = loadOfficialContent();
    const celestial = content.energies
      .get('energy:unaffiliated')!
      .progression.find(({ stage }) => stage === 'celestial-restriction')!;

    expect(celestial.traversalCapabilities).toEqual(['air-jump', 'wall-walking']);
    expect(content.races.get('ghost')?.traversalCapabilities).toContain('flight');
    expect(content.races.get('fairy')?.traversalCapabilities).toContain('flight');
    expect(content.races.get('yordle')?.traversalCapabilities).toContain('flight');
    expect(content.activities.get('expedition:caelum:quest:2')?.traversalRequirements).toEqual({
      anyOf: ['flight', 'wall-walking'],
    });
    expect(content.activities.get('expedition:caelum:dungeon:3')?.traversalRequirements).toEqual({
      anyOf: ['flight', 'air-jump'],
    });
  });

  it('declares Yordle dream rules as selectable automatic environmental actions', () => {
    const yordle = loadOfficialContent().races.get('yordle')!;

    expect(yordle.racialMechanics?.combatPreferences).toContainEqual(
      expect.objectContaining({
        id: 'yordleDreamRule',
        defaultValue: 'folded-space',
        options: expect.arrayContaining([
          expect.objectContaining({ id: 'folded-space' }),
          expect.objectContaining({ id: 'time-dilation' }),
        ]),
      }),
    );
    expect(yordle.combatActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'race:yordle:dream-folded-space',
          kind: 'support',
          target: 'self',
          maxUsesPerCombat: 1,
          properties: expect.arrayContaining(['requires-charge-12']),
          environmentChanges: [{ property: 'movementDistanceMultiplier', multiplier: 0.5 }],
        }),
        expect.objectContaining({
          id: 'race:yordle:dream-time-dilation',
          kind: 'support',
          target: 'self',
          maxUsesPerCombat: 1,
          environmentChanges: [{ property: 'actionIntervalMultiplier', multiplier: 2 }],
        }),
      ]),
    );
  });

  it('rejects dream actions that can directly harm or declare invalid environmental multipliers', () => {
    const yordle = loadOfficialContent().races.get('yordle')!;
    const action = yordle.combatActions!.find(({ id }) => id === 'race:yordle:dream-folded-space')!;
    const harmful = {
      ...action,
      kind: 'attack' as const,
      target: 'enemy' as const,
      damage: {
        amount: 1,
        channel: 'physical' as const,
        properties: [],
        origin: { kind: 'race' as const, id: action.id },
      },
    };

    expect(RaceSchema.safeParse({ ...yordle, combatActions: [harmful] }).success).toBe(false);
    expect(
      RaceSchema.safeParse({
        ...yordle,
        combatActions: [
          {
            ...action,
            environmentChanges: [{ property: 'movementDistanceMultiplier', multiplier: -1 }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      RaceSchema.safeParse({
        ...yordle,
        combatActions: [
          {
            ...action,
            environmentChanges: [{ property: 'actionIntervalMultiplier', multiplier: 0 }],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      RaceSchema.safeParse({
        ...yordle,
        combatActions: [
          {
            ...action,
            environmentChanges: [{ property: 'movementDistanceMultiplier', multiplier: 0 }],
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('validates non-empty traversal alternatives on declarative activities', () => {
    const activity = {
      id: 'mod:cliff-route',
      name: 'Cliff Route',
      description: 'A vertical route.',
      kind: 'activity',
      rewardId: 'mod:reward',
      category: 'expedition',
      traversalRequirements: { anyOf: ['flight', 'wall-walking'] },
    };

    expect(ContentRecordSchema.safeParse(activity).success).toBe(true);
    expect(
      ContentRecordSchema.safeParse({
        ...activity,
        traversalRequirements: { anyOf: [] },
      }).success,
    ).toBe(false);
    expect(
      ContentRecordSchema.safeParse({
        ...activity,
        traversalRequirements: { allOf: ['air-jump'] },
      }).success,
    ).toBe(true);
    expect(
      ContentRecordSchema.safeParse({
        ...activity,
        traversalRequirements: {},
      }).success,
    ).toBe(false);
  });

  it('validates finite temporal and spatial multipliers for mod expeditions', () => {
    const record = {
      id: 'mod:distorted-field',
      name: 'Distorted Field',
      description: 'Time and movement vary across this field.',
      kind: 'expedition',
      activityKind: 'quest',
      spawnIntervalMs: 1_000,
      deathRewardRetention: 0,
      environment: { actionIntervalMultiplier: 2, movementDistanceMultiplier: 0 },
      encounters: [{ id: 'mod:field-encounter', enemyId: 'mod:field-enemy', weight: 1 }],
    };

    expect(ContentRecordSchema.safeParse(record).success).toBe(true);
    expect(
      ContentRecordSchema.safeParse({
        ...record,
        environment: { actionIntervalMultiplier: 0 },
      }).success,
    ).toBe(false);
    expect(
      ContentRecordSchema.safeParse({
        ...record,
        environment: { actionIntervalMultiplier: Number.POSITIVE_INFINITY },
      }).success,
    ).toBe(false);
    expect(
      ContentRecordSchema.safeParse({
        ...record,
        environment: { movementDistanceMultiplier: -0.1 },
      }).success,
    ).toBe(false);
  });

  it('validates executable status operations and rejects unknown mechanics', () => {
    const valid = {
      id: 'mod:burn',
      name: 'Burn',
      description: 'Turn damage.',
      kind: 'effect',
      payload: {
        system: 'status-effect',
        mechanics: {
          durationUnit: 'turns',
          operations: [
            {
              trigger: 'turn_end',
              operation: 'damage',
              formula: 'potency',
              amountPerPotency: 2,
              channel: 'magical',
            },
          ],
        },
      },
    };

    expect(EffectSchema.safeParse(valid).success).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                trigger: 'action_start',
                operation: 'resource_transfer',
                from: 'source',
                to: 'self',
                fromResource: 'mana',
                toResource: 'aura',
                amountPerPotency: 3,
              },
            ],
          },
        },
      }).success,
    ).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                trigger: 'turn_end',
                operation: 'resource_transfer',
                from: 'source',
                to: 'source',
                fromResource: 'mana',
                toResource: 'aura',
                amountPerPotency: -1,
              },
            ],
          },
        },
      }).success,
    ).toBe(false);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                trigger: 'on_apply',
                operation: 'transform_actor',
                speciesId: 'vampire',
                side: 'source',
                tags: ['base:vampiric'],
                replaceTags: true,
              },
            ],
          },
        },
      }).success,
    ).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                trigger: 'on_apply',
                operation: 'transform_actor',
                speciesId: '',
                side: 'source',
              },
            ],
          },
        },
      }).success,
    ).toBe(false);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            durationUnit: 'turns',
            operations: [{ trigger: 'turn_end', operation: 'explode' }],
          },
        },
      }).success,
    ).toBe(false);
  });

  it('validates status upkeep and source-scoped effect cleanup operations', () => {
    const valid = {
      id: 'mod:maintained-form',
      name: 'Maintained form',
      description: 'Consumes a status on each action.',
      kind: 'effect',
      payload: {
        system: 'status-effect',
        mechanics: {
          durationUnit: 'turns',
          operations: [
            {
              trigger: 'action_start',
              operation: 'status_consume',
              statusId: 'mod:fury',
              amount: 2,
              removeSelfWhenInsufficient: true,
              removeStatusIds: ['mod:protection'],
              removeSourceId: 'mod:maintained-form',
            },
          ],
        },
      },
    };

    expect(EffectSchema.safeParse(valid).success).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                ...valid.payload.mechanics.operations[0],
                removeStatusIds: undefined,
                removeSourceId: undefined,
              },
            ],
          },
        },
      }).success,
    ).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                ...valid.payload.mechanics.operations[0],
                removeStatusIds: [],
                removeSourceId: undefined,
              },
            ],
          },
        },
      }).success,
    ).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [{ ...valid.payload.mechanics.operations[0], amount: 0 }],
          },
        },
      }).success,
    ).toBe(false);
    expect(
      EffectSchema.safeParse({
        ...valid,
        payload: {
          ...valid.payload,
          mechanics: {
            operations: [
              {
                ...valid.payload.mechanics.operations[0],
                removeSourceId: undefined,
              },
            ],
          },
        },
      }).success,
    ).toBe(false);
  });

  it('validates declarative status dependency thresholds and recovery rules', () => {
    const dependency = {
      id: 'mod:energy-dependency',
      name: 'Energy dependency',
      description: 'Penalizes prolonged energy deprivation.',
      kind: 'effect',
      payload: {
        system: 'status-effect',
        mechanics: {
          operations: [
            {
              trigger: 'turn_end',
              operation: 'status_dependency',
              stateKey: 'mod:energy-dependency',
              requiredStatuses: [
                { statusId: 'mod:fury', minimumPotency: 1, consume: 1 },
                { statusId: 'core:charge', minimumPotency: 4, consume: 4 },
              ],
              missingTurnsBeforePenalty: 3,
              penaltyStatus: { id: 'core:fragile', category: 'debuff', potency: 1, counter: 1 },
              recoveryCategories: ['debuff'],
            },
          ],
        },
      },
    };

    expect(EffectSchema.safeParse(dependency).success).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...dependency,
        payload: {
          ...dependency.payload,
          mechanics: {
            operations: [
              {
                ...dependency.payload.mechanics.operations[0],
                missingTurnsBeforePenalty: 0,
              },
            ],
          },
        },
      }).success,
    ).toBe(false);
  });

  it('validates generic status removal mechanics for combat content', () => {
    const removableEffect = {
      id: 'mod:status-remover',
      name: 'Status remover',
      description: 'Removes one configured status at the end of the turn.',
      kind: 'effect',
      payload: {
        system: 'status-effect',
        mechanics: {
          operations: [
            {
              trigger: 'turn_end',
              operation: 'status_remove',
              statusId: 'core:burn',
            },
          ],
        },
      },
    };

    expect(EffectSchema.safeParse(removableEffect).success).toBe(true);
    expect(
      EffectSchema.safeParse({
        ...removableEffect,
        payload: {
          ...removableEffect.payload,
          mechanics: {
            operations: [
              {
                ...removableEffect.payload.mechanics.operations[0],
                trigger: 'combat_start',
              },
            ],
          },
        },
      }).success,
    ).toBe(false);
  });

  it('makes the Dragonborn Tiara equippable and obtainable from the fragment shop', () => {
    const content = loadOfficialContent();
    const tiara = content.items.get('gear:dragonborn-tiara')!;
    const offer = content.shops
      .get('shop:fragments')!
      .entries.find(({ itemId }) => itemId === tiara.id);

    expect(tiara).toMatchObject({
      name: 'Tiara Dracônica',
      slot: 'head',
      properties: ['dragonborn-tiara'],
    });
    expect(offer).toMatchObject({ itemId: tiara.id, currency: 'fragments', stock: -1 });
  });

  it('makes Mutant post-combat treatment consumable and obtainable', () => {
    const content = loadOfficialContent();
    const treatment = content.items.get('mutant-postcombat-treatment');
    const offer = content.shops
      .get('shop:fragments')!
      .entries.find(({ itemId }) => itemId === treatment?.id);

    expect(treatment?.consumable).toEqual({
      effect: 'remove-statuses',
      statusIds: ['core:poison', 'core:bleeding'],
    });
    expect(offer).toMatchObject({ itemId: treatment?.id, currency: 'fragments', price: 12 });
  });

  it('registers language definitions for racial capabilities and activity requirements', () => {
    const official = loadOfficialContent() as ReturnType<typeof loadOfficialContent> & {
      languages?: Map<string, { name: string }>;
    };
    const angel = official.races.get('angel');
    const triton = official.races.get('triton');
    const study = official.activities.get('read-celestial-inscriptions');
    const draconicStudy = official.activities.get('read-draconic-inscriptions');
    const demonicStudy = official.activities.get('recite-demonic-seals');

    expect(official.languages?.get('language:celestial')?.name).toBe('Celestial');
    expect(official.languages?.get('language:draconian')?.name).toBe('Draconiano');
    expect(official.languages?.get('language:demonic')?.name).toBe('Demoníaco');
    expect(angel?.racialMechanics?.languageCapabilities).toEqual({
      understandsAll: true,
      understands: [],
      speaks: ['language:celestial'],
    });
    expect(triton?.racialMechanics?.languageCapabilities).toMatchObject({
      understandsAll: true,
      understandsExcept: ['language:draconian', 'language:demonic'],
      speaksAll: true,
      speaksExcept: ['language:draconian', 'language:demonic'],
      additionalLanguage: {
        requiredLevel: 100,
        extensionKey: 'tritonAdditionalLanguage',
      },
    });
    expect(study?.languageRequirements).toEqual({ understands: ['language:celestial'] });
    expect(draconicStudy?.languageRequirements).toEqual({
      understands: ['language:draconian'],
      speaks: ['language:draconian'],
    });
    expect(demonicStudy?.languageRequirements).toEqual({
      understands: ['language:demonic'],
      speaks: ['language:demonic'],
    });
    expect(
      ActivitySchema.safeParse({
        id: 'activity:empty-language-requirement',
        kind: 'activity',
        name: 'Empty language requirement',
        description: '',
        rewardId: 'reward:test',
        category: 'study',
        languageRequirements: {},
      }).success,
    ).toBe(false);

    const modPack = {
      manifest: { id: 'test.language-pack', name: 'Language pack', version: '1.0.0' },
      records: [
        {
          id: 'language:mod-tongue',
          kind: 'language',
          name: 'Mod Tongue',
          description: 'A language contributed by a content pack.',
        },
        {
          id: 'race:mod-linguist',
          kind: 'race',
          name: 'Mod Linguist',
          description: '',
          racialMechanics: {
            languageCapabilities: {
              understands: ['language:mod-tongue'],
              speaks: ['language:mod-tongue'],
            },
          },
        },
      ],
    };
    const extended = loadOfficialContent([modPack]) as ReturnType<typeof loadOfficialContent> & {
      languages?: Map<string, { name: string }>;
    };

    expect(extended.languages?.get('language:mod-tongue')?.name).toBe('Mod Tongue');
    expect(
      extended.races.get('race:mod-linguist')?.racialMechanics?.languageCapabilities,
    ).toMatchObject({
      speaks: ['language:mod-tongue'],
    });

    expect(() =>
      loadOfficialContent([
        {
          manifest: { id: 'test.missing-language', name: 'Missing language', version: '1.0.0' },
          records: [
            {
              id: 'activity:missing-language',
              kind: 'activity',
              name: 'Missing language',
              description: '',
              rewardId: 'expedition-entry',
              category: 'study',
              languageRequirements: { understands: ['language:missing'] },
            },
          ],
        },
      ]),
    ).toThrow(
      'Activity "activity:missing-language" references missing language "language:missing".',
    );

    expect(() =>
      loadOfficialContent([
        {
          manifest: {
            id: 'test.missing-racial-language',
            name: 'Missing language',
            version: '1.0.0',
          },
          records: [
            {
              id: 'race:missing-linguist',
              kind: 'race',
              name: 'Missing Linguist',
              description: '',
              racialMechanics: {
                languageCapabilities: { speaks: ['language:missing'] },
              },
            },
          ],
        },
      ]),
    ).toThrow('Race "race:missing-linguist" references missing language "language:missing".');
  });

  it('registers moral activity alignment and validates racial status consequences', () => {
    const official = loadOfficialContent();
    const angel = official.races.get('angel')!;

    expect(official.activities.get('lift-purse')?.moralAlignment).toBe('evil');
    expect(angel.racialMechanics?.moralConsequences?.evil).toEqual([
      { id: 'core:confusion', category: 'control', potency: 15, counter: 4 },
      { id: 'core:terror', category: 'control', potency: 15, counter: 1 },
    ]);
    expect(RaceSchema.safeParse(angel).success).toBe(true);
    expect(
      ActivitySchema.safeParse({
        id: 'activity:invalid-moral-alignment',
        kind: 'activity',
        name: 'Invalid moral alignment',
        description: '',
        rewardId: 'reward:test',
        category: 'social',
        moralAlignment: 'malicious',
      }).success,
    ).toBe(false);

    expect(() =>
      loadOfficialContent([
        {
          manifest: {
            id: 'test.missing-moral-status',
            name: 'Missing moral status',
            version: '1.0.0',
          },
          records: [
            {
              id: 'race:missing-moral-status',
              kind: 'race',
              name: 'Missing Moral Status',
              description: '',
              racialMechanics: {
                moralConsequences: {
                  evil: [{ id: 'status:missing', category: 'control', potency: 1, counter: 1 }],
                },
              },
            },
          ],
        },
      ]),
    ).toThrow(
      'Race "race:missing-moral-status" moral consequence for "evil" references missing status "status:missing".',
    );

    expect(() =>
      loadOfficialContent([
        {
          manifest: {
            id: 'test.non-status-moral-effect',
            name: 'Non-status moral effect',
            version: '1.0.0',
          },
          records: [
            {
              id: 'effect:not-a-status',
              kind: 'effect',
              name: 'Not a status',
              description: '',
              payload: { system: 'other' },
            },
            {
              id: 'race:non-status-moral-effect',
              kind: 'race',
              name: 'Non-status moral effect',
              description: '',
              racialMechanics: {
                moralConsequences: {
                  good: undefined,
                  neutral: [{ id: 'effect:not-a-status', category: 'control' }],
                },
              },
            },
          ],
        },
      ]),
    ).toThrow(
      'Race "race:non-status-moral-effect" moral consequence for "neutral" references missing status "effect:not-a-status".',
    );
  });

  it('loads official content through the same validation pipeline as external packs', () => {
    const official = loadOfficialContent();

    expect(official.races.size).toBe(29);
    expect(official.regions.size).toBe(9);
    expect(official.skills.size).toBeGreaterThanOrEqual(16);
    expect(official.races.get('human')?.name).toBe('Humano');
    expect(official.races.get('human')?.racialMechanics?.talentSlots).toEqual([
      { id: 'human:talent:level-1', requiredLevel: 1 },
      { id: 'human:talent:level-200', requiredLevel: 200 },
      { id: 'human:talent:level-500', requiredLevel: 500 },
      { id: 'human:talent:level-700', requiredLevel: 700 },
    ]);
    expect(official.races.get('human')?.racialMechanics?.prodigyTalentSlot).toEqual({
      id: 'human:talent:prodigy',
      requiredLevel: 1,
    });
    expect(official.activities.get('mining')?.rewardId).toBe('mining-iron');
    expect(official.activities.get('foraging')?.rewardId).toBe('foraging-herbs');
    expect(official.rewards.get('mining-iron')?.items[0]?.itemId).toBe('iron-ore');
    expect(official.rewards.get('foraging-herbs')?.items[0]?.itemId).toBe('wild-herb');
    expect(official.items.has('iron-ore')).toBe(true);
    expect(official.items.get('yordle-purple-food')?.consumable).toEqual({
      effect: 'grant-status',
      statusId: 'core:blessing',
      potency: 1,
      duration: 'until-day-end',
    });
    expect(official.activities.get('yordle-bandobosque-forage')?.traversalRequirements).toEqual({
      allOf: ['bandobosque-portal'],
    });
    expect(official.skills.has('mining-skill')).toBe(true);
    expect(official.missions.get('first-steps')?.cadence).toBe('main');
    expect(official.missions.get('daily-routine')?.target).toBe(3);
    expect(official.effects.has('focused-work')).toBe(true);
    expect(official.effects.get('core:vampire-subverted')?.payload.mechanics).toMatchObject({
      operations: [
        { trigger: 'on_apply', operation: 'transform_actor', speciesId: 'vampire', side: 'source' },
      ],
    });
    expect(official.races.get('vampire')?.combatActions?.map(({ id }) => id)).toContain(
      'race:vampire-subversion-bite',
    );
    expect(official.effects.get('core:ghost-possession')?.payload.mechanics).toMatchObject({
      durationUnit: 'turns',
      operations: [
        {
          trigger: 'on_apply',
          operation: 'transform_actor',
          side: 'source',
          restoreOnExpire: true,
        },
        { trigger: 'turn_end', operation: 'decay', counter: { mode: 'subtract', amount: 1 } },
      ],
    });
    expect(official.races.get('ghost')?.combatActions?.map(({ id }) => id)).toContain(
      'race:ghost-possession',
    );
    expect(official.effects.get('race:doll-puppet-strings')?.payload.mechanics).toMatchObject({
      durationUnit: 'turns',
      maxPotency: 10,
      maxDuration: 1,
      modifiers: [{ target: 'attribute', attribute: 'speed', valuePerPotency: -0.1 }],
    });
    expect(official.effects.get('race:doll-toy')?.payload.mechanics).toMatchObject({
      maxDuration: 3,
      operations: expect.arrayContaining([
        {
          trigger: 'on_apply',
          operation: 'transform_actor',
          side: 'source',
          restoreOnExpire: true,
        },
      ]),
    });
    expect(
      official.races.get('doll')?.combatActions?.find(({ id }) => id === 'race:doll-puppeteer-toy'),
    ).toMatchObject({
      requirements: [
        {
          path: 'target.effects.race:doll-puppet-strings.potency',
          operator: 'gte',
          value: 10,
        },
      ],
      effects: [{ id: 'race:doll-toy', counter: 3 }],
    });
    const dollEnchantments = official.races
      .get('doll')
      ?.combatActions?.filter(({ id }) => id.startsWith('race:doll-enchantment-'));
    expect(dollEnchantments).toHaveLength(12);
    expect(dollEnchantments?.map(({ effects }) => effects?.[0]?.id)).toEqual(
      expect.arrayContaining(['core:terror', 'core:taunt', 'core:confusion', 'core:charm']),
    );
    expect(official.effects.get('core:charge')?.payload.mechanics).toMatchObject({
      actionRules: {
        grantsForProperties: expect.arrayContaining(['requires-charge-6', 'requires-charge-12']),
        consumePotencyForProperties: { 'requires-charge-6': 6, 'requires-charge-12': 12 },
      },
    });
    expect(
      official.races
        .get('dragon')
        ?.combatActions?.find(({ id }) => id === 'race:dragon-elemental-breath'),
    ).toMatchObject({
      statusCost: { statusId: 'core:charge', amount: 5 },
      masteryFromElementPath: 'mana',
      damage: {
        amount: 50,
        channel: 'magical',
        energyPathMultipliers: { mana: 2, '*': 1.5 },
      },
    });
    expect(official.races.get('dragon')?.racialMechanics).toMatchObject({
      elementChoiceRequiresEnergyPath: 'mana',
      elementChoiceLocksAfterSet: true,
      elementChoiceInstruction: expect.stringContaining('Sopro Elemental'),
      techniqueLibrary: {
        id: 'race:dragon:draconic-library',
        energyPath: 'mana',
        selectedElementPath: 'racialElement',
        weeklyLimit: 1,
        bypassMasteryRequirements: true,
      },
    });
    expect(official.enemyTags.get('race:dragon-tribute')?.modifiers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'damage.dealt',
          effect: expect.objectContaining({ type: 'status_stack' }),
        }),
      ]),
    );
    expect(official.races.get('doll')?.racialMechanics).toMatchObject({
      blockRegeneration: true,
      forbiddenTrainingAttributes: [
        'physical:vigor',
        'physical:resistance',
        'physical:speed',
        'physical:dexterity',
        'physical:precision',
        'physical:strength',
      ],
    });
    expect(
      official.enemyTags
        .get('race:doll-artificial-body')
        ?.modifiers.find(({ id }) => id === 'artificial-body-external-buff-immunity'),
    ).toMatchObject({
      event: 'status.incoming',
      conditions: [
        { path: 'status.category', op: 'eq', value: 'buff' },
        { path: 'actor.id', op: 'neq_field', value: 'defender.id' },
      ],
      effect: { type: 'status_immunity', value: 'buff' },
    });
    expect(official.races.get('ghost')?.racialMechanics?.forbiddenEquipmentProperties).toEqual([
      'corporeal-weapon',
      'corporeal-armor',
    ]);
    expect(
      [...official.items.values()]
        .filter(({ slot }) => slot === 'primary' || slot === 'secondary')
        .every(
          ({ equipmentProperties }) =>
            equipmentProperties?.includes('corporeal-weapon') ||
            equipmentProperties?.includes('corporeal-shield'),
        ),
    ).toBe(true);
    expect(official.items.get('gear:iron-shield')?.equipmentProperties).toContain(
      'corporeal-shield',
    );
    expect(
      [...official.items.values()]
        .filter(({ slot }) => ['head', 'chest', 'legs', 'hands', 'feet'].includes(slot ?? ''))
        .every(({ equipmentProperties }) => equipmentProperties?.includes('corporeal-armor')),
    ).toBe(true);
    const poltergeist = official.races
      .get('ghost')
      ?.combatActions?.find(({ id }) => id === 'race:ghost-poltergeist');
    expect(poltergeist).toMatchObject({
      requirements: [{ path: 'target.massKg', operator: 'lte_field', value: 'actor.energyPower' }],
      damage: {
        amount: 0,
        channel: 'physical',
        attributeScaling: { attribute: 'energyPower', perPoint: 1, baseValue: 0 },
      },
      movement: { kind: 'push', distance: 1 },
    });
    expect(
      official.enemyTags
        .get('base:ghost')
        ?.modifiers?.some(
          ({ id, event }) => id === 'sacred-symbol-stun' && event === 'environment.tick',
        ),
    ).toBe(true);
    expect(official.enemies.has('core:iron-sentinel')).toBe(true);
    expect(official.expeditions.get('core:lost-foundry')?.encounters.length).toBeGreaterThan(4);
    expect(official.expeditions.get('core:ashen-raid')?.activityKind).toBe('raid');
    expect(official.activities.get('ashen-raid')?.expeditionId).toBe('core:ashen-raid');
    expect(official.lootTables.has('core:construct-drops')).toBe(true);
    expect(official.activities.get('lost-foundry')?.expeditionId).toBe('core:lost-foundry');
    expect(official.shops.get('shop:daily')?.rotation).toEqual({ offersPerPeriod: 4 });
    expect(official.shops.get('shop:daily')?.entries).toHaveLength(12);
    expect(
      official.systems
        .get('system:alchemy')
        ?.entries.filter(
          (entry) => typeof entry.id === 'string' && entry.id.startsWith('implant-'),
        ),
    ).toHaveLength(20);
    expect(official.items.has('alchemical-implant-20')).toBe(true);
    expect(official.enemyTags.size).toBeGreaterThan(52);
    expect(official.nodes.map((node) => node.id)).toContain('core:effect-damage');
    expect(official.glyphs).toHaveLength(4);
    expect(official.sigils).toHaveLength(3);
    expect(official.visuals.size).toBe(30);
    expect(new Set([...official.visuals.values()].map((asset) => asset.family))).toHaveProperty(
      'size',
      10,
    );
    expect(official.visuals.get('visual:frontier-keep')?.motif).toBe('keep');
    expect(official.audioCues.get('audio:frontier-dawn')?.scale).toBe('lydian');
    expect(official.rules.experiencePerLevel).toBe(80);
  });

  it('loads visual assets and audio motifs from mods through the shared content catalog', () => {
    const mod = {
      ...testPack,
      manifest: { id: 'mod:frontier-art', name: 'Frontier Art', version: '1.0.0' },
      visuals: [
        {
          id: 'visual:sword-frontier',
          name: 'Espada das raízes',
          family: 'equipment',
          motif: 'sword',
          paletteRole: 'wildSage',
          seedOffset: 151,
        },
        {
          id: 'visual:mod-sprite',
          name: 'Corvo de âmbar',
          family: 'creatures',
          motif: 'stag',
          paletteRole: 'frontierGold',
          seedOffset: 152,
        },
        {
          id: 'visual:mod-family',
          name: 'Marca da guilda',
          family: 'mod:heraldry',
          motif: 'crest',
          paletteRole: 'frontierGold',
          seedOffset: 153,
        },
      ],
      audioCues: [
        {
          id: 'audio:frontier-dawn',
          name: 'Amanhecer das raízes',
          kind: 'music',
          motif: 'roots-dawn',
          scale: 'dorian',
          tempo: 70,
          instrument: 'flute',
        },
      ],
    };
    const catalog = loadContentPacks([mod]);
    expect(catalog.visuals.get('visual:sword-frontier')?.name).toBe('Espada das raízes');
    expect(catalog.visuals.get('visual:mod-sprite')?.family).toBe('creatures');
    expect(catalog.visuals.get('visual:mod-family')?.family).toBe('mod:heraldry');
    expect(catalog.audioCues.get('audio:frontier-dawn')?.motif).toBe('roots-dawn');
  });

  it('validates consumable status references and requires a status family', () => {
    const createPack = (statusId: string, extraRecords: unknown[] = []) => ({
      manifest: {
        id: `test.consumable-status-${statusId}`,
        name: 'Consumable status',
        version: '1.0.0',
      },
      records: [
        {
          id: 'test:status-food',
          kind: 'item',
          name: 'Status food',
          description: '',
          stackable: true,
          consumable: { effect: 'grant-status', statusId, duration: 'until-day-end' },
        },
        ...extraRecords,
      ],
    });

    expect(() => loadOfficialContent([createPack('test:missing')])).toThrow(
      'Item "test:status-food" consumable references missing status effect "test:missing".',
    );
    expect(() =>
      loadOfficialContent([
        createPack('test:not-status', [
          {
            id: 'test:not-status',
            kind: 'effect',
            name: 'Not a status',
            description: '',
            payload: { system: 'other' },
          },
        ]),
      ]),
    ).toThrow(
      'Item "test:status-food" consumable references missing status effect "test:not-status".',
    );
    expect(() =>
      loadOfficialContent([
        createPack('test:familyless-status', [
          {
            id: 'test:familyless-status',
            kind: 'effect',
            name: 'Familyless status',
            description: '',
            payload: { system: 'status-effect' },
          },
        ]),
      ]),
    ).toThrow(
      'Item "test:status-food" consumable status "test:familyless-status" has no status family.',
    );
  });

  it('registers Fairy elemental branches and a charge-gated once-per-combat Rupture', () => {
    const content = loadOfficialContent();
    const fairy = content.races.get('fairy')!;
    const modifiers = content.enemyTags.get('race:fairy-elemental-typing')!.modifiers;
    const effectiveness = modifiers.filter(
      ({ interactionId }) => interactionId === 'race:fairy:element-effective',
    );
    const chargeBuilders = modifiers.filter(
      ({ interactionId }) => interactionId === 'race:fairy:spell-charge',
    );
    const rupture = fairy.combatActions!.find(({ id }) => id === 'race:fairy-rupture');

    expect(effectiveness).toHaveLength(4);
    expect(chargeBuilders).toHaveLength(4);
    expect(
      effectiveness.map(
        (modifier) =>
          modifier.conditions?.find(({ path }) => path === 'attacker.affinityElement')?.value,
      ),
    ).toEqual(['fire', 'water', 'earth', 'air']);
    expect(effectiveness.every(({ effect }) => effect.type === 'damage_multiplier')).toBe(true);
    expect(chargeBuilders.every(({ effect }) => effect.type === 'on_hit_effect')).toBe(true);
    expect(rupture).toMatchObject({
      maxUsesPerCombat: 1,
      properties: expect.arrayContaining(['requires-charge-8']),
      requirements: expect.arrayContaining([
        {
          path: 'actor.effects.core:charge.potency',
          operator: 'gte',
          value: 8,
        },
      ]),
      effects: [{ id: 'core:rupture', potency: 0, counter: 3 }],
    });
  });

  it('accepts fractional status counters and expirations produced by exact racial multipliers', () => {
    const angel = loadOfficialContent().races.get('angel')!;
    const result = RaceSchema.safeParse({
      ...angel,
      combatStartEffects: [
        {
          id: 'core:painful-wounds',
          category: 'debuff',
          potency: 0.5,
          counter: 0.5,
          expiresAt: 500,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('accepts an optional explicit level on enemy content for relative combat requirements', () => {
    const enemy = loadOfficialContent().enemies.get('core:quarry-stalker')!;
    const result = ContentRecordSchema.safeParse({ ...enemy, level: 50 });
    const invalid = ContentRecordSchema.safeParse({ ...enemy, level: 0 });

    expect(result.success).toBe(true);
    expect(invalid.success).toBe(false);
  });

  it('validates configurable UTC daylight boundaries on expedition content', () => {
    const expedition = [...loadOfficialContent().expeditions.values()][0]!;
    const valid = ContentRecordSchema.safeParse({
      ...expedition,
      environment: { ...expedition.environment, daylightStartHour: 5, nightfallHour: 19 },
    });
    const overnight = ContentRecordSchema.safeParse({
      ...expedition,
      environment: { ...expedition.environment, daylightStartHour: 18, nightfallHour: 6 },
    });
    const invalidRange = ContentRecordSchema.safeParse({
      ...expedition,
      environment: { ...expedition.environment, daylightStartHour: 24 },
    });
    const invalidEqual = ContentRecordSchema.safeParse({
      ...expedition,
      environment: { ...expedition.environment, daylightStartHour: 8, nightfallHour: 8 },
    });

    expect(valid.success).toBe(true);
    expect(overnight.success).toBe(true);
    expect(invalidRange.success).toBe(false);
    expect(invalidEqual.success).toBe(false);
  });

  it('validates level-gated racial caps for status Potency', () => {
    const kitsune = loadOfficialContent().races.get('kitsune')!;
    const milestone = {
      id: 'kitsune:kurama-eighth-tail-charge-cap',
      requiredLevel: 700,
      statusId: 'core:charge',
      maxPotency: 20,
      maxDuration: 10,
    };

    expect(kitsune.racialMechanics?.statusCapMilestones).toContainEqual(milestone);
    const durationOnly = RaceSchema.safeParse({
      ...kitsune,
      racialMechanics: {
        ...kitsune.racialMechanics,
        statusCapMilestones: [
          {
            id: 'mod:charge-decay-cap',
            requiredLevel: 10,
            statusId: 'core:charge',
            maxDuration: 5,
          },
        ],
      },
    });
    expect(durationOnly.success).toBe(true);
    for (const invalidMilestone of [
      { ...milestone, requiredLevel: 0 },
      { ...milestone, maxPotency: 1.5 },
      { ...milestone, maxDuration: 1.5 },
      { ...milestone, maxPotency: undefined, maxDuration: undefined },
      { ...milestone, statusId: '' },
    ]) {
      const result = RaceSchema.safeParse({
        ...kitsune,
        racialMechanics: {
          ...kitsune.racialMechanics,
          statusCapMilestones: [invalidMilestone],
        },
      });
      expect(result.success).toBe(false);
    }
  });

  it('validates level-gated racial combat tag milestones', () => {
    const kitsune = loadOfficialContent().races.get('kitsune')!;
    const milestone = {
      id: 'kitsune:kurama-second-tail-flight',
      requiredLevel: 100,
      tags: ['base:flying'],
    };
    expect(kitsune.racialMechanics?.combatTagMilestones).toContainEqual(milestone);
    for (const invalidMilestone of [
      { ...milestone, requiredLevel: 0 },
      { ...milestone, tags: [] },
      { ...milestone, tags: [''] },
    ]) {
      const result = RaceSchema.safeParse({
        ...kitsune,
        racialMechanics: {
          ...kitsune.racialMechanics,
          combatTagMilestones: [invalidMilestone],
        },
      });
      expect(result.success).toBe(false);
    }
  });

  it('loads regions, shops, and energy systems from mod packs and validates their references', () => {
    const region = {
      id: 'mod:tidal-coast',
      kind: 'region',
      name: 'Costa das Marés',
      description: 'Uma costa de teste.',
      terrain: ['coast'],
      climate: ['temperate'],
      localities: ['Porto de Teste'],
      materials: ['iron-ore'],
      enemies: [],
      expeditionIds: [],
      activityIds: ['mining'],
      unlockRequirements: { level: 1 },
    };
    const shop = {
      id: 'mod:tidal-market',
      kind: 'shop',
      name: 'Mercado da Costa',
      description: 'Loja de teste.',
      cadence: 'permanent',
      entries: [{ itemId: 'iron-ore', currency: 'fragments', price: 2, stock: -1 }],
    };
    const energy = {
      id: 'mod:condensed-aura',
      kind: 'energy',
      name: 'Aura Condensada',
      description: 'Energia de teste.',
      origin: 'Kho',
      resources: ['chi', 'aura'],
      progression: [],
    };
    const loaded = loadContentPacks([
      {
        ...testPack,
        manifest: { id: 'test.phase-four', name: 'Phase Four Test', version: '1.0.0' },
        records: [...testPack.records, region, shop, energy],
      },
    ]);

    expect(loaded.regions.get('mod:tidal-coast')?.localities).toContain('Porto de Teste');
    expect(loaded.shops.get('mod:tidal-market')?.entries[0]?.itemId).toBe('iron-ore');
    expect(loaded.energies.get('mod:condensed-aura')?.origin).toBe('Kho');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          manifest: { id: 'test.bad-region', name: 'Bad Region', version: '1.0.0' },
          records: [...testPack.records, { ...region, activityIds: ['missing-activity'] }],
        },
      ]),
    ).toThrow('Region "mod:tidal-coast" references missing activity "missing-activity".');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          manifest: { id: 'test.bad-shop', name: 'Bad Shop', version: '1.0.0' },
          records: [
            ...testPack.records,
            { ...shop, entries: [{ ...shop.entries[0], itemId: 'missing-item' }] },
          ],
        },
      ]),
    ).toThrow('Shop "mod:tidal-market" references missing item "missing-item".');
  });

  it('rejects daily shop rotations that cannot be presented deterministically', () => {
    const permanentShop = loadOfficialContent().shops.get('shop:fragments')!;
    const dailyShop = loadOfficialContent().shops.get('shop:daily')!;

    expect(
      ShopSchema.safeParse({ ...permanentShop, rotation: { offersPerPeriod: 1 } }).success,
    ).toBe(false);
    expect(
      ShopSchema.safeParse({
        ...dailyShop,
        rotation: { offersPerPeriod: dailyShop.entries.length + 1 },
      }).success,
    ).toBe(false);
    expect(ShopSchema.safeParse({ ...dailyShop, rotation: { offersPerPeriod: 0 } }).success).toBe(
      false,
    );
    expect(
      ShopSchema.safeParse({
        ...dailyShop,
        entries: [...dailyShop.entries, dailyShop.entries[0]!],
      }).success,
    ).toBe(false);
  });

  it('validates alchemical implant device references and surgery costs', () => {
    const system = {
      id: 'mod:alchemy',
      kind: 'system',
      name: 'Alchemy',
      description: 'System test.',
      systemType: 'alchemy',
      entries: [
        {
          id: 'implant-test',
          name: 'Implant test',
          charge: 1,
          deviceItemId: 'missing-device',
          installationCostFragments: 10_000,
        },
      ],
    };
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          manifest: { id: 'test.bad-implant', name: 'Bad Implant', version: '1.0.0' },
          records: [...testPack.records, system],
        },
      ]),
    ).toThrow('Alchemical implant "implant-test" references missing device "missing-device".');
  });

  it('loads combat content from mods and validates encounter, loot, activity, and tag references', () => {
    const modPack = {
      ...testPack,
      manifest: { id: 'test.combat', name: 'Combat Test', version: '1.0.0' },
      records: [
        ...testPack.records,
        {
          id: 'mod:charged',
          kind: 'enemy_tag',
          category: 'affinity',
          name: 'Charged',
          description: '',
          origin: 'test',
          activationConditions: [],
          eventsObserved: ['action.select'],
          modifiers: [
            {
              id: 'charge',
              event: 'action.select',
              conditions: [],
              interactionId: 'test:charge',
              potency: 1,
              priority: 1,
              effect: { type: 'policy_bias', value: { actionKinds: ['magic'], bonus: 1 } },
            },
          ],
          interactions: [],
          requirements: [],
          properties: [],
        },
        {
          id: 'mod:loot',
          kind: 'loot_table',
          name: 'Mod Loot',
          description: '',
          guaranteed: [{ itemId: 'iron-ore', quantity: 1 }],
        },
        {
          id: 'mod:enemy',
          kind: 'enemy',
          name: 'Mod Enemy',
          description: '',
          tags: ['mod:charged'],
          lootTableId: 'mod:loot',
          experience: 2,
          attributes: {
            vigor: 1,
            resistance: 1,
            speed: 10,
            dexterity: 1,
            precision: 1,
            strength: 1,
          },
          hp: { current: 5, maximum: 5 },
          tenacity: { current: 0, maximum: 0 },
          energy: {},
          equipment: [],
          actions: [],
          effects: [],
          policy: { id: 'mod:idle', rules: [] },
          actionPriority: [],
          mitigation: { physical: 0, magical: 0 },
          position: { x: 1, y: 0 },
        },
        {
          id: 'mod:expedition',
          kind: 'expedition',
          name: 'Mod Dungeon',
          description: '',
          activityKind: 'dungeon',
          spawnIntervalMs: 1000,
          deathRewardRetention: 0.25,
          environment: { hazards: ['garlic'] },
          encounters: [{ id: 'entry', enemyId: 'mod:enemy', weight: 1 }],
        },
      ],
    };
    const loaded = loadContentPacks([modPack]);
    expect(loaded.enemyTags.has('mod:charged')).toBe(true);
    expect(loaded.enemies.get('mod:enemy')?.tags).toEqual(['mod:charged']);
    expect(loaded.expeditions.get('mod:expedition')?.encounters[0]?.enemyId).toBe('mod:enemy');
    expect(loaded.expeditions.get('mod:expedition')?.environment.hazards).toEqual(['garlic']);
    expect(loaded.lootTables.has('mod:loot')).toBe(true);

    expect(() =>
      loadContentPacks([
        {
          ...modPack,
          records: modPack.records.map((record) =>
            record.id === 'mod:expedition'
              ? { ...record, encounters: [{ id: 'entry', enemyId: 'missing', weight: 1 }] }
              : record,
          ),
        },
      ]),
    ).toThrow('Expedition "mod:expedition" references missing enemy "missing".');
    expect(() =>
      loadContentPacks([
        {
          ...modPack,
          records: modPack.records.map((record) =>
            record.id === 'mod:expedition'
              ? { ...record, environment: { hazards: ['garlic', 1] } }
              : record,
          ),
        },
      ]),
    ).toThrow();
    expect(() =>
      loadContentPacks([
        {
          ...modPack,
          records: modPack.records.map((record) =>
            record.id === 'mod:expedition'
              ? { ...record, environment: { regionId: 'missing-region' } }
              : record,
          ),
        },
      ]),
    ).toThrow('Expedition "mod:expedition" references missing region "missing-region".');
    expect(() =>
      loadContentPacks([
        {
          ...modPack,
          records: modPack.records.map((record) =>
            record.id === 'mod:enemy' ? { ...record, lootTableId: 'missing' } : record,
          ),
        },
      ]),
    ).toThrow('Enemy "mod:enemy" references missing loot table "missing".');
    expect(() =>
      loadContentPacks([
        {
          ...modPack,
          records: modPack.records.map((record) =>
            record.id === 'mod:enemy' ? { ...record, tags: ['mod:missing'] } : record,
          ),
        },
      ]),
    ).toThrow('Enemy "mod:enemy" references missing tag "mod:missing".');
    expect(() =>
      loadContentPacks([
        {
          ...modPack,
          records: modPack.records.map((record) =>
            record.id === 'mining' ? { ...record, expeditionId: 'missing' } : record,
          ),
        },
      ]),
    ).toThrow('Activity "mining" references missing expedition "missing".');
  });

  it('loads mod nodes, Glyphs, and Sigils through the same declarative registry', () => {
    const loaded = loadContentPacks([
      {
        ...testPack,
        manifest: { id: 'mod.nodes', name: 'Mod Nodes', version: '1.0.0' },
        nodes: [{ id: 'mod:source', name: 'Mod Source', category: 'source' }],
        glyphs: [
          { id: 'mod:glyph', name: 'Mod Glyph', operation: { kind: 'property', value: 'modded' } },
        ],
        sigils: [
          {
            id: 'mod:sigil',
            name: 'Mod Sigil',
            operation: { kind: 'property', value: 'modded-sigil' },
          },
        ],
      },
    ]);
    expect(loaded.nodes.find((node) => node.id === 'mod:source')?.category).toBe('source');
    expect(loaded.glyphs.some((glyph) => glyph.id === 'mod:glyph')).toBe(true);
    expect(loaded.sigils.some((sigil) => sigil.id === 'mod:sigil')).toBe(true);
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          manifest: { id: 'mod.invalid-node', name: 'Invalid Node', version: '1.0.0' },
          nodes: [{}],
        },
      ]),
    ).toThrow('Node id must include a namespace: <unknown>.');
  });

  it('allows a later content pack to override an id deliberately', () => {
    const override = {
      ...testPack,
      manifest: { id: 'test.override', name: 'Override', version: '1.0.0' },
      records: [
        {
          id: 'iron-ore',
          kind: 'item',
          name: 'Rich Iron Ore',
          description: 'Modded.',
          stackable: true,
        },
      ],
    };

    expect(loadContentPacks([testPack, override]).items.get('iron-ore')?.name).toBe(
      'Rich Iron Ore',
    );
  });

  it('rejects malformed packs, duplicate ids inside one pack, and unresolved references', () => {
    expect(() => loadContentPacks([{}])).toThrow();
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: [...testPack.records, testPack.records[0]],
        },
      ]),
    ).toThrow('Duplicate content id in pack: human');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: testPack.records.filter((record) => record.id !== 'mining-reward'),
        },
      ]),
    ).toThrow('Activity "mining" references missing reward "mining-reward".');
    expect(() => loadContentPacks([testPack, testPack])).toThrow(
      'Duplicate content pack id: test.core',
    );
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: [
            ...testPack.records,
            {
              id: 'missing-result-recipe',
              kind: 'recipe',
              name: 'Bad recipe',
              description: '',
              inputs: {},
              resultItemId: 'missing-result',
            },
          ],
        },
      ]),
    ).toThrow('Recipe "missing-result-recipe" references missing result item "missing-result".');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: [
            ...testPack.records,
            {
              id: 'missing-input-recipe',
              kind: 'recipe',
              name: 'Bad recipe',
              description: '',
              inputs: { 'missing-input': 1 },
              resultItemId: 'iron-ore',
            },
          ],
        },
      ]),
    ).toThrow('Recipe "missing-input-recipe" references missing input item "missing-input".');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: testPack.records.map((record) =>
            record.id === 'mining-reward' && record.kind === 'reward'
              ? { ...record, items: [{ itemId: 'missing-item', quantity: 1 }] }
              : record,
          ),
        },
      ]),
    ).toThrow('Reward "mining-reward" references missing item "missing-item".');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: testPack.records.map((record) =>
            record.id === 'mining-skill' && record.kind === 'skill'
              ? { ...record, activityIds: ['missing-activity'] }
              : record,
          ),
        },
      ]),
    ).toThrow('Skill "mining-skill" references missing activity "missing-activity".');
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: [
            ...testPack.records,
            {
              id: 'bad-mission',
              kind: 'mission',
              name: 'Bad mission',
              description: '',
              cadence: 'daily',
              eventType: 'session.completed',
              target: 1,
              reward: { experience: 5, items: { missing: 1 } },
            },
          ],
        },
      ]),
    ).toThrow('Mission "bad-mission" references missing reward item "missing".');
  });

  it('validates racial rest activity and status references', () => {
    const restNeed = {
      id: 'human-rest',
      activityId: 'rest',
      graceDurationMs: 0,
      recoveryDurationMs: 1,
      penaltyEffects: [{ id: 'focused', category: 'debuff' }],
    };
    const packWithRest = (options: {
      activity?: boolean;
      activityRace?: string;
      effectId?: string;
    }) => ({
      manifest: { id: 'test.rest-registry', name: 'Rest registry', version: '1.0.0' },
      records: [
        ...testPack.records.map((record) =>
          record.id === 'human'
            ? {
                ...record,
                racialMechanics: {
                  restNeed: {
                    ...restNeed,
                    penaltyEffects: [
                      { ...restNeed.penaltyEffects[0], id: options.effectId ?? 'focused' },
                    ],
                  },
                },
              }
            : record,
        ),
        ...(options.activity
          ? [
              {
                id: 'rest',
                kind: 'activity',
                name: 'Rest',
                description: '',
                rewardId: 'mining-reward',
                category: 'rest',
                requiredRaceId: options.activityRace ?? 'human',
              },
            ]
          : []),
      ],
    });

    expect(() => loadContentPacks([packWithRest({})])).toThrow(
      'Race "human" rest need references missing activity "rest".',
    );
    expect(() =>
      loadContentPacks([packWithRest({ activity: true, activityRace: 'other' })]),
    ).toThrow('Race "human" rest activity "rest" must require that race.');
    expect(() =>
      loadContentPacks([packWithRest({ activity: true, effectId: 'missing:status' })]),
    ).toThrow('Race "human" rest need references missing status effect "missing:status".');
    expect(() => loadContentPacks([packWithRest({ activity: true })])).toThrow(
      'Race "human" rest need references missing status effect "focused".',
    );
    expect(() =>
      loadContentPacks([
        {
          ...testPack,
          records: testPack.records.map((record) =>
            record.id === 'mining' ? { ...record, requiredRaceId: 'missing-race' } : record,
          ),
        },
      ]),
    ).toThrow('Activity "mining" references missing race "missing-race".');

    const doll = loadOfficialContent().races.get('doll')!;
    const declaredRest = doll.racialMechanics!.restNeed!;
    const duplicateEffects = RaceSchema.safeParse({
      ...doll,
      racialMechanics: {
        ...doll.racialMechanics,
        restNeed: {
          ...declaredRest,
          penaltyEffects: [declaredRest.penaltyEffects[0], declaredRest.penaltyEffects[0]],
        },
      },
    });
    expect(duplicateEffects.success).toBe(false);
  });

  it('validates racial consciousness recovery references and duration', () => {
    const configuration = {
      extensionKey: 'testConsciousnessShutdown',
      recoveryActivityId: 'rest',
      recoveryDurationMs: 5_000,
    };
    const recoveryActivity = {
      id: 'rest',
      kind: 'activity',
      name: 'Restoration',
      description: '',
      rewardId: 'mining-reward',
      category: 'rest',
      requiredRaceId: 'human',
      cycleDurationMs: 5_000,
    };
    const packWithRecovery = (activity?: Record<string, unknown>) => ({
      manifest: {
        id: 'test.consciousness-registry',
        name: 'Consciousness registry',
        version: '1.0.0',
      },
      records: [
        ...testPack.records.map((record) =>
          record.id === 'human'
            ? {
                ...record,
                racialMechanics: {
                  ...((record as unknown as { racialMechanics?: Record<string, unknown> })
                    .racialMechanics ?? {}),
                  consciousnessShutdown: configuration,
                },
              }
            : record,
        ),
        ...(activity ? [activity] : []),
      ],
    });

    expect(() => loadContentPacks([packWithRecovery()])).toThrow(
      'Race "human" consciousness shutdown references missing recovery activity "rest".',
    );
    expect(() =>
      loadContentPacks([packWithRecovery({ ...recoveryActivity, requiredRaceId: 'other' })]),
    ).toThrow('Race "human" recovery activity "rest" must require that race.');
    expect(() =>
      loadContentPacks([packWithRecovery({ ...recoveryActivity, cycleDurationMs: 1_000 })]),
    ).toThrow('shorter than the required shutdown recovery duration');
    expect(() => loadContentPacks([packWithRecovery(recoveryActivity)])).not.toThrow();
  });

  it('rejects every unresolved region, activity, race, shop and implant reference', () => {
    const manifest = (id: string) => ({ id, name: 'Reference check', version: '1.0.0' });
    const baseActivity = testPack.records.find((record) => record.id === 'mining')!;
    const withMining = (replacement: Record<string, unknown>) =>
      testPack.records.map((record) =>
        record.id === 'mining' ? { ...baseActivity, ...replacement } : record,
      );
    const baseRegion = {
      id: 'mod:check-region',
      kind: 'region',
      name: 'Reference region',
      description: '',
      terrain: [],
      climate: [],
      localities: [],
      materials: [],
      enemies: [],
      expeditionIds: [],
      activityIds: [],
    };
    const baseShop = {
      id: 'mod:check-shop',
      kind: 'shop',
      name: 'Reference shop',
      description: '',
      cadence: 'permanent',
      entries: [{ itemId: 'iron-ore', currency: 'fragments', price: 1 }],
    };
    const baseRace = testPack.records.find((record) => record.id === 'human')!;
    const invalidPacks = [
      {
        id: 'bad-race-teleport-mask',
        records: testPack.records.map((record) =>
          record.id === 'human'
            ? {
                ...baseRace,
                racialMechanics: {
                  ...(baseRace as RaceDefinition).racialMechanics,
                  globalTeleport: {
                    requiredLevel: 20,
                    maskItemId: 'missing-mask',
                    cooldownMs: 1,
                  },
                },
              }
            : record,
        ),
        message: 'Race "human" global teleport references missing mask item "missing-mask".',
      },
      {
        id: 'bad-race-tag',
        records: testPack.records.map((record) =>
          record.id === 'human' ? { ...baseRace, combatTags: ['base:missing-race-tag'] } : record,
        ),
        message: 'Race "human" references missing combat tag "base:missing-race-tag".',
      },
      {
        id: 'bad-race-milestone-tag',
        records: testPack.records.map((record) =>
          record.id === 'human'
            ? {
                ...baseRace,
                racialMechanics: {
                  ...(baseRace as RaceDefinition).racialMechanics,
                  combatTagMilestones: [
                    {
                      id: 'test:bad-flight',
                      requiredLevel: 2,
                      tags: ['base:missing-race-tag'],
                    },
                  ],
                },
              }
            : record,
        ),
        message:
          'Race "human" combat tag milestone "test:bad-flight" references missing combat tag "base:missing-race-tag".',
      },
      {
        id: 'bad-race-harvest-need',
        records: testPack.records.map((record) =>
          record.id === 'human'
            ? {
                ...baseRace,
                combatTag: {
                  id: 'mod:human-harvest',
                  category: 'behavior',
                  name: 'Harvest',
                  description: 'Harvest a victim attribute.',
                  origin: 'test',
                  activationConditions: [],
                  eventsObserved: ['entity.devoured'],
                  modifiers: [
                    {
                      id: 'harvest',
                      event: 'entity.devoured',
                      conditions: [],
                      interactionId: 'mod:human-harvest',
                      potency: 1,
                      priority: 1,
                      effect: {
                        type: 'attribute_harvest',
                        value: {
                          attributes: ['strength'],
                          selection: 'highest',
                          group: 'physical',
                          percentage: 5,
                          satisfyNeedId: 'missing-need',
                        },
                      },
                    },
                  ],
                  interactions: [],
                  requirements: [],
                  properties: ['racial'],
                },
              }
            : record,
        ),
        message:
          'Race "human" combat tag "mod:human-harvest" harvest references missing racial need "missing-need".',
      },
      {
        id: 'bad-race-skill',
        records: testPack.records.map((record) =>
          record.id === 'human'
            ? { ...baseRace, activityBonuses: [{ skillId: 'missing-skill', yieldMultiplier: 2 }] }
            : record,
        ),
        message: 'Race "human" references missing skill "missing-skill".',
      },
      {
        id: 'bad-activity-skill',
        records: withMining({ skillId: 'missing-skill' }),
        message: 'Activity "mining" references missing skill "missing-skill".',
      },
      {
        id: 'bad-activity-region',
        records: withMining({ regionId: 'missing-region' }),
        message: 'Activity "mining" references missing region "missing-region".',
      },
      {
        id: 'bad-activity-output',
        records: withMining({ outputItemId: 'missing-item' }),
        message: 'Activity "mining" references missing output item "missing-item".',
      },
      {
        id: 'bad-region-material',
        records: [...testPack.records, { ...baseRegion, materials: ['missing-material'] }],
        message: 'Region "mod:check-region" references missing material "missing-material".',
      },
      {
        id: 'bad-region-enemy',
        records: [...testPack.records, { ...baseRegion, enemies: ['missing-enemy'] }],
        message: 'Region "mod:check-region" references missing enemy "missing-enemy".',
      },
      {
        id: 'bad-region-expedition',
        records: [...testPack.records, { ...baseRegion, expeditionIds: ['missing-expedition'] }],
        message: 'Region "mod:check-region" references missing expedition "missing-expedition".',
      },
      {
        id: 'bad-region-activity',
        records: [...testPack.records, { ...baseRegion, activityIds: ['missing-activity'] }],
        message: 'Region "mod:check-region" references missing activity "missing-activity".',
      },
      {
        id: 'bad-region-unlock',
        records: [
          ...testPack.records,
          { ...baseRegion, unlockRequirements: { regionIds: ['missing-region'] } },
        ],
        message: 'Region "mod:check-region" requires missing region "missing-region".',
      },
      {
        id: 'bad-shop-skill',
        records: [
          ...testPack.records,
          { ...baseShop, entries: [{ ...baseShop.entries[0], requiredSkill: 'missing-skill' }] },
        ],
        message: 'Shop "mod:check-shop" references missing skill "missing-skill".',
      },
      {
        id: 'bad-shop-region',
        records: [...testPack.records, { ...baseShop, regionId: 'missing-region' }],
        message: 'Shop "mod:check-shop" references missing region "missing-region".',
      },
      {
        id: 'bad-implant-cost',
        records: [
          ...testPack.records,
          {
            id: 'mod:bad-alchemy',
            kind: 'system',
            name: 'Alchemy',
            description: '',
            systemType: 'alchemy',
            entries: [
              {
                id: 'implant-test',
                name: 'Implant',
                charge: 1,
                deviceItemId: 'iron-ore',
                installationCostFragments: -1,
              },
            ],
          },
        ],
        message: 'Alchemical implant "implant-test" has an invalid surgery cost.',
      },
    ];
    for (const invalid of invalidPacks) {
      expect(() =>
        loadContentPacks([{ manifest: manifest(invalid.id), records: invalid.records }]),
      ).toThrow(invalid.message);
    }
  });

  it('allows a data-driven attribute harvest that does not satisfy a racial need', () => {
    const baseRace = testPack.records.find((record) => record.id === 'human')!;
    const humanWithHarvest = {
      ...baseRace,
      combatTag: {
        id: 'mod:harvest-without-need',
        category: 'behavior',
        name: 'Harvest',
        description: 'Harvest one victim attribute.',
        origin: 'test',
        activationConditions: [],
        eventsObserved: ['entity.devoured'],
        modifiers: [
          {
            id: 'harvest',
            event: 'entity.devoured',
            conditions: [],
            interactionId: 'mod:harvest-without-need',
            potency: 1,
            priority: 1,
            effect: {
              type: 'attribute_harvest',
              value: {
                attributes: ['strength'],
                selection: 'highest',
                group: 'physical',
                percentage: 5,
              },
            },
          },
        ],
        interactions: [],
        requirements: [],
        properties: ['racial'],
      },
    };
    const catalog = loadContentPacks([
      {
        manifest: { id: 'test.harvest-without-need', name: 'Harvest', version: '1.0.0' },
        records: testPack.records.map((record) =>
          record.id === 'human' ? humanWithHarvest : record,
        ),
      },
    ]);

    expect(catalog.races.get('human')?.combatTag?.id).toBe('mod:harvest-without-need');
  });
});
