import type { CombatAction } from '../combat/types';
import type { Character } from './types';

export type CombatActionAuthoringDrafts = Record<string, Record<string, string>>;
type AuthoredValues = Record<string, unknown>;

function isRecord(value: unknown): value is AuthoredValues {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getCombatActionAuthoringDraftValue(
  action: CombatAction,
  property: string,
  drafts: CombatActionAuthoringDrafts,
): string {
  const field = action.authoring?.fields.find((candidate) => candidate.property === property);
  if (!field) return '';
  return drafts[action.id]?.[property] ?? String(field.defaultValue ?? '');
}

export function areCombatActionAuthoringDraftsValid(
  actions: CombatAction[],
  drafts: CombatActionAuthoringDrafts,
): boolean {
  return actions.every((action) =>
    (action.authoring?.fields ?? []).every((field) => {
      const value = getCombatActionAuthoringDraftValue(action, field.property, drafts);
      if (field.input === 'number') {
        const amount = Number(value);
        return Number.isSafeInteger(amount) && amount >= 0;
      }
      if (field.input === 'select') {
        return field.options?.some((option) => option.value === value) ?? false;
      }
      return !field.required || value.trim().length > 0;
    }),
  );
}

export function createCombatActionAuthoringExtensions(
  actions: CombatAction[],
  drafts: CombatActionAuthoringDrafts,
): Record<string, unknown> {
  const extensions: Record<string, unknown> = {};
  for (const action of actions) {
    const authoring = action.authoring;
    if (!authoring) continue;
    const existing = extensions[authoring.extensionKey];
    const values: AuthoredValues = isRecord(existing) ? { ...existing } : {};
    for (const field of authoring.fields) {
      const rawValue = getCombatActionAuthoringDraftValue(action, field.property, drafts);
      values[field.property] = field.input === 'number' ? Number(rawValue) : rawValue;
    }
    extensions[authoring.extensionKey] = values;
  }
  return extensions;
}

export function getAuthoredCombatActionFieldValue(
  character: Character,
  action: CombatAction,
  property: string,
): unknown {
  const authoring = action.authoring;
  const field = authoring?.fields.find((candidate) => candidate.property === property);
  if (!authoring || !field) return undefined;
  const values = character.extensions[authoring.extensionKey];
  const configuredValue = isRecord(values) ? values[property] : undefined;
  return configuredValue ?? field.defaultValue;
}

export function resolveAuthoredCombatAction(
  character: Character,
  action: CombatAction,
): CombatAction {
  const authoring = action.authoring;
  if (!authoring) return action;
  let resolved = action;
  const configuredValues = character.extensions[authoring.extensionKey];
  for (const field of authoring.fields) {
    const configuredValue = isRecord(configuredValues)
      ? configuredValues[field.property]
      : undefined;
    const value = configuredValue ?? field.defaultValue;
    if (field.property === 'name' && typeof value === 'string' && value.trim()) {
      resolved = { ...resolved, name: value.trim() };
    } else if (field.property === 'description' && typeof value === 'string') {
      resolved = { ...resolved, description: value.trim() };
    } else if (field.property === 'damage.amount' && resolved.damage) {
      const amount = typeof value === 'number' ? value : Number(value);
      if (Number.isSafeInteger(amount) && amount >= 0) {
        resolved = { ...resolved, damage: { ...resolved.damage, amount } };
      }
    } else if (
      field.property === 'damage.channel' &&
      resolved.damage &&
      typeof value === 'string' &&
      field.options?.some((option) => option.value === value)
    ) {
      resolved = {
        ...resolved,
        damage: {
          ...resolved.damage,
          channel: value as NonNullable<CombatAction['damage']>['channel'],
        },
      };
    } else if (field.property === 'damage.element' && resolved.damage) {
      if (value === 'none') {
        const damage = { ...resolved.damage };
        delete damage.element;
        resolved = { ...resolved, damage };
      } else if (
        typeof value === 'string' &&
        field.options?.some((option) => option.value === value)
      ) {
        resolved = { ...resolved, damage: { ...resolved.damage, element: value } };
      }
    }
  }
  if (authoring.uniquePerCharacter) {
    const id = `${action.id}:${character.id}`;
    resolved = {
      ...resolved,
      id,
      ...(resolved.origin ? { origin: { ...resolved.origin, id } } : {}),
      properties: [...new Set([...(resolved.properties ?? []), 'non-copyable'])],
    };
  }
  return resolved;
}
