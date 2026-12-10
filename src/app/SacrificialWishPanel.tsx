import { useState } from 'react';
import type { ContentCatalog } from '../content/registry';
import type { RaceDefinition } from '../content/schema';
import type { Character } from '../domain/types';
import { getPersistentCombatEffects } from '../domain/persistent-combat-effects';
import {
  getSacrificialWishEffects,
  getSacrificialWishItems,
  getSacrificialWishState,
  type WishSacrifice,
} from '../domain/sacrificial-wishes';

interface SacrificialWishPanelProps {
  character: Character;
  race: RaceDefinition;
  content: ContentCatalog;
  onGrant: (wish: { effectId: string; sacrifice: WishSacrifice }) => void;
}

type SacrificeType = WishSacrifice['type'];

export function SacrificialWishPanel({
  character,
  race,
  content,
  onGrant,
}: SacrificialWishPanelProps) {
  const status = getSacrificialWishState(character, race);
  const config = race.racialMechanics?.sacrificialWishes;
  const priorEffectIds = new Set(status.wishes.map(({ effectId }) => effectId));
  const permanentEffectIds = new Set(getPersistentCombatEffects(character).map(({ id }) => id));
  const effects = getSacrificialWishEffects(race, content).filter(
    ({ id }) => !priorEffectIds.has(id) && !permanentEffectIds.has(id),
  );
  const items = getSacrificialWishItems(character, race, content);
  const abilities = character.abilities;
  const [selectedEffectId, setSelectedEffectId] = useState('');
  const [sacrificeType, setSacrificeType] = useState<SacrificeType>('item');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [selectedAbilityId, setSelectedAbilityId] = useState('');
  const [memory, setMemory] = useState('');
  const [confirming, setConfirming] = useState(false);

  const selectedEffect = effects.find(({ id }) => id === selectedEffectId) ?? effects[0];
  const selectedItem = items.find(({ id }) => id === selectedItemId) ?? items[0];
  const selectedAbility = abilities.includes(selectedAbilityId) ? selectedAbilityId : abilities[0];
  const sacrifice: WishSacrifice | undefined =
    sacrificeType === 'item' && selectedItem
      ? { type: 'item', itemId: selectedItem.id }
      : sacrificeType === 'ability' && selectedAbility
        ? { type: 'ability', abilityId: selectedAbility }
        : sacrificeType === 'memory' && memory.trim()
          ? { type: 'memory', memory: memory.trim() }
          : undefined;
  const disabled = status.dead || status.wingsRemaining < 1 || !selectedEffect || !sacrifice;

  return (
    <section className="racial-trait-group sacrificial-wish-panel">
      <h3>Anjo Caído — desejos</h3>
      <p>
        Asas sacrificadas:{' '}
        <strong>
          {status.wingsUsed}/{config?.wingCount ?? 4}
        </strong>{' '}
        · Asas restantes: <strong>{status.wingsRemaining}</strong>
      </p>
      {status.wishes.length > 0 && (
        <div>
          <p>Benefícios permanentes adquiridos</p>
          <ul>
            {status.wishes.map(({ effectId, sacrifice: cost }, index) => (
              <li key={`${effectId}:${index}`}>
                {content.effects.get(effectId)?.name ?? effectId} · custo:{' '}
                {sacrificeLabel(cost, character, content)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {status.progressionLocked && !status.dead && (
        <p role="status">
          Progressão de nível e atributos bloqueada. A perda irreversível de{' '}
          {Math.round((config?.attributeDecayFraction ?? 0.1) * 100)}% dos atributos físicos
          acontece a cada {formatInterval(config?.attributeDecayIntervalMs ?? 86_400_000)}. Próxima
          perda: {formatDate(status.nextAttributeDecayAt)}. Perdas registradas: {status.decayCount}.
        </p>
      )}
      {status.dead && (
        <p role="status">Este personagem morreu após a perda total de um atributo físico.</p>
      )}
      {status.wingsRemaining > 0 && !status.dead && (
        <>
          <p className="muted">
            Cada desejo consome uma asa e um sacrifício de grande valor; o benefício é um status
            oficial de buff que permanece ativo nos combates e sessões offline.
          </p>
          {effects.length > 0 ? (
            <fieldset className="energy-choice-group">
              <legend>Escolha o benefício futuro</legend>
              <div className="wish-field">
                <span>Benefício desejado</span>
                <div className="wish-option-list" role="group" aria-label="Efeito do desejo">
                  {effects.map((effect) => (
                    <button
                      className="category-chip"
                      key={effect.id}
                      type="button"
                      aria-label={`Desejo: ${effect.name}`}
                      aria-pressed={selectedEffect?.id === effect.id}
                      onClick={() => setSelectedEffectId(effect.id)}
                    >
                      {effect.name}
                    </button>
                  ))}
                </div>
                {selectedEffect && <small>{selectedEffect.description}</small>}
              </div>
              <div className="category-rail" role="group" aria-label="Tipo de sacrifício">
                {(
                  [
                    ['item', 'Objeto valioso'],
                    ['ability', 'Habilidade'],
                    ['memory', 'Memória'],
                  ] as const
                ).map(([type, label]) => (
                  <button
                    key={type}
                    className="category-chip"
                    type="button"
                    aria-pressed={sacrificeType === type}
                    onClick={() => {
                      setSacrificeType(type);
                      setConfirming(false);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {sacrificeType === 'item' && (
                <div className="wish-field">
                  <span>
                    Objeto (valor mínimo {config?.minimumItemValue.toLocaleString()}{' '}
                    {config?.itemValueCurrency})
                  </span>
                  {items.length > 0 ? (
                    <div className="wish-option-list" role="group" aria-label="Objeto sacrificado">
                      {items.map((item) => (
                        <button
                          className="category-chip"
                          key={item.id}
                          type="button"
                          aria-label={`Sacrificar objeto: ${item.name}`}
                          aria-pressed={selectedItem?.id === item.id}
                          onClick={() => setSelectedItemId(item.id)}
                        >
                          {item.name} · {item.value.toLocaleString()} {item.currency}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <small>Nenhum objeto elegível no inventário.</small>
                  )}
                </div>
              )}
              {sacrificeType === 'ability' && (
                <div className="wish-field">
                  <span>Habilidade conhecida</span>
                  {abilities.length > 0 ? (
                    <div
                      className="wish-option-list"
                      role="group"
                      aria-label="Habilidade sacrificada"
                    >
                      {abilities.map((abilityId) => (
                        <button
                          className="category-chip"
                          key={abilityId}
                          type="button"
                          aria-label={`Sacrificar habilidade: ${abilityName(character, abilityId)}`}
                          aria-pressed={selectedAbility === abilityId}
                          onClick={() => setSelectedAbilityId(abilityId)}
                        >
                          {abilityName(character, abilityId)}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <small>Nenhuma habilidade conhecida.</small>
                  )}
                </div>
              )}
              {sacrificeType === 'memory' && (
                <label className="wish-field">
                  Memória perdida
                  <input
                    aria-label="Memória sacrificada"
                    value={memory}
                    maxLength={160}
                    onChange={(event) => setMemory(event.currentTarget.value)}
                    placeholder="Dê um nome à memória de grande valor"
                  />
                </label>
              )}
              {confirming ? (
                <div className="wish-confirmation" role="group" aria-label="Confirmar desejo">
                  <p>
                    Confirmar a perda de{' '}
                    {sacrifice ? sacrificeLabel(sacrifice, character, content) : 'o sacrifício'} e
                    uma asa por {selectedEffect!.name} permanente?
                    {status.wingsRemaining === 1
                      ? ' Esta é a quarta asa: a progressão será bloqueada e a perda de atributos começará após o intervalo configurado.'
                      : ''}
                  </p>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onGrant({ effectId: selectedEffect!.id, sacrifice: sacrifice! });
                      setConfirming(false);
                    }}
                  >
                    Confirmar desejo
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    onClick={() => setConfirming(false)}
                  >
                    Voltar
                  </button>
                </div>
              ) : (
                <button
                  className="quiet-button"
                  type="button"
                  disabled={disabled}
                  onClick={() => setConfirming(true)}
                >
                  Preparar desejo
                </button>
              )}
            </fieldset>
          ) : (
            <p className="muted">
              Nenhum status de buff executável está disponível. Carregue uma definição de efeito
              compatível para preparar outro desejo.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function abilityName(character: Character, id: string): string {
  return (
    character.nodeLibrary?.constructions.find(({ id: constructionId }) => constructionId === id)
      ?.graph.name ?? id
  );
}

function sacrificeLabel(
  sacrifice: WishSacrifice,
  character: Character,
  content: ContentCatalog,
): string {
  if (sacrifice.type === 'item') {
    return content.items.get(sacrifice.itemId)?.name ?? sacrifice.itemId;
  }
  if (sacrifice.type === 'ability') return abilityName(character, sacrifice.abilityId);
  return `memória “${sacrifice.memory}”`;
}

function formatInterval(intervalMs: number): string {
  const days = intervalMs / 86_400_000;
  return `${days} ${days === 1 ? 'dia' : 'dias'}`;
}

function formatDate(timestamp: number | undefined): string {
  if (timestamp === undefined) return 'aguardando configuração';
  return new Date(timestamp).toLocaleString();
}
