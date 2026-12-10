import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import type { ContentCatalog } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import { createCharacter } from '../domain/model';
import type { Character } from '../domain/types';
import { getSacrificialWishEffects, type WishSacrifice } from '../domain/sacrificial-wishes';
import { SacrificialWishPanel } from './SacrificialWishPanel';

const official = loadOfficialContent();
const officialRace = official.races.get('nephalem')!;

function character(): Character {
  return createCharacter({
    id: 'wish-panel-hero',
    name: 'Wishbound',
    raceId: officialRace.id,
    classId: 'wanderer',
  });
}

function wish(
  effectId: string,
  sacrifice: WishSacrifice = { type: 'memory', memory: `Memory ${effectId}` },
  sacrificedAt = 1_800_000_000_000,
) {
  return { effectId, sacrifice, sacrificedAt };
}

function renderPanel(
  hero: Character,
  content: ContentCatalog = official,
  race: RaceDefinition = officialRace,
  onGrant = vi.fn(),
) {
  const view = render(
    <SacrificialWishPanel character={hero} content={content} race={race} onGrant={onGrant} />,
  );
  return { ...view, onGrant };
}

describe('Nephalem wish panel', () => {
  it('selects an ability, confirms its sacrifice, and lists its readable or stable ID label', () => {
    const hero = character();
    hero.abilities = ['spell:starfall', 'spell:unmapped'];
    hero.nodeLibrary!.constructions = [
      {
        id: 'spell:starfall',
        equipped: true,
        updatedAt: 1,
        graph: {
          schemaVersion: 1,
          id: 'spell:starfall',
          name: 'Starfall',
          kind: 'ability',
          rootId: 'source',
          nodes: [{ instanceId: 'source', definitionId: 'core:source', children: [] }],
          glyphIds: [],
        },
      },
    ];
    const { onGrant } = renderPanel(hero);

    fireEvent.click(screen.getByRole('button', { name: 'Habilidade' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sacrificar habilidade: spell:unmapped' }));
    fireEvent.click(screen.getByRole('button', { name: 'Desejo: Aumento de Ataque' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preparar desejo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preparar desejo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar desejo' }));

    expect(onGrant).toHaveBeenCalledWith({
      effectId: 'core:attack-increase',
      sacrifice: { type: 'ability', abilityId: 'spell:unmapped' },
    });
    cleanup();
    const saved = {
      ...hero,
      extensions: {
        ...hero.extensions,
        sacrificialWishes: {
          wingsUsed: 1,
          wishes: [wish('core:attack-increase', { type: 'ability', abilityId: 'spell:starfall' })],
          decayCount: 0,
        },
      },
    };
    renderPanel(saved);
    const panel = screen.getByRole('heading', { name: 'Anjo Caído — desejos' }).closest('section')!;
    expect(panel).toHaveTextContent('Aumento de Ataque · custo: Starfall');
  });

  it('records a named memory and warns when the fourth wing will lock progression', () => {
    const hero = character();
    const effects = getSacrificialWishEffects(officialRace, official);
    const selectedEffect = effects.find(
      ({ id }) => !effects.slice(0, 3).some((used) => used.id === id),
    )!;
    hero.extensions.sacrificialWishes = {
      wingsUsed: 3,
      wishes: effects.slice(0, 3).map((effect, index) =>
        wish(effect.id, {
          type: 'memory',
          memory: `Memory ${index}`,
        }),
      ),
      decayCount: 0,
    };
    const { onGrant } = renderPanel(hero);

    fireEvent.click(screen.getByRole('button', { name: 'Memória' }));
    fireEvent.change(screen.getByLabelText('Memória sacrificada'), {
      target: { value: 'A promessa feita na costa de Nacre' },
    });
    fireEvent.click(screen.getByRole('button', { name: `Desejo: ${selectedEffect.name}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Preparar desejo' }));
    const confirmation = screen.getByRole('group', { name: 'Confirmar desejo' });
    expect(confirmation).toHaveTextContent(/Esta é a quarta asa/);
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Confirmar desejo' }));

    expect(onGrant).toHaveBeenCalledWith({
      effectId: selectedEffect.id,
      sacrifice: { type: 'memory', memory: 'A promessa feita na costa de Nacre' },
    });
    cleanup();
    const memoryRecord = {
      ...hero,
      extensions: {
        ...hero.extensions,
        sacrificialWishes: {
          wingsUsed: 1,
          wishes: [wish('core:removed-effect', { type: 'memory', memory: 'Uma memória antiga' })],
          decayCount: 0,
        },
      },
    };
    renderPanel(memoryRecord);
    const panel = screen.getByRole('heading', { name: 'Anjo Caído — desejos' }).closest('section')!;
    expect(panel).toHaveTextContent('core:removed-effect · custo: memória “Uma memória antiga”');
  });

  it('shows the configured offline decay schedule and death state', () => {
    const hero = character();
    const race: RaceDefinition = {
      ...officialRace,
      racialMechanics: {
        ...officialRace.racialMechanics!,
        sacrificialWishes: {
          ...officialRace.racialMechanics!.sacrificialWishes!,
          attributeDecayIntervalMs: 2 * 86_400_000,
        },
      },
    };
    const effects = getSacrificialWishEffects(race, official);
    const nextDecayAt = 1_800_086_400_000;
    hero.extensions.progressionLocked = true;
    hero.extensions.sacrificialWishes = {
      wingsUsed: 4,
      wishes: effects.slice(0, 4).map((effect, index) => wish(effect.id, undefined, index)),
      nextAttributeDecayAt: nextDecayAt,
      decayCount: 2,
    };
    renderPanel(hero, official, race);

    const panel = screen.getByRole('heading', { name: 'Anjo Caído — desejos' }).closest('section')!;
    expect(panel).toHaveTextContent('a cada 2 dias');
    expect(panel).toHaveTextContent(new Date(nextDecayAt).toLocaleString());
    expect(panel).toHaveTextContent('Perdas registradas: 2');

    cleanup();
    const dead = { ...hero, extensions: { ...hero.extensions, characterDead: true } };
    renderPanel(dead, official, race);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Este personagem morreu após a perda total de um atributo físico.',
    );
  });

  it('reports when a mod supplies no executable buffs', () => {
    const emptyContent = { ...official, effects: new Map() } as ContentCatalog;
    renderPanel(character(), emptyContent);
    expect(
      screen.getByText(/Nenhum status de buff executável está disponível/),
    ).toBeInTheDocument();
  });

  it('shows fallback configuration, absent dates, empty abilities, and unresolved saved costs', () => {
    const hero = character();
    hero.extensions.progressionLocked = true;
    hero.extensions.sacrificialWishes = {
      wingsUsed: 4,
      wishes: [wish('removed:effect', { type: 'item', itemId: 'removed:item' })],
      decayCount: 0,
    };
    const noMechanics: RaceDefinition = {
      ...officialRace,
      racialMechanics: undefined,
    };
    renderPanel(hero, official, noMechanics);

    const panel = screen.getByRole('heading', { name: 'Anjo Caído — desejos' }).closest('section')!;
    expect(panel).toHaveTextContent('4/4');
    expect(panel).toHaveTextContent('10% dos atributos físicos acontece a cada 1 dia');
    expect(panel).toHaveTextContent('Próxima perda: aguardando configuração');
    expect(panel).toHaveTextContent('removed:effect · custo: removed:item');

    cleanup();
    const noAbilities = character();
    noAbilities.abilities = [];
    renderPanel(noAbilities);
    fireEvent.click(screen.getByRole('button', { name: 'Habilidade' }));
    expect(screen.getByText('Nenhuma habilidade conhecida.')).toBeInTheDocument();
  });

  it('keeps confirmation safe when the selected sacrifice disappears', () => {
    const hero = character();
    hero.inventory = { 'alchemical-implant-01': 1 };
    const onGrant = vi.fn();
    const view = renderPanel(hero, official, officialRace, onGrant);
    fireEvent.click(screen.getByRole('button', { name: 'Preparar desejo' }));

    const emptyItems: ContentCatalog = { ...official, items: new Map() };
    view.rerender(
      <SacrificialWishPanel
        character={hero}
        content={emptyItems}
        race={officialRace}
        onGrant={onGrant}
      />,
    );
    const confirmation = screen.getByRole('group', { name: 'Confirmar desejo' });
    expect(confirmation).toHaveTextContent('Confirmar a perda de o sacrifício');
    expect(within(confirmation).getByRole('button', { name: 'Confirmar desejo' })).toBeDisabled();
    expect(onGrant).not.toHaveBeenCalled();
  });
});
