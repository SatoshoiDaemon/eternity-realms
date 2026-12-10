import { useState } from 'react';
import type { RaceDefinition } from '../content/schema';
import {
  getCharacterTrueName,
  getKnownTrueNames,
  normalizeTrueName,
  setCharacterTrueName,
  setKnownTrueNames,
} from '../domain/racial-true-names';
import type { Character } from '../domain/types';

interface RacialTrueNamePanelProps {
  character: Character;
  race?: RaceDefinition;
  onSave: (character: Character) => void;
}

export function RacialTrueNamePanel({ character, race, onSave }: RacialTrueNamePanelProps) {
  const trueNameIdentity = race?.racialMechanics?.trueNameIdentity;
  const savedTrueName = race ? (getCharacterTrueName(character, race) ?? '') : '';
  const knownNames = getKnownTrueNames(character);
  const [trueNameDraft, setTrueNameDraft] = useState(savedTrueName);
  const [knownNameDraft, setKnownNameDraft] = useState('');

  const normalizedDraft = normalizeTrueName(knownNameDraft);
  const knownNameAlreadyRecorded = knownNames.some(
    (name) => normalizeTrueName(name) === normalizedDraft,
  );

  return (
    <section className="racial-trait-group true-name-panel" aria-label="Nomes verdadeiros">
      <h3>Maldição do nome verdadeiro</h3>
      <p className="muted">
        Ações automáticas pronunciam um nome conhecido diante do alvo. Registre os nomes que
        descobrir durante a exploração; maiúsculas e minúsculas não alteram a comparação.
      </p>
      {trueNameIdentity && race && (
        <fieldset className="energy-choice-group racial-form-picker">
          <legend>{trueNameIdentity.label}</legend>
          <p className="muted">{trueNameIdentity.description} Guarde este segredo com cuidado.</p>
          <label className="energy-stat-row">
            <span>Seu nome verdadeiro</span>
            <input
              aria-label="Seu nome verdadeiro"
              type="text"
              value={trueNameDraft}
              onChange={(event) => setTrueNameDraft(event.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            disabled={trueNameDraft === savedTrueName}
            onClick={() => {
              const updatedCharacter = setCharacterTrueName(character, race, trueNameDraft);
              onSave(updatedCharacter);
              setTrueNameDraft(getCharacterTrueName(updatedCharacter, race) ?? '');
            }}
          >
            Salvar nome verdadeiro
          </button>
        </fieldset>
      )}
      <div className="energy-choice-group racial-form-picker">
        <label className="energy-stat-row">
          <span>Nome verdadeiro que seu personagem conhece</span>
          <input
            aria-label="Nome verdadeiro conhecido"
            type="text"
            value={knownNameDraft}
            onChange={(event) => setKnownNameDraft(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          disabled={!normalizedDraft || knownNameAlreadyRecorded}
          onClick={() => {
            onSave(setKnownTrueNames(character, [...knownNames, knownNameDraft]));
            setKnownNameDraft('');
          }}
        >
          Registrar nome conhecido
        </button>
        {knownNames.length > 0 ? (
          <ul>
            {knownNames.map((name) => (
              <li key={normalizeTrueName(name)}>
                {name}{' '}
                <button
                  type="button"
                  aria-label={`Remover ${name}`}
                  onClick={() =>
                    onSave(
                      setKnownTrueNames(
                        character,
                        knownNames.filter(
                          (candidate) => normalizeTrueName(candidate) !== normalizeTrueName(name),
                        ),
                      ),
                    )
                  }
                >
                  Remover
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nenhum nome verdadeiro conhecido.</p>
        )}
      </div>
    </section>
  );
}
