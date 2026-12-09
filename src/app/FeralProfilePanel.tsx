import { useState, type FormEvent } from 'react';
import type { Character, FeralProfile, PhysicalAttributeId } from '../domain/types';
import type { FeralProfileInput } from '../domain/feral-profile';
import { loadControlledCombatants } from '../domain/controlled-entities';

interface FeralProfilePanelProps {
  character: Character;
  onSave: (profile: FeralProfileInput) => void;
}

const PHYSICAL_ATTRIBUTES: Array<{ id: PhysicalAttributeId; name: string }> = [
  { id: 'vigor', name: 'Vigor' },
  { id: 'resistance', name: 'Resistência' },
  { id: 'speed', name: 'Velocidade' },
  { id: 'dexterity', name: 'Destreza' },
  { id: 'precision', name: 'Precisão' },
  { id: 'strength', name: 'Força' },
];

const ATTACK_ATTRIBUTES: Array<{ id: FeralProfile['attackAttribute']; name: string }> = [
  { id: 'strength', name: 'Força' },
  { id: 'dexterity', name: 'Destreza' },
  { id: 'precision', name: 'Precisão' },
];

const SOCIAL_MODES: Array<{
  id: FeralProfile['socialMode'];
  name: string;
  description: string;
}> = [
  {
    id: 'pack_need',
    name: 'Necessidade de Bando',
    description:
      'Sem outro companheiro vivo no grupo, cada ataque recebe Fragilidade 2/1 e Redução de Ataque 2/1.',
  },
  {
    id: 'solitary_habit',
    name: 'Hábito Solitário',
    description:
      'Com mais de um companheiro vivo que não esteja marcado como amigo íntimo, cada ataque recebe Fragilidade 2/1 e Redução de Ataque 2/1.',
  },
];

