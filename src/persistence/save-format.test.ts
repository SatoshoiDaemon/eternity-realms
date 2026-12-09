import { describe, expect, it } from 'vitest';
import { createTestState } from '../test/fixtures';
import { loadOfficialContent } from '../content/registry';
import { grantSacrificialWish } from '../domain/sacrificial-wishes';
import { createRacialTalent } from '../domain/racial-talents';
import { createSaveFile, parseSaveFile, SAVE_FORMAT_VERSION } from './save-format';
import type { GameState } from '../domain/types';

const metadata = {
  applicationVersion: '0.2.0',
  databaseVersion: 2,
  exportedAt: 1_700_000_000_000,
  modDependencies: ['core', 'test.mod', 'test.mod'],
};

describe('versioned save files', () => {
  it('exports an integrity-checked envelope with independent app, database, and save versions', () => {
    const source = createSaveFile(createTestState(), metadata);
    const parsed = parseSaveFile(source);

    expect(JSON.parse(source)).toMatchObject({
      formatVersion: SAVE_FORMAT_VERSION,
      applicationVersion: '0.2.0',
      databaseVersion: 2,
      modDependencies: ['core', 'test.mod'],
    });
    expect(parsed.gameState.character?.name).toBe('Test Hero');
    expect(parsed.metadata).toEqual({ ...metadata, modDependencies: ['core', 'test.mod'] });
    expect(parsed.migratedFrom).toBe(SAVE_FORMAT_VERSION);
  });

  it('preserves the additional language learned by a Triton', () => {
    const state = createTestState();
    state.character!.raceId = 'triton';
    state.character!.level = 100;
    state.character!.extensions.tritonAdditionalLanguage = 'language:draconian';

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.extensions.tritonAdditionalLanguage).toBe(
      'language:draconian',
    );
  });

  it('round-trips gender identity and keeps earlier saves compatible', () => {
    const state = createTestState();
    state.character!.genderIdentity = 'woman';
    const legacy = createTestState();
    delete legacy.character!.genderIdentity;

    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const parsedLegacy = parseSaveFile(createSaveFile(legacy, metadata));

    expect(parsed.gameState.character?.genderIdentity).toBe('woman');
    expect(parsedLegacy.gameState.character?.genderIdentity).toBeUndefined();
  });

  it('preserves the selected Sem Afinidade stage in the save payload', () => {
    const state = createTestState();
    state.character!.energy = {
      affinity: 'unaffiliated',
      unaffiliatedStage: 'incomplete',
      reserves: {},
    };
    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.energy).toEqual({
      affinity: 'unaffiliated',
      unaffiliatedStage: 'incomplete',
      reserves: {},
    });
  });

  it('persists declarative racial combat preferences through save import and export', () => {
    const state = createTestState();
    state.character!.raceId = 'demon';
    state.character!.racialPreferences = {
      favoriteEmotionStatusId: 'core:terror',
      demonObedience: 'defy',
      angelObedience: 'defy',
    };

    expect(
      parseSaveFile(createSaveFile(state, metadata)).gameState.character?.racialPreferences,
    ).toEqual({
      favoriteEmotionStatusId: 'core:terror',
      demonObedience: 'defy',
      angelObedience: 'defy',
    });
  });

  it('round-trips the optional Warforged shutdown deadline without changing old saves', () => {
    const state = createTestState();
    state.character!.raceId = 'warforged';
    state.character!.extensions.warforgedShutdownUntilMs = 1_900_000_000_000;
    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const legacy = createTestState();
    legacy.character!.raceId = 'warforged';
    const parsedLegacy = parseSaveFile(createSaveFile(legacy, metadata));

    expect(parsed.gameState.character?.extensions.warforgedShutdownUntilMs).toBe(1_900_000_000_000);
    expect(parsedLegacy.gameState.character?.extensions.warforgedShutdownUntilMs).toBeUndefined();
  });

  it('round-trips the player-authored unique Gene X through existing saves', () => {
    const state = createTestState();
    state.character!.raceId = 'mutant';
    state.character!.extensions.mutantGeneX = {
      name: 'Lança Vulcânica',
      description: 'Projeta uma lança de fogo.',
      'damage.amount': 730,
      'damage.channel': 'magical',
      'damage.element': 'fire',
    };

    const parsed = parseSaveFile(createSaveFile(state, metadata));
    expect(parsed.gameState.character?.extensions.mutantGeneX).toEqual(
      state.character!.extensions.mutantGeneX,
    );
  });

  it('round-trips queued racial consequences for the next combat', () => {
    const state = createTestState();
    state.character!.raceId = 'angel';
    state.character!.extensions.pendingCombatStartEffects = [
      {
        id: 'core:confusion',
        category: 'control',
        potency: 15,
        counter: 4,
        source: { kind: 'race', id: 'angel' },
      },
      {
        id: 'core:terror',
        category: 'control',
        potency: 15,
        counter: 1,
        source: { kind: 'race', id: 'angel' },
      },
    ];

    expect(
      parseSaveFile(createSaveFile(state, metadata)).gameState.character?.extensions
        .pendingCombatStartEffects,
    ).toEqual(state.character!.extensions.pendingCombatStartEffects);
  });

  it('persists the Equal to Heavens Aura concealment choice', () => {
    const state = createTestState();
    state.character!.energy = {
      affinity: 'aura',
      reserves: {},
      auraDensityConcealed: true,
    };

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.energy.auraDensityConcealed).toBe(true);
  });

  it('round-trips a player-authored Aura Ego and its configured status effects', () => {
    const state = createTestState();
    state.character!.energy = {
      affinity: 'aura',
      auraEgoStyle: 'controller',
      auraEgo: {
        name: 'Laço da Aurora',
        description: 'Fios prendem a intenção hostil.',
        effects: [{ id: 'core:poison', category: 'dot', potency: 4, counter: 6 }],
      },
      reserves: { aura: 1_000 },
    };

    const parsed = parseSaveFile(createSaveFile(state, metadata));
    expect(parsed.gameState.character?.energy).toEqual(state.character!.energy);
  });

  it('persists a Prodigy training session duration adjustment without changing its requested time', () => {
    const state = createTestState();
    state.character!.prodigy = { archetype: 'physical', unlockedAtLevel: 20 };
    state.sessions = [
      {
        id: 'prodigy-training-save',
        activityId: 'train-physical',
        requestedDurationMs: 60_000,
        durationMs: 30_000,
        status: 'active',
        createdAt: 1,
        startedAt: 1,
      },
    ];
    state.queue = ['prodigy-training-save'];

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.prodigy).toEqual({
      archetype: 'physical',
      unlockedAtLevel: 20,
    });
    expect(parsed.gameState.sessions[0]).toMatchObject({
      requestedDurationMs: 60_000,
      durationMs: 30_000,
    });
  });

  it('persists authored racial talents and still accepts saves without the optional field', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.racialTalents = createRacialTalent(
      state.character!,
      content.races.get('human')!,
      content,
      {
        slotId: 'human:talent:level-1',
        name: 'Hiperforça',
        description: 'Concentra força nos ataques.',
        effect: { type: 'attribute_bonus', attributeId: 'physical:strength', amount: 20 },
      },
    ).racialTalents;

    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const legacy = { ...createTestState() } as Record<string, unknown>;
    delete (legacy.character as Record<string, unknown>).racialTalents;
    const migrated = parseSaveFile(JSON.stringify(legacy));

    expect(parsed.gameState.character?.racialTalents).toEqual(state.character!.racialTalents);
    expect(migrated.gameState.character?.racialTalents).toBeUndefined();
  });

  it('round-trips a Human talent action and its status payload', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.racialTalents = createRacialTalent(
      state.character!,
      content.races.get('human')!,
      content,
      {
        slotId: 'human:talent:level-1',
        name: 'Golpe de Impacto',
        description: 'Um ataque automático que pode atordoar.',
        effect: {
          type: 'combat_action',
          action: {
            kind: 'attack',
            target: 'lowest_enemy_hp',
            amount: 45,
            status: { id: 'core:stun', category: 'control', potency: 1, counter: 2 },
          },
        },
      },
    ).racialTalents;

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.racialTalents).toEqual(state.character!.racialTalents);
  });

  it('persists a configured Feral Animal Side and accepts legacy saves without it', () => {
    const state = createTestState();
    state.character!.raceId = 'feral';
    state.character!.feralProfile = {
      animal: 'Gray Wolf',
      bodyDescription: 'Keen hearing and a powerful jaw.',
      bodyAttribute: 'strength',
      bodyBonus: 4,
      abilityName: 'Rending bite',
      abilityDescription: 'A focused natural attack.',
      attackAttribute: 'strength',
      socialMode: 'pack_need',
      intimateCompanionIds: ['player:friend'],
    };
    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const legacy = createTestState() as unknown as Record<string, unknown>;
    delete (legacy.character as Record<string, unknown>).feralProfile;
    const migrated = parseSaveFile(JSON.stringify(legacy));

    expect(parsed.gameState.character?.feralProfile).toEqual(state.character!.feralProfile);
    expect(migrated.gameState.character?.feralProfile).toBeUndefined();
  });

  it('preserves Giant height and keeps the canonical default for saves without it', () => {
    const state = createTestState();
    state.character!.raceId = 'giant';
    state.character!.extensions.giantHeightMeters = 8.5;
    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const legacy = createTestState() as unknown as Record<string, unknown>;
    (legacy.character as Record<string, unknown>).raceId = 'giant';
    const migrated = parseSaveFile(JSON.stringify(legacy));

    expect(parsed.gameState.character?.extensions.giantHeightMeters).toBe(8.5);
    expect(migrated.gameState.character?.extensions.giantHeightMeters).toBeUndefined();
  });

  it('preserves selected racial attribute milestones through save export and import', () => {
    const state = createTestState();
    state.character!.raceId = 'warforged';
    state.character!.racialAttributeChoices = {
      'warforged:physical-evolution': ['vigor', 'strength'],
    };

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.racialAttributeChoices).toEqual({
      'warforged:physical-evolution': ['vigor', 'strength'],
    });
  });

  it('persists a selected racial anchor region and accepts legacy saves without it', () => {
    const state = createTestState();
    state.character!.raceId = 'ghost';
    state.character!.racialAnchorRegionId = 'vaeloria';
    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const legacy = createTestState() as unknown as Record<string, unknown>;
    (legacy.character as Record<string, unknown>).raceId = 'ghost';
    const migrated = parseSaveFile(JSON.stringify(legacy));

    expect(parsed.gameState.character?.racialAnchorRegionId).toBe('vaeloria');
    expect(migrated.gameState.character?.racialAnchorRegionId).toBeUndefined();
  });

  it('preserves offline racial need clocks and suppression state in saves', () => {
    const state = createTestState();
    state.character!.raceId = 'vampire';
    state.character!.extensions.racialNeeds = {
      blood: {
        fedAt: 1_700_000_000_000,
        observedAt: 1_700_345_600_000,
        missedIntervals: 4,
      },
    };

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.extensions.racialNeeds).toEqual(
      state.character!.extensions.racialNeeds,
    );
  });

  it('preserves Nephalem wish costs, permanent effects, and offline decay clocks', () => {
    const content = loadOfficialContent();
    const state = createTestState();
    state.character!.raceId = 'nephalem';
    state.character!.inventory['alchemical-implant-01'] = 1;
    state.character = grantSacrificialWish(
      state.character!,
      content.races.get('nephalem')!,
      content,
      {
        effectId: 'core:attack-increase',
        sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
      },
      1_700_000_000_000,
    );
    state.character = {
      ...state.character,
      extensions: {
        ...state.character.extensions,
        sacrificialWishes: {
          wingsUsed: 4,
          wishes: [
            {
              effectId: 'core:attack-increase',
              sacrificedAt: 1_700_000_000_000,
              sacrifice: { type: 'item', itemId: 'alchemical-implant-01' },
            },
          ],
          nextAttributeDecayAt: 1_700_086_400_000,
          decayCount: 0,
        },
        progressionLocked: true,
      },
    };

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.extensions.sacrificialWishes).toEqual(
      state.character.extensions.sacrificialWishes,
    );
    expect(parsed.gameState.character?.extensions.persistentCombatEffects).toEqual(
      state.character.extensions.persistentCombatEffects,
    );
    expect(parsed.gameState.character?.extensions.progressionLocked).toBe(true);
  });

  it('preserves persistent transformed allies in save exports without a schema-version bump', () => {
    const state = createTestState();
    state.character!.extensions.controlledEntities = [
      {
        id: 'vampire-thrall-1',
        name: 'Subvertido',
        speciesId: 'vampire',
        side: 'party',
        state: 'alive',
        effects: [{ id: 'core:vampire-subverted', persistent: true }],
      },
    ];

    const parsed = parseSaveFile(createSaveFile(state, metadata));

    expect(parsed.gameState.character?.extensions.controlledEntities).toEqual(
      state.character!.extensions.controlledEntities,
    );
    expect(parsed.gameState.schemaVersion).toBe(state.schemaVersion);
  });

  it('preserves timed enemy banishments across save export and legacy migration', () => {
    const state = createTestState();
    state.enemyBanishments = { 'core:echo-wraith': 1_700_086_400_000 };

    const parsed = parseSaveFile(createSaveFile(state, metadata));
    const legacy = { ...createTestState() } as Record<string, unknown>;
    delete legacy.enemyBanishments;
    const migrated = parseSaveFile(JSON.stringify(legacy));

    expect(parsed.gameState.enemyBanishments).toEqual(state.enemyBanishments);
    expect(migrated.gameState.enemyBanishments).toEqual({});
    expect(migrated.gameState.schemaVersion).toBe(1);
  });

  it('migrates legacy raw saves and fills new optional fields without changing the game state version', () => {
    const legacy = { ...createTestState() } as Record<string, unknown>;
    delete legacy.combatRecords;
    delete legacy.missionClaims;
    const parsed = parseSaveFile(JSON.stringify(legacy));

    expect(parsed.gameState.schemaVersion).toBe(1);
    expect(parsed.gameState.missionClaims).toEqual([]);
    expect(parsed.gameState.combatRecords).toEqual([]);
    expect(parsed.metadata.databaseVersion).toBe(0);
    expect(parsed.migratedFrom).toBe(0);
  });

  it('rejects malformed JSON, unexpected roots, invalid metadata, and future save formats', () => {
    expect(() => parseSaveFile('{')).toThrow('O arquivo de save não contém JSON válido.');
    expect(() => parseSaveFile('null')).toThrow(
      'O arquivo de save não corresponde ao formato esperado.',
    );
    expect(() => parseSaveFile('[]')).toThrow(
      'O arquivo de save não corresponde ao formato esperado.',
    );
    expect(() => parseSaveFile(JSON.stringify({ formatVersion: 1 }))).toThrow(
      'Os metadados do save estão inválidos.',
    );
    const future = JSON.parse(createSaveFile(createTestState(), metadata)) as Record<
      string,
      unknown
    >;
    future.formatVersion = 99;
    expect(() => parseSaveFile(JSON.stringify(future))).toThrow(
      'Formato de save incompatível: 99.',
    );
    future.formatVersion = SAVE_FORMAT_VERSION;
    future.databaseVersion = 99;
    expect(() => parseSaveFile(JSON.stringify(future))).toThrow('versão de banco mais recente: 99');
  });

  it('rejects corrupted current and legacy state payloads', () => {
    const source = createSaveFile(createTestState(), metadata);
    const envelope = JSON.parse(source) as { gameState: GameState };
    envelope.gameState.revision = -1;
    expect(() => parseSaveFile(JSON.stringify(envelope))).toThrow(
      'A integridade dos dados do save não pôde ser validada.',
    );
    expect(() => createSaveFile(envelope.gameState, metadata)).toThrow();
    expect(() => parseSaveFile(JSON.stringify({ schemaVersion: 2 }))).toThrow(
      'A integridade dos dados do save não pôde ser validada.',
    );
  });
});
