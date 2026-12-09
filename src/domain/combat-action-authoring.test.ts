import { describe, expect, it } from 'vitest';
import type { CombatAction } from '../combat/types';
import { createCharacter } from './model';
import {
  areCombatActionAuthoringDraftsValid,
  createCombatActionAuthoringExtensions,
  getAuthoredCombatActionFieldValue,
  getCombatActionAuthoringDraftValue,
  resolveAuthoredCombatAction,
} from './combat-action-authoring';
import type { Character } from './types';

const authoredAction: CombatAction = {
  id: 'race:test-authored',
  name: 'Gene X',
  description: 'A unique authorable action.',
  origin: { kind: 'race', id: 'test-race' },
  kind: 'attack',
  target: 'enemy',
  intervalMs: 1_000,
  accuracy: 1,
  damage: {
    amount: 55,
    channel: 'physical',
    properties: [],
    origin: { kind: 'race', id: 'test-authored' },
  },
  properties: ['racial', 'gene-x'],
  authoring: {
    extensionKey: 'mutantGeneX',
    uniquePerCharacter: true,
    fields: [
      {
        property: 'name',
        input: 'text',
        label: 'Name',
        defaultValue: 'Gene X',
        required: true,
      },
      {
        property: 'description',
        input: 'textarea',
        label: 'Description',
        defaultValue: 'A unique authorable action.',
      },
      {
        property: 'damage.amount',
        input: 'number',
        label: 'Damage',
        defaultValue: 55,
        required: true,
      },
      {
        property: 'damage.channel',
        input: 'select',
        label: 'Channel',
        defaultValue: 'physical',
        required: true,
        options: [
          { value: 'physical', label: 'Physical' },
          { value: 'magical', label: 'Magical' },
        ],
      },
      {
        property: 'damage.element',
        input: 'select',
        label: 'Element',
        defaultValue: 'none',
        required: true,
        options: [
          { value: 'none', label: 'None' },
          { value: 'fire', label: 'Fire' },
        ],
      },
    ],
  },
};

function character(extensions: Record<string, unknown> = {}): Character {
  return createCharacter({
    id: 'author-one',
    name: 'Author',
    raceId: 'mutant',
    classId: 'wanderer',
    extensions,
  });
}

