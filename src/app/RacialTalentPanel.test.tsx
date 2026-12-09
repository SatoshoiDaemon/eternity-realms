import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import type { Character, RacialTalent } from '../domain/types';
import { RacialTalentPanel } from './RacialTalentPanel';

const content = loadOfficialContent();
const human = content.races.get('human')!;

describe('RacialTalentPanel', () => {
  it('renders unknown legacy effects and handles a race without skills or a Prodigy slot', () => {
    const character = {
      ...createCharacter({
        id: 'legacy-human',
        name: 'Legacy Human',
        raceId: 'human',
        classId: 'wanderer',
      }),
      racialTalents: [
        {
          id: 'legacy-attribute',
          slotId: 'legacy-attribute-slot',
          name: 'Legacy attribute',
          description: 'Old physical field.',
          effect: { type: 'attribute_bonus', attributeId: 'physical:unknown', amount: 3 },
        },
        {
          id: 'legacy-training',
          slotId: 'legacy-training-slot',
          name: 'Legacy training',
          description: 'Old training field.',
          effect: {
            type: 'training_multiplier',
            attributeId: 'physical:unknown',
            multiplier: 1.5,
          },
        },
        {
          id: 'legacy-skill',
          slotId: 'legacy-skill-slot',
          name: 'Legacy skill',
          description: 'Old skill field.',
          effect: { type: 'skill_experience_multiplier', skillId: 'missing-skill', multiplier: 2 },
        },
        {
          id: 'legacy-action',
          slotId: 'legacy-action-slot',
          name: 'Legacy action',
          description: 'Old action kind.',
          effect: {
            type: 'combat_action',
            action: {
              kind: 'legacy',
              target: 'enemy',
              amount: 5,
              status: { id: 'missing:status', category: 'control', potency: 1, counter: 1 },
            },
          },
        },
      ] as unknown as RacialTalent[],
    } satisfies Character;
    const onCreate = vi.fn();
    const raceWithoutProdigySlot = {
      ...human,
      racialMechanics: { ...human.racialMechanics!, prodigyTalentSlot: undefined },
    };

    render(
      <RacialTalentPanel
        character={character}
        race={raceWithoutProdigySlot}
        content={{ ...content, skills: new Map() }}
        onCreate={onCreate}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Talento adicional de Prodígio' })).toBeNull();
    expect(screen.getByText(/\+3 physical:unknown/)).toBeInTheDocument();
    expect(screen.getByText(/Treinamento physical:unknown ×1.5/)).toBeInTheDocument();
    expect(screen.getByText(/XP de missing-skill ×2/)).toBeInTheDocument();
    expect(
      screen.getByText(/Ação automática: legacy; 5 de dano · missing:status 1\/1/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Aprendizado' }));
    expect(
      within(screen.getByLabelText('Habilidade afetada pelo talento')).queryAllByRole('button'),
    ).toHaveLength(0);
    expect(onCreate).not.toHaveBeenCalled();
  });
});
