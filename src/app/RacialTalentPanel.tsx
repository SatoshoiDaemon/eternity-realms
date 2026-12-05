import { useState, type FormEvent } from 'react';
import type { ContentCatalog } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import type { Character } from '../domain/types';
import {
  getRacialTalentBonuses,
  getRacialTalentSlots,
  type RacialTalentInput,
} from '../domain/racial-talents';

type TalentEffectKind = RacialTalentInput['effect']['type'];

interface RacialTalentPanelProps {
  character: Character;
  race: RaceDefinition;
  content: ContentCatalog;
  onCreate: (talent: RacialTalentInput) => void;
}

const PHYSICAL_ATTRIBUTES = [
  { id: 'physical:vigor', name: 'Vigor' },
  { id: 'physical:resistance', name: 'Resistência' },
  { id: 'physical:speed', name: 'Velocidade' },
  { id: 'physical:dexterity', name: 'Destreza' },
  { id: 'physical:precision', name: 'Precisão' },
  { id: 'physical:strength', name: 'Força' },
];

const EFFECT_KINDS: Array<{ id: TalentEffectKind; name: string }> = [
  { id: 'attribute_bonus', name: 'Atributo' },
  { id: 'training_multiplier', name: 'Treinamento' },
  { id: 'skill_experience_multiplier', name: 'Aprendizado' },
];

export function RacialTalentPanel({ character, race, content, onCreate }: RacialTalentPanelProps) {
  const slots = getRacialTalentSlots(character, race);
  const availableSlots = slots.filter((slot) => slot.unlocked && !slot.selected);
  const [selectedSlotId, setSelectedSlotId] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [effectKind, setEffectKind] = useState<TalentEffectKind>('attribute_bonus');
  const [attributeId, setAttributeId] = useState('physical:strength');
  const [skillId, setSkillId] = useState(content.skills.keys().next().value ?? '');
  const [amount, setAmount] = useState('1');
  const [multiplier, setMultiplier] = useState('1.5');
  const bonuses = getRacialTalentBonuses(character);
  const selectedSlot =
    availableSlots.find((slot) => slot.id === selectedSlotId) ?? availableSlots[0];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const effect: RacialTalentInput['effect'] =
      effectKind === 'attribute_bonus'
        ? { type: effectKind, attributeId, amount: Number(amount) }
        : effectKind === 'training_multiplier'
          ? { type: effectKind, attributeId, multiplier: Number(multiplier) }
          : { type: effectKind, skillId, multiplier: Number(multiplier) };
    onCreate({ slotId: selectedSlot!.id, name, description, effect });
    setName('');
    setDescription('');
  }

  return (
    <div className="racial-trait-group">
      <h3>Talentos autorais</h3>
      <p className="muted">
        Crie um talento exclusivo para o personagem. Atributos, treinamento e aprendizado aplicam
        benefícios persistentes; os valores não têm teto além dos limites numéricos do save.
      </p>
      {slots.map((slot) => (
        <button
          className="category-chip"
          type="button"
          key={slot.id}
          aria-pressed={selectedSlot?.id === slot.id}
          disabled={!slot.unlocked || slot.selected}
          onClick={() => setSelectedSlotId(slot.id)}
        >
          {slot.id === race.racialMechanics?.prodigyTalentSlot?.id
            ? 'Talento adicional de Prodígio'
            : `Talento nível ${slot.requiredLevel}`}
          {slot.selected
            ? ' · escolhido'
            : slot.requiresProdigy && !character.prodigy
              ? ' · requer Prodígio'
              : slot.unlocked
                ? ''
                : ` · nível ${slot.requiredLevel}`}
        </button>
      ))}
      {selectedSlot && (
        <form className="racial-talent-editor" onSubmit={submit}>
          <label>
            Nome do talento
            <input value={name} onChange={(event) => setName(event.currentTarget.value)} required />
          </label>
          <label>
            Descrição autoral
            <textarea
              value={description}
              onChange={(event) => setDescription(event.currentTarget.value)}
              required
              rows={2}
            />
          </label>
          <div className="category-rail" aria-label="Efeito mecânico do talento">
            {EFFECT_KINDS.map((kind) => (
              <button
                className="category-chip"
                type="button"
                key={kind.id}
                aria-pressed={effectKind === kind.id}
                onClick={() => setEffectKind(kind.id)}
              >
                {kind.name}
              </button>
            ))}
          </div>
          {effectKind !== 'skill_experience_multiplier' ? (
            <div className="category-rail" aria-label="Atributo afetado pelo talento">
              {PHYSICAL_ATTRIBUTES.map((attribute) => (
                <button
                  className="category-chip"
                  type="button"
                  key={attribute.id}
                  aria-pressed={attributeId === attribute.id}
                  onClick={() => setAttributeId(attribute.id)}
                >
                  {attribute.name}
                </button>
              ))}
            </div>
          ) : (
            <div className="category-rail" aria-label="Habilidade afetada pelo talento">
              {[...content.skills.values()].map((skill) => (
                <button
                  className="category-chip"
                  type="button"
                  key={skill.id}
                  aria-pressed={skillId === skill.id}
                  onClick={() => setSkillId(skill.id)}
                >
                  {skill.name}
                </button>
              ))}
            </div>
          )}
          {effectKind === 'attribute_bonus' ? (
            <label>
              Bônus permanente
              <input
                type="number"
                min="1"
                step="1"
                value={amount}
                onChange={(event) => setAmount(event.currentTarget.value)}
                required
              />
            </label>
          ) : (
            <label>
              Multiplicador
              <input
                type="number"
                min="1.01"
                step="any"
                value={multiplier}
                onChange={(event) => setMultiplier(event.currentTarget.value)}
                required
              />
            </label>
          )}
          <button
            className="primary-button"
            type="submit"
            disabled={!name.trim() || !description.trim()}
          >
            Criar talento
          </button>
        </form>
      )}
      {!!character.racialTalents?.length && (
        <ul>
          {character.racialTalents.map((talent) => {
            const { effect } = talent;
            const effectDescription =
              effect.type === 'attribute_bonus'
                ? `+${effect.amount} ${
                    PHYSICAL_ATTRIBUTES.find(({ id }) => id === effect.attributeId)?.name ??
                    effect.attributeId
                  }`
                : effect.type === 'training_multiplier'
                  ? `Treinamento ${
                      PHYSICAL_ATTRIBUTES.find(({ id }) => id === effect.attributeId)?.name ??
                      effect.attributeId
                    } ×${effect.multiplier}`
                  : `XP de ${content.skills.get(effect.skillId)?.name ?? effect.skillId} ×${effect.multiplier}`;
            return (
              <li key={talent.id}>
                <strong>{talent.name}:</strong> {talent.description} · {effectDescription}
              </li>
            );
          })}
        </ul>
      )}
      {Object.entries(bonuses.attributeBonuses).map(([attributeId, value]) => (
        <small className="muted" key={attributeId}>
          Bônus ativo {attributeId}: +{value}.
        </small>
      ))}
    </div>
  );
}
