import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createCharacter, createInitialGameState } from '../domain/model';
import type { GameState } from '../domain/types';
import { loadOfficialContent } from '../content/registry';
import { GameApp } from './GameApp';
import type { GameRepositoryPort } from './GameApp';

vi.mock('./PhaseTwoPanels', () => {
  throw new Error('The optional combat panel chunk is unavailable.');
});

function savedCharacter(): GameState {
  const state = createInitialGameState();
  state.character = createCharacter({
    id: 'prefetch-test-character',
    name: 'Valen',
    raceId: 'human',
    classId: 'wanderer',
  });
  return state;
}

describe('combat panel prefetch resilience', () => {
  it('keeps the restored game usable if the optional chunk cannot load', async () => {
    const state = savedCharacter();
    const repository: GameRepositoryPort = {
      load: async () => state,
      transact: async (reducer) => reducer(state),
    };
    window.__ER_PERF__ = { enabled: true, events: [], counters: {} };

    render(
      <GameApp
        repository={repository}
        content={loadOfficialContent()}
        storage={window.localStorage}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Valen' })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        window.__ER_PERF__?.events.some(
          (event) => event.name === 'navigation.prefetch.phase-two.begin',
        ),
      ).toBe(true),
    );
    expect(screen.getByRole('heading', { name: 'Valen' })).toBeInTheDocument();
  });
});
