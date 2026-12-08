import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CombatActor, CombatState } from '../combat/types';
import type { EffectDefinition } from '../content/schema';
import { loadOfficialContent } from '../content/registry';
import { CombatStatusPanel } from './CombatStatusPanel';

const content = loadOfficialContent();

function actor(overrides: Partial<CombatActor> = {}): CombatActor {
  return {
    id: 'party:hero',
    name: 'Herói',
    side: 'party',
    speciesId: 'human',
    tags: [],
    state: 'alive',
    effects: [],
    racialForm: undefined,
    ...overrides,
  } as CombatActor;
}

function combat(actors: CombatActor[]): CombatState {
  return { actors } as CombatState;
}

describe('CombatStatusPanel', () => {
  it('shows a summoned entity whose configurable size is its only active property', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            id: 'party:hero:summon:sphere:1',
            name: 'Esfera Elemental da Nona Cauda',
            speciesId: 'kitsune:kurama-sphere',
            side: 'party',
            summonedBy: 'party:hero',
            heightMeters: 4.5,
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'Esfera Elemental da Nona Cauda' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Altura: 4,5 m')).toBeInTheDocument();
  });

  it('shows a mounted summon and the rider speed multiplier', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            mount: {
              id: 'race:kong-nimbus',
              name: 'Nimbus',
              speciesId: 'nimbus',
              tags: ['base:flying'],
              riderTags: ['base:flying'],
              speedMultiplier: 4,
              speed: 40,
            },
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText('Montaria: Nimbus · velocidade 40 (×4)')).toBeInTheDocument();
    expect(screen.getByText('Sem status ativos.')).toBeInTheDocument();
  });

  it('shows normalized potency, remaining duration, source, and active racial form', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            racialForm: 'complete',
            effects: [
              {
                id: 'core:fragile',
                category: 'debuff',
                potency: 0,
                counter: 0,
                sourceActorId: 'enemy:orc',
              },
            ],
          }),
          actor({
            id: 'enemy:orc',
            name: 'Orc',
            side: 'enemy',
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Estados no fim do combate' })).toBeInTheDocument();
    expect(screen.getByText('Forma ativa: complete')).toBeInTheDocument();
    expect(screen.getByText(/Frágil · debuff/)).toBeInTheDocument();
    expect(screen.getByText(/Potência 1 · Duração 1 turno · Origem: Orc/)).toBeInTheDocument();
  });

  it('explains active Mix Elemental and its current potency in the combat status panel', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            name: 'Elemental',
            effects: [
              {
                id: 'race:elemental-mix',
                category: 'buff',
                potency: 3,
                counter: 0,
                persistent: true,
                combatOnly: true,
              },
            ],
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText('Mix Elemental · buff')).toBeInTheDocument();
    expect(screen.getByText(/Potência 3 · Duração 1 turno/)).toBeInTheDocument();
    expect(screen.getByText('Até o fim deste combate')).toBeInTheDocument();
    expect(screen.getByText(/aumenta Força, Velocidade e dano mágico em 10%/)).toBeInTheDocument();
  });

  it('explains the Triton land-sense penalty as an active combat status', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            name: 'Nereu',
            speciesId: 'triton',
            effects: [
              {
                id: 'race:triton-imprecise-senses',
                category: 'debuff',
                potency: 20,
                counter: 1,
                persistent: true,
                combatOnly: true,
              },
            ],
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText('Sentidos imprecisos · debuff')).toBeInTheDocument();
    expect(
      screen.getByText(/reduzem a precisão dos ataques do Tritão em 20 pontos percentuais/),
    ).toBeInTheDocument();
    expect(screen.getByText('Até o fim deste combate')).toBeInTheDocument();
  });

  it('keeps unknown mod statuses visible and labels persistence without a duration counter', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            effects: [
              {
                id: 'mod:astral-binding',
                category: 'control',
                persistent: true,
                sourceActorId: 'mod:unknown-source',
              },
            ],
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText(/mod:astral-binding · control/)).toBeInTheDocument();
    expect(
      screen.getByText(/Potência 1 · sem expiração declarada · Origem: mod:unknown-source/),
    ).toBeInTheDocument();
    expect(screen.getByText('Persiste entre combates')).toBeInTheDocument();
  });

  it('shows combat-only status duration and handles actors without effects or forms', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            effects: [
              {
                id: 'core:stun',
                category: 'control',
                potency: 2,
                counter: 2,
                combatOnly: true,
              },
            ],
          }),
          actor({ id: 'enemy:plain', name: 'Inimigo sem status', side: 'enemy' }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText(/Potência 2 · Duração 2 turnos/)).toBeInTheDocument();
    expect(screen.getByText('Até o fim deste combate')).toBeInTheDocument();
    expect(screen.queryByText('Inimigo sem status')).not.toBeInTheDocument();
  });

  it('uses seconds when declared and falls back to turns for incomplete mod definitions', () => {
    const secondsDefinition = {
      id: 'mod:seconds',
      kind: 'effect',
      name: 'Efeito temporal',
      description: '',
      payload: { mechanics: { durationUnit: 'seconds' } },
    } as EffectDefinition;
    const defaultDefinition = {
      ...secondsDefinition,
      id: 'mod:default-duration',
      payload: { mechanics: {} },
    } as EffectDefinition;
    const effectDefinitions = new Map(content.effects);
    effectDefinitions.set(secondsDefinition.id, secondsDefinition);
    effectDefinitions.set(defaultDefinition.id, defaultDefinition);

    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            effects: [
              { id: secondsDefinition.id, category: 'buff', counter: 3 },
              { id: secondsDefinition.id, category: 'buff', counter: 1 },
              { id: defaultDefinition.id, category: 'buff', counter: 2 },
            ],
          }),
        ])}
        effectDefinitions={effectDefinitions}
      />,
    );

    expect(screen.getByText(/Potência 1 · Duração 3 segundos/)).toBeInTheDocument();
    expect(screen.getByText(/Potência 1 · Duração 1 segundo/)).toBeInTheDocument();
    expect(screen.getByText(/Potência 1 · Duração 2 turnos/)).toBeInTheDocument();
  });

  it('shows a selected form even when a legacy actor has no saved effects array', () => {
    render(
      <CombatStatusPanel
        combat={combat([
          actor({
            racialForm: 'small',
            effects: undefined as unknown as CombatActor['effects'],
          }),
        ])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText('Forma ativa: small')).toBeInTheDocument();
    expect(screen.getByText('Sem status ativos.')).toBeInTheDocument();
  });

  it('shows an empty state if no actor has a status or a selected form', () => {
    render(
      <CombatStatusPanel
        combat={combat([actor(), actor({ id: 'enemy:plain', side: 'enemy', name: 'Inimigo' })])}
        effectDefinitions={content.effects}
      />,
    );

    expect(screen.getByText('Nenhum efeito de status ativo no encerramento.')).toBeInTheDocument();
  });
});
