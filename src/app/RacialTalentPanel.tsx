import { useState, type FormEvent } from 'react';
import type { ContentCatalog } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import type { Character } from '../domain/types';
import { GameSelect } from './GameSelect';
import {
  getRacialTalentBonuses,
  getRacialTalentSlots,
  type RacialTalentInput,
} from '../domain/racial-talents';

type TalentEffectKind = RacialTalentInput['effect']['type'];
type TalentActionKind = 'attack' | 'magic' | 'heal';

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
  { id: 'combat_action', name: 'Ação automática' },
];

const TALENT_ACTION_KINDS: Array<{ value: TalentActionKind; label: string }> = [
  { value: 'attack', label: 'Ataque' },
  { value: 'magic', label: 'Magia' },
  { value: 'heal', label: 'Cura' },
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
  const [actionKind, setActionKind] = useState<TalentActionKind>('attack');
  const [actionTarget, setActionTarget] = useState('lowest_enemy_hp');
  const [statusEffectId, setStatusEffectId] = useState('');
  const [statusPotency, setStatusPotency] = useState('1');
  const [statusDuration, setStatusDuration] = useState('1');
  const bonuses = getRacialTalentBonuses(character);
  const statusOptions = [
    { value: '', label: 'Sem efeito adicional' },
    ...[...content.effects.values()]
      .filter(({ payload }) => payload.system === 'status-effect')
      .map(({ id, name }) => ({ value: id, label: name })),
  ];
  const targetOptions =
    actionKind === 'heal'
      ? [
          { value: 'lowest_ally_hp', label: 'Aliado com menos HP' },
          { value: 'ally', label: 'Aliado atual' },
          { value: 'self', label: 'Próprio personagem' },
        ]
      : [
          { value: 'lowest_enemy_hp', label: 'Inimigo com menos HP' },
          { value: 'enemy', label: 'Inimigo atual' },
        ];
  const selectedSlot =
    availableSlots.find((slot) => slot.id === selectedSlotId) ?? availableSlots[0];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selectedStatus = content.effects.get(statusEffectId);
    const statusFamily = selectedStatus?.payload.family;
    const effect: RacialTalentInput['effect'] =
      effectKind === 'attribute_bonus'
        ? { type: effectKind, attributeId, amount: Number(amount) }
        : effectKind === 'training_multiplier'
          ? { type: effectKind, attributeId, multiplier: Number(multiplier) }
          : effectKind === 'skill_experience_multiplier'
            ? { type: effectKind, skillId, multiplier: Number(multiplier) }
            : {
                type: 'combat_action',
                action: {
                  kind: actionKind,
                  target: actionTarget as
                    'enemy' | 'lowest_enemy_hp' | 'ally' | 'lowest_ally_hp' | 'self',
                  amount: Number(amount),
                  ...(statusEffectId && typeof statusFamily === 'string'
                    ? {
                        status: {
                          id: statusEffectId,
                          category: statusFamily,
                          potency: Number(statusPotency),
                          counter: Number(statusDuration),
                        },
                      }
                    : {}),
                },
              };
    onCreate({ slotId: selectedSlot!.id, name, description, effect });
    setName('');
    setDescription('');
  }

  return (
    <div className="racial-trait-group">
      <h3>Talentos autorais</h3>
      <p className="muted">
        Crie um talento exclusivo para o personagem. Atributos, treinamento e aprendizado aplicam
        benefícios persistentes. Ações automáticas podem atacar, usar magia ou curar, com alvo e
        efeito de status escolhidos por você.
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
          {effectKind === 'attribute_bonus' || effectKind === 'training_multiplier' ? (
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
          ) : effectKind === 'skill_experience_multiplier' ? (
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
          ) : (
            <div className="racial-talent-action-editor">
              <div className="category-rail" aria-label="Tipo de ação do talento">
                {TALENT_ACTION_KINDS.map((kind) => (
                  <button
                    className="category-chip"
                    type="button"
                    key={kind.value}
                    aria-pressed={actionKind === kind.value}
                    onClick={() => {
                      setActionKind(kind.value);
                      setActionTarget(kind.value === 'heal' ? 'lowest_ally_hp' : 'lowest_enemy_hp');
                    }}
                  >
                    {kind.label}
                  </button>
                ))}
              </div>
              <GameSelect
                id="racial-talent-action-target"
                label="Alvo da ação"
                value={actionTarget}
                options={targetOptions}
                onChange={setActionTarget}
              />
              <label>
                {actionKind === 'heal' ? 'Valor da cura' : 'Valor da ação'}
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={amount}
                  onChange={(event) => setAmount(event.currentTarget.value)}
                  required
                />
              </label>
              <GameSelect
                id="racial-talent-action-status"
                label="Efeito de status"
                value={statusEffectId}
                options={statusOptions}
                onChange={setStatusEffectId}
              />
              {statusEffectId && (
                <div className="category-rail" aria-label="Potência e duração do status">
                  <label>
                    Potência do status
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={statusPotency}
                      onChange={(event) => setStatusPotency(event.currentTarget.value)}
                      required
                    />
                  </label>
                  <label>
                    Duração do status
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={statusDuration}
                      onChange={(event) => setStatusDuration(event.currentTarget.value)}
                      required
                    />
                  </label>
                </div>
              )}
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
          ) : effectKind === 'training_multiplier' ||
            effectKind === 'skill_experience_multiplier' ? (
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
          ) : null}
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
                  : effect.type === 'skill_experience_multiplier'
                    ? `XP de ${content.skills.get(effect.skillId)?.name ?? effect.skillId} ×${effect.multiplier}`
                    : `Ação automática: ${
                        TALENT_ACTION_KINDS.find(({ value }) => value === effect.action.kind)
                          ?.label ?? effect.action.kind
                      }; ${effect.action.amount} de ${effect.action.kind === 'heal' ? 'cura' : 'dano'}${
                        effect.action.status
                          ? ` · ${content.effects.get(effect.action.status.id)?.name ?? effect.action.status.id} ${effect.action.status.potency}/${effect.action.status.counter}`
                          : ''
                      }`;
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
