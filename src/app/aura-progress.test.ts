import { describe, expect, it } from 'vitest';
import { describeNextAuraRealmBenefits, type AuraRealmProgress } from './aura-progress';

describe('Aura realm benefit descriptions', () => {
  it('describes every documented future benefit that differs from the current realm', () => {
    const nextRealm: AuraRealmProgress = {
      minimumChi: 100_000,
      benefits: {
        physicalBonusPer1000: 1,
        physicalDamageReduction: 0.2,
        auraCollectionMultiplier: 2,
        auraDensityMultiplier: 100,
        controlledStrengtheningMultiplier: 2,
        externalChiStoragePerMinute: 10,
        auraSense: true,
        sixthSense: true,
        materialization: true,
        superegoEligible: true,
      },
    };

    expect(describeNextAuraRealmBenefits(nextRealm, { minimumChi: 50_000, benefits: {} })).toEqual([
      'Atributos físicos +1% por 1.000 Chi',
      'Redução de dano físico 20%',
      'Coleta de Aura ×2',
      'Densidade de Aura ×100',
      'Fortalecimento controlado ×2',
      'Reserva externa +10 Aura/min',
      'Sentido de Aura',
      'Sexto sentido',
      'Materialização de Aura',
      'Elegibilidade ao Superego após três feitos',
    ]);
    expect(describeNextAuraRealmBenefits(undefined, undefined)).toEqual([]);
  });

  it('hides benefits already acquired and values that have no visible positive effect', () => {
    const benefits = {
      physicalBonusPer1000: 0,
      physicalDamageReduction: 0,
      auraCollectionMultiplier: 1,
      auraDensityMultiplier: 1,
      controlledStrengtheningMultiplier: 1,
      externalChiStoragePerMinute: 0,
      auraSense: false,
      sixthSense: false,
      materialization: false,
      superegoEligible: false,
      unknownBenefit: true,
    };
    expect(
      describeNextAuraRealmBenefits(
        { minimumChi: 150_000, benefits },
        { minimumChi: 100_000, benefits },
      ),
    ).toEqual([]);
    expect(describeNextAuraRealmBenefits({ minimumChi: 150_000, benefits }, undefined)).toEqual([]);
    expect(
      describeNextAuraRealmBenefits(
        { minimumChi: 150_000, benefits: { ...benefits, auraSense: true } },
        undefined,
      ),
    ).toEqual(['Sentido de Aura']);
    expect(
      describeNextAuraRealmBenefits(
        {
          minimumChi: 150_000,
          benefits: {
            physicalBonusPer1000: '1',
            physicalDamageReduction: '0.2',
            auraCollectionMultiplier: 2,
            auraDensityMultiplier: 10,
            controlledStrengtheningMultiplier: 2,
            externalChiStoragePerMinute: 10,
          },
        },
        undefined,
      ),
    ).toEqual([
      'Coleta de Aura ×2',
      'Densidade de Aura ×10',
      'Fortalecimento controlado ×2',
      'Reserva externa +10 Aura/min',
    ]);
  });
});
