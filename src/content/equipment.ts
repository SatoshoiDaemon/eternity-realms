import type { ItemDefinition, RaceDefinition } from './schema';

export function isEquipmentCompatibleWithRace(
  item: ItemDefinition,
  race: RaceDefinition | undefined,
): boolean {
  const forbidden = new Set(race?.racialMechanics?.forbiddenEquipmentProperties ?? []);
  const properties = [
    ...(item.properties ?? []),
    ...(item.equipmentProperties ?? []),
    ...(item.materialProfile?.weaponProperties ?? []),
    ...(item.materialProfile?.armorProperties ?? []),
  ];
  return !properties.some((property) => forbidden.has(property));
}
