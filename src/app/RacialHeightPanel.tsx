import { useState, type FormEvent } from 'react';
import type { RaceDefinition } from '../content/schema';
import { getHeightScaledEffects, getRacialHeight } from '../domain/racial-height';
import type { Character } from '../domain/types';

interface RacialHeightPanelProps {
  character: Character;
  race: RaceDefinition;
  onSave: (heightMeters: number) => void;
}

export function RacialHeightPanel({ character, race, onSave }: RacialHeightPanelProps) {
  const scaling = race.racialMechanics?.heightScaling;
  const profile = race.racialMechanics?.heightProfile;
  const currentHeight = getRacialHeight(character, race);
  const [height, setHeight] = useState(String(currentHeight ?? ''));
  const [error, setError] = useState('');
  if ((!scaling && !profile) || currentHeight === undefined) return null;
  const minimumMeters = profile?.minimumMeters ?? scaling?.minimumMeters;
  const maximumMeters = profile?.maximumMeters;
  const extensionKey = profile?.extensionKey ?? scaling!.extensionKey;

  const enteredHeight = height.trim() === '' ? Number.NaN : Number(height);
  const previewCharacter = {
    ...character,
    extensions: { ...character.extensions, [extensionKey]: enteredHeight },
  };
  const previewEffects = getHeightScaledEffects(previewCharacter, race);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!Number.isFinite(enteredHeight)) {
      setError('Informe uma altura válida.');
      return;
    }
    if (enteredHeight <= 0) {
      setError('A altura deve ser um número positivo.');
      return;
    }
    if (minimumMeters !== undefined && enteredHeight < minimumMeters) {
      setError(`A altura mínima desta raça é ${minimumMeters}m.`);
      return;
    }
    if (maximumMeters !== undefined && enteredHeight > maximumMeters) {
      setError(`A altura máxima desta raça é ${maximumMeters}m.`);
      return;
    }
    setError('');
    onSave(enteredHeight);
  }

  return (
    <section className="racial-trait-group feral-profile-panel">
      <h3>{profile ? 'Perfil de altura racial' : 'Altura e corpo Jotun'}</h3>
      <p className="muted">
        {profile?.description ??
          `Gigantes têm pelo menos ${minimumMeters}m e não há limite máximo configurado. O Corpo Pesado concede 5 pontos de Lentidão Virtual por metro: cada ponto aumenta em 1% o intervalo das ações e reduz a chance de acerto em 1 ponto percentual, sem alterar Velocidade base ou dano bruto.`}
      </p>
      <form className="racial-talent-editor" onSubmit={submit}>
        <label>
          {profile?.label ?? 'Altura do Gigante em metros'}
          <input
            type="number"
            {...(minimumMeters !== undefined ? { min: minimumMeters } : {})}
            {...(maximumMeters !== undefined ? { max: maximumMeters } : {})}
            step={profile ? '0.01' : '0.1'}
            required
            value={height}
            onChange={(event) => setHeight(event.currentTarget.value)}
          />
        </label>
        {scaling && (
          <ul aria-label="Efeitos raciais atuais">
            {scaling.effects.map((effect, index) => (
              <li key={effect.statusId}>
                <strong>{effect.name}:</strong> Potência {previewEffects[index]!.potency}
              </li>
            ))}
          </ul>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary-button" type="submit">
          Salvar altura
        </button>
      </form>
    </section>
  );
}
