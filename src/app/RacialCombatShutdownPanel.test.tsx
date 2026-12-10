import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { loadOfficialContent } from '../content/registry';
import { createCharacter } from '../domain/model';
import { RacialCombatShutdownPanel } from './RacialCombatShutdownPanel';

const content = loadOfficialContent();
const race = content.races.get('warforged')!;
const baseCharacter = createCharacter({
  id: 'warforged-shutdown-panel',
  name: 'Aegis',
  raceId: 'warforged',
  classId: 'wanderer',
});

afterEach(cleanup);

describe('racial combat shutdown panel', () => {
  it('shows the shutdown reason, expiry and remaining hours on the character sheet', () => {
    const character = {
      ...baseCharacter,
      extensions: { ...baseCharacter.extensions, warforgedShutdownUntilMs: 3_701_000 },
    };
    render(<RacialCombatShutdownPanel character={character} race={race} nowMs={101_000} />);

    expect(
      screen.getByRole('status', { name: 'Kernel Panic / Thermal Throttling' }),
    ).toHaveTextContent('Tempo restante: 1 h 0 min.');
    expect(screen.getByRole('status')).toHaveTextContent('Perder estritamente mais de 80%');
  });

  it('shows a minute value below one hour and hides an expired or unsupported shutdown', () => {
    const nearExpiry = {
      ...baseCharacter,
      extensions: { ...baseCharacter.extensions, warforgedShutdownUntilMs: 150_000 },
    };
    const { rerender } = render(
      <RacialCombatShutdownPanel character={nearExpiry} race={race} nowMs={100_000} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Tempo restante: 1 min.');

    rerender(<RacialCombatShutdownPanel character={nearExpiry} race={race} nowMs={150_000} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    rerender(
      <RacialCombatShutdownPanel
        character={{ ...nearExpiry, raceId: 'human' }}
        race={content.races.get('human')!}
        nowMs={100_000}
      />,
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