export function FeralProfilePanel({ character, onSave }: FeralProfilePanelProps) {
  const profile = character.feralProfile;
  const companionCandidates = loadControlledCombatants(character.extensions.controlledEntities);
  const [animal, setAnimal] = useState(profile?.animal ?? '');
  const [bodyDescription, setBodyDescription] = useState(profile?.bodyDescription ?? '');
  const [bodyAttribute, setBodyAttribute] = useState<PhysicalAttributeId>(
    profile?.bodyAttribute ?? 'strength',
  );
  const [bodyBonus, setBodyBonus] = useState(String(profile?.bodyBonus ?? 0));
  const [abilityName, setAbilityName] = useState(profile?.abilityName ?? '');
  const [abilityDescription, setAbilityDescription] = useState(profile?.abilityDescription ?? '');
  const [attackAttribute, setAttackAttribute] = useState<FeralProfile['attackAttribute']>(
    profile?.attackAttribute ?? 'strength',
  );
  const [socialMode, setSocialMode] = useState<FeralProfile['socialMode']>(
    profile?.socialMode ?? 'pack_need',
  );
  const [intimateCompanionIds, setIntimateCompanionIds] = useState(
    profile?.intimateCompanionIds.join(', ') ?? '',
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave({
      animal,
      bodyDescription,
      bodyAttribute,
      bodyBonus: Number(bodyBonus),
      abilityName,
      abilityDescription,
      attackAttribute,
      socialMode,
      intimateCompanionIds: intimateCompanionIds.split(',').map((id) => id.trim()),
    });
  }

  function toggleIntimateCompanion(id: string) {
    const ids = intimateCompanionIds
      .split(',')
      .map((companionId) => companionId.trim())
      .filter(Boolean);
    const nextIds = ids.includes(id)
      ? ids.filter((companionId) => companionId !== id)
      : [...ids, id];
    setIntimateCompanionIds(nextIds.join(', '));
  }

  return (
    <section className="racial-trait-group feral-profile-panel">
      <h3>Lado Animal e instinto social</h3>
      <p className="muted">
        Descreva o animal, a mudança corporal e a habilidade criada para esta ficha. A mudança
        aumenta ou reduz o atributo escolhido; a habilidade entra no combate automático como um
        ataque natural que escala com o atributo ofensivo selecionado.
      </p>
      <form className="racial-talent-editor" onSubmit={submit}>
        <label>
          Espécie animal
          <input
            value={animal}
            onChange={(event) => setAnimal(event.currentTarget.value)}
            required
          />
        </label>
        <label>
          Alteração corporal e sentidos
          <textarea
            value={bodyDescription}
            onChange={(event) => setBodyDescription(event.currentTarget.value)}
            rows={2}
            required
          />
        </label>
        <div className="category-rail" aria-label="Atributo alterado pelo Lado Animal">
          {PHYSICAL_ATTRIBUTES.map((attribute) => (
            <button
              className="category-chip"
              type="button"
              key={attribute.id}
              aria-pressed={bodyAttribute === attribute.id}
              onClick={() => setBodyAttribute(attribute.id)}
            >
              {attribute.name}
            </button>
          ))}
        </div>
        <label>
          Modificador corporal configurado
          <input
            type="number"
            step="1"
            value={bodyBonus}
            onChange={(event) => setBodyBonus(event.currentTarget.value)}
            required
          />
        </label>
        <label>
          Nome da habilidade automática
          <input
            value={abilityName}
            onChange={(event) => setAbilityName(event.currentTarget.value)}
            required
          />
        </label>
        <label>
          Como a habilidade funciona
          <textarea
            value={abilityDescription}
            onChange={(event) => setAbilityDescription(event.currentTarget.value)}
            rows={2}
            required
          />
        </label>
        <div className="category-rail" aria-label="Atributo ofensivo da habilidade animal">
          {ATTACK_ATTRIBUTES.map((attribute) => (
            <button
              className="category-chip"
              type="button"
              key={attribute.id}
              aria-pressed={attackAttribute === attribute.id}
              onClick={() => setAttackAttribute(attribute.id)}
            >
              Ataque: {attribute.name}
            </button>
          ))}
        </div>
        <fieldset className="energy-choice-group racial-form-picker">
          <legend>Instinto social obrigatório</legend>
          <div className="category-rail">
            {SOCIAL_MODES.map((mode) => (
              <button
                className="category-chip"
                type="button"
                key={mode.id}
                aria-pressed={socialMode === mode.id}
                onClick={() => setSocialMode(mode.id)}
              >
                {mode.name}
              </button>
            ))}
          </div>
          <p>{SOCIAL_MODES.find((mode) => mode.id === socialMode)?.description}</p>
        </fieldset>
        <fieldset className="energy-choice-group racial-form-picker">
          <legend>Companheiros íntimos</legend>
          {companionCandidates.length > 0 ? (
            <div className="category-rail">
              {companionCandidates.map((companion) => {
                const selected = intimateCompanionIds
                  .split(',')
                  .map((id) => id.trim())
                  .includes(companion.id);
                return (
                  <button
                    className="category-chip"
                    type="button"
                    key={companion.id}
                    aria-pressed={selected}
                    onClick={() => toggleIntimateCompanion(companion.id)}
                  >
                    {companion.name} · {companion.id}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="muted">Nenhum companheiro persistente está disponível para selecionar.</p>
          )}
        </fieldset>
        <label>
          Outros IDs dos companheiros íntimos, separados por vírgula
          <input
            value={intimateCompanionIds}
            onChange={(event) => setIntimateCompanionIds(event.currentTarget.value)}
            aria-describedby="feral-intimate-companion-help"
          />
        </label>
        <p id="feral-intimate-companion-help" className="muted">
          Companheiros íntimos não contam para Hábito Solitário. Selecione aliados persistentes pelo
          nome ou informe outros IDs de ator. Cada Feral do mesmo animal mantém sua própria
          habilidade e pode compartilhar o foco de alvo com esse grupo.
        </p>
        <button className="primary-button" type="submit">
          Salvar Lado Animal
        </button>
      </form>
      {profile && (
        <div className="feral-profile-summary" aria-live="polite">
          <p>
            <strong>{profile.animal}</strong>: {profile.bodyDescription}. Modificador configurado:{' '}
            {profile.bodyBonus >= 0 ? '+' : ''}
            {profile.bodyBonus} {profile.bodyAttribute}.
          </p>
          <p>
            <strong>{profile.abilityName}</strong>: {profile.abilityDescription} É uma ação natural
            automática baseada em {profile.attackAttribute}; Ferais de mesmo animal coordenam seu
            foco sem copiar habilidades.
          </p>
        </div>
      )}
    </section>
  );
}
