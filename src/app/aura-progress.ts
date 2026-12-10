export interface AuraRealmProgress {
  benefits: Record<string, unknown>;
  minimumChi: number;
}

const auraRealmBenefitLabels: Record<string, (value: unknown) => string | undefined> = {
  physicalBonusPer1000: (value) =>
    typeof value === 'number' && value > 0
      ? `Atributos físicos +${value}% por 1.000 Chi`
      : undefined,
  physicalDamageReduction: (value) =>
    typeof value === 'number' && value > 0
      ? `Redução de dano físico ${Math.round(value * 100)}%`
      : undefined,
  auraCollectionMultiplier: (value) =>
    typeof value === 'number' && value > 1 ? `Coleta de Aura ×${value}` : undefined,
  auraDensityMultiplier: (value) =>
    typeof value === 'number' && value > 1 ? `Densidade de Aura ×${value}` : undefined,
  controlledStrengtheningMultiplier: (value) =>
    typeof value === 'number' && value > 1 ? `Fortalecimento controlado ×${value}` : undefined,
  externalChiStoragePerMinute: (value) =>
    typeof value === 'number' && value > 0 ? `Reserva externa +${value} Aura/min` : undefined,
  auraSense: (value) => (value === true ? 'Sentido de Aura' : undefined),
  sixthSense: (value) => (value === true ? 'Sexto sentido' : undefined),
  materialization: (value) => (value === true ? 'Materialização de Aura' : undefined),
  superegoEligible: (value) =>
    value === true ? 'Elegibilidade ao Superego após três feitos' : undefined,
};

export function describeNextAuraRealmBenefits(
  nextRealm: AuraRealmProgress | undefined,
  currentRealm: AuraRealmProgress | undefined,
): string[] {
  if (!nextRealm) return [];
  return Object.entries(nextRealm.benefits)
    .filter(([key, value]) => !currentRealm || !Object.is(currentRealm.benefits[key], value))
    .map(([key, value]) => auraRealmBenefitLabels[key]?.(value))
    .filter((label): label is string => Boolean(label));
}