describe('declarative combat action authoring', () => {
  it('uses declared defaults, reports absent fields, and validates draft values', () => {
    expect(getCombatActionAuthoringDraftValue(authoredAction, 'name', {})).toBe('Gene X');
    expect(
      getCombatActionAuthoringDraftValue(authoredAction, 'name', {
        [authoredAction.id]: { name: 'Custom Gene' },
      }),
    ).toBe('Custom Gene');
    const fieldWithoutDefault = {
      ...authoredAction,
      authoring: {
        ...authoredAction.authoring!,
        fields: authoredAction.authoring!.fields.map((field) =>
          field.property === 'name' ? { ...field, defaultValue: undefined } : field,
        ),
      },
    };
    expect(getCombatActionAuthoringDraftValue(fieldWithoutDefault, 'name', {})).toBe('');
    expect(getCombatActionAuthoringDraftValue(authoredAction, 'missing', {})).toBe('');
    expect(areCombatActionAuthoringDraftsValid([authoredAction], {})).toBe(true);
    expect(
      areCombatActionAuthoringDraftsValid([authoredAction], {
        [authoredAction.id]: { name: '', 'damage.amount': '55' },
      }),
    ).toBe(false);
    expect(
      areCombatActionAuthoringDraftsValid([authoredAction], {
        [authoredAction.id]: { name: 'Test', 'damage.amount': 'not-a-number' },
      }),
    ).toBe(false);
    expect(
      areCombatActionAuthoringDraftsValid([authoredAction], {
        [authoredAction.id]: { 'damage.amount': '1.5' },
      }),
    ).toBe(false);
    expect(
      areCombatActionAuthoringDraftsValid([authoredAction], {
        [authoredAction.id]: { 'damage.channel': 'true' },
      }),
    ).toBe(false);
    const selectWithoutOptions = {
      ...authoredAction,
      authoring: {
        ...authoredAction.authoring!,
        fields: authoredAction.authoring!.fields.map((field) =>
          field.property === 'damage.channel' ? { ...field, options: undefined } : field,
        ),
      },
    };
    expect(areCombatActionAuthoringDraftsValid([selectWithoutOptions], {})).toBe(false);
    const ordinary = { ...authoredAction, authoring: undefined };
    expect(areCombatActionAuthoringDraftsValid([ordinary], {})).toBe(true);
  });

  it('stores numeric and text drafts under the declared extension key and merges actions', () => {
    const secondAction: CombatAction = {
      ...authoredAction,
      id: 'race:test-second-authored',
      authoring: {
        ...authoredAction.authoring!,
        fields: [
          {
            property: 'name',
            input: 'text',
            label: 'Name',
            defaultValue: 'Second action',
            required: true,
          },
        ],
      },
    };
    expect(
      createCombatActionAuthoringExtensions([authoredAction, secondAction], {
        [authoredAction.id]: {
          name: 'Star Spear',
          description: 'A focused beam.',
          'damage.amount': '900',
          'damage.channel': 'magical',
          'damage.element': 'fire',
        },
      }),
    ).toEqual({
      mutantGeneX: {
        name: 'Second action',
        description: 'A focused beam.',
        'damage.amount': 900,
        'damage.channel': 'magical',
        'damage.element': 'fire',
      },
    });
    expect(createCombatActionAuthoringExtensions([], {})).toEqual({});
    expect(createCombatActionAuthoringExtensions([secondAction], {})).toHaveProperty(
      'mutantGeneX.name',
      'Second action',
    );
    const ordinary = { ...authoredAction, authoring: undefined };
    expect(createCombatActionAuthoringExtensions([ordinary], {})).toEqual({});
  });

  it('resolves saved fields, scopes unique actions to their owner, and removes the no-element choice', () => {
    const saved = character({
      mutantGeneX: {
        name: 'Star Spear',
        description: 'A focused beam.',
        'damage.amount': '900',
        'damage.channel': 'magical',
        'damage.element': 'fire',
      },
    });
    expect(getAuthoredCombatActionFieldValue(saved, authoredAction, 'name')).toBe('Star Spear');
    expect(getAuthoredCombatActionFieldValue(saved, authoredAction, 'missing')).toBeUndefined();
    const resolved = resolveAuthoredCombatAction(saved, authoredAction);
    expect(resolved).toMatchObject({
      id: 'race:test-authored:author-one',
      name: 'Star Spear',
      description: 'A focused beam.',
      damage: { amount: 900, channel: 'magical', element: 'fire' },
      origin: { id: 'race:test-authored:author-one' },
      properties: ['racial', 'gene-x', 'non-copyable'],
    });

    const noElement = resolveAuthoredCombatAction(
      character({ mutantGeneX: { 'damage.element': 'none' } }),
      authoredAction,
    );
    expect(noElement.damage).not.toHaveProperty('element');

    const actionWithoutOriginOrProperties = {
      ...authoredAction,
      origin: undefined,
      properties: undefined,
    };
    expect(resolveAuthoredCombatAction(character(), actionWithoutOriginOrProperties)).toMatchObject(
      {
        id: 'race:test-authored:author-one',
        properties: ['non-copyable'],
      },
    );
  });

  it('falls back safely for legacy or malformed extensions and leaves non-authored actions alone', () => {
    const legacy = resolveAuthoredCombatAction(
      character({ mutantGeneX: ['invalid'] }),
      authoredAction,
    );
    expect(legacy).toMatchObject({
      id: 'race:test-authored:author-one',
      name: 'Gene X',
      damage: { amount: 55, channel: 'physical' },
      properties: ['racial', 'gene-x', 'non-copyable'],
    });
    expect(getAuthoredCombatActionFieldValue(character(), authoredAction, 'name')).toBe('Gene X');

    const ordinary = { ...authoredAction, id: 'race:ordinary', authoring: undefined };
    expect(resolveAuthoredCombatAction(character(), ordinary)).toBe(ordinary);
  });

  it('ignores invalid field values and does not mark non-unique actions as non-copyable', () => {
    const nonUnique = {
      ...authoredAction,
      authoring: { ...authoredAction.authoring!, uniquePerCharacter: false },
    };
    const resolved = resolveAuthoredCombatAction(
      character({
        mutantGeneX: {
          name: '   ',
          description: '',
          'damage.amount': 'bad',
          'damage.channel': 'true',
          'damage.element': 'magma',
        },
      }),
      nonUnique,
    );
    expect(resolved).toMatchObject({
      id: 'race:test-authored',
      name: 'Gene X',
      description: '',
      damage: { amount: 55, channel: 'physical' },
      origin: { id: 'test-race' },
      properties: ['racial', 'gene-x'],
    });
    expect(resolved.damage).not.toHaveProperty('element');
  });
});
