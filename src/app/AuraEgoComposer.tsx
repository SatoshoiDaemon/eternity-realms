import { useMemo, useState, type FormEvent } from 'react';
import type { EffectDefinition } from '../content/schema';
import {
  type AuraEgoEffect,
  type AuraEgoManifestationInput,
  type AuraEgoStyle,
} from '../domain/energy-progression';
import type { Character } from '../domain/types';
import { appendAuraEgoEffect } from './aura-ego-effects';

const egoStyles: Array<{ id: AuraEgoStyle; name: string }> = [
  { id: 'emitter', name: 'Emissor' },
  { id: 'defensive', name: 'Defensivo' },
  { id: 'offensive', name: 'Ofensivo' },
  { id: 'controller', name: 'Controlador' },
  { id: 'utility', name: 'Utilitário' },
  { id: 'pacifist', name: 'Pacifista' },
];

interface AuraEgoComposerProps {
  character: Character;
  statusDefinitions: EffectDefinition[];
  onSave: (input: AuraEgoManifestationInput) => void;
}

function isStatusEffect(
  definition: EffectDefinition,
): definition is EffectDefinition & { payload: Record<string, unknown> } {
  return (
    definition.payload.system === 'status-effect' && typeof definition.payload.family === 'string'
  );
}

export function AuraEgoComposer({ character, statusDefinitions, onSave }: AuraEgoComposerProps) {
  const statuses = useMemo(
    () =>
      statusDefinitions
        .filter(isStatusEffect)
        .sort((left, right) => left.name.localeCompare(right.name)),
    [statusDefinitions],
  );
  const [style, setStyle] = useState<AuraEgoStyle>(character.energy.auraEgoStyle ?? 'emitter');
  const [name, setName] = useState(character.energy.auraEgo?.name ?? '');
  const [description, setDescription] = useState(character.energy.auraEgo?.description ?? '');
  const [effects, setEffects] = useState<AuraEgoEffect[]>(
    character.energy.auraEgo?.effects.map((effect) => ({ ...effect })) ?? [],
  );
  const [statusPickerIndex, setStatusPickerIndex] = useState<number | null>(null);
  const [statusSearch, setStatusSearch] = useState('');

  const updateEffect = (index: number, update: Partial<AuraEgoEffect>) => {
    setEffects((current) =>
      current.map((effect, effectIndex) =>
        effectIndex === index ? { ...effect, ...update } : effect,
      ),
    );
  };

  const matchingStatuses = statuses.filter((status) =>
    status.name.toLocaleLowerCase('pt-BR').includes(statusSearch.toLocaleLowerCase('pt-BR')),
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave({ style, name, description, effects });
  };

  return (
    <form className="aura-ego-composer" onSubmit={submit}>
      <p>Crie a manifestação pessoal do seu Ego e componha os status que sua técnica aplica.</p>
      <label>
        Nome do Ego
        <input
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          aria-label="Nome do Ego"
          required
        />
      </label>
      <label>
        Manifestação
        <textarea
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
          aria-label="Manifestação do Ego"
          rows={2}
        />
      </label>
      <p>Natureza mecânica</p>
      <div className="category-rail" role="group" aria-label="Natureza do Ego">
        {egoStyles.map((egoStyle) => (
          <button
            className="category-chip"
            type="button"
            key={egoStyle.id}
            aria-pressed={style === egoStyle.id}
            onClick={() => setStyle(egoStyle.id)}
          >
            {egoStyle.name}
          </button>
        ))}
      </div>
      <div className="aura-ego-effects">
        <p>Status autorais</p>
        {effects.map((effect, index) => (
          <div className="aura-ego-effect" key={`${effect.id}-${index}`}>
            <label>
              Status do Ego {index + 1}
              <button
                className="quiet-button aura-ego-status-picker"
                type="button"
                aria-label={`Status do Ego ${index + 1}`}
                aria-expanded={statusPickerIndex === index}
                onClick={() => {
                  setStatusSearch('');
                  setStatusPickerIndex((current) => (current === index ? null : index));
                }}
              >
                {statuses.find(({ id }) => id === effect.id)?.name ?? effect.id}
              </button>
            </label>
            {statusPickerIndex === index && (
              <div className="aura-ego-status-menu">
                <label>
                  Buscar status
                  <input
                    type="search"
                    aria-label={`Buscar status do Ego ${index + 1}`}
                    value={statusSearch}
                    onChange={(event) => setStatusSearch(event.currentTarget.value)}
                  />
                </label>
                <div
                  className="aura-ego-status-options"
                  role="listbox"
                  aria-label="Status disponíveis"
                >
                  {matchingStatuses.map((status) => (
                    <button
                      key={status.id}
                      type="button"
                      role="option"
                      aria-selected={effect.id === status.id}
                      onClick={() => {
                        updateEffect(index, {
                          id: status.id,
                          category: String(status.payload.family),
                        });
                        setStatusPickerIndex(null);
                      }}
                    >
                      {status.name}
                    </button>
                  ))}
                  {matchingStatuses.length === 0 && <p>Nenhum status encontrado.</p>}
                </div>
              </div>
            )}
            <label>
              Potência do status {index + 1}
              <input
                type="number"
                min="0"
                step="1"
                value={effect.potency}
                onChange={(event) =>
                  updateEffect(index, { potency: Number(event.currentTarget.value) })
                }
              />
            </label>
            <label>
              Duração do status {index + 1}
              <input
                type="number"
                min="0"
                step="1"
                value={effect.counter}
                onChange={(event) =>
                  updateEffect(index, { counter: Number(event.currentTarget.value) })
                }
              />
            </label>
            <button
              className="quiet-button"
              type="button"
              aria-label={`Remover status do Ego ${index + 1}`}
              onClick={() =>
                setEffects((current) => current.filter((_, itemIndex) => itemIndex !== index))
              }
            >
              Remover
            </button>
          </div>
        ))}
        <button
          className="quiet-button"
          type="button"
          onClick={() => setEffects((current) => appendAuraEgoEffect(current, statuses[0]))}
          disabled={statuses.length === 0}
        >
          Adicionar efeito
        </button>
      </div>
      <button className="quiet-button" type="submit">
        Salvar Ego
      </button>
    </form>
  );
}
