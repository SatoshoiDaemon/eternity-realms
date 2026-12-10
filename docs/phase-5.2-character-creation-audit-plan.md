# Fase 5.2 — Auditoria e plano do onboarding e criação de personagens

**Data:** 10/12/2026
**Base de código auditada:** integração de `fix/phase-3-android-stability@b636c6e` em `main` pela [PR #9](https://github.com/SatoshoiDaemon/eternity-realms/pull/9), merge commit `b6dda5c` (10/12/2026).
**Estado desta entrega:** Fase 4.1 consolidada em `main`; nenhuma implementação do onboarding foi iniciada.
**Delimitação:** esta fase entrega somente a experiência inicial e as escolhas visuais/de criação persistidas. Não entrega completude de raças, classes ou energias como sistemas de jogo.
**Convenção:** Fato = código ou fonte canônica; Inferência = conclusão técnica; Proposta = recomendação sujeita às aprovações listadas.

## 1. Parecer e estimativa revisada

**Fato.** A árvore consolidada fornece inicialização React/Capacitor, saves locais, registries, seleção racial e de gênero no formulário básico, sistemas energéticos existentes, UI reutilizável, composição procedural de cenas, SVG.js/Pixi/animejs e motor Tone.js com lifecycle. O fluxo ainda confirma o personagem de imediato e escolhe a primeira classe disponível; não há introdução, convite Sim/Não, draft por etapas ou avatar persistido. Existem 29 registros raciais, nenhum renderer de avatar de jogador e somente a classe provisória Andarilho em `content/core/classes.json`.

**Escopo definido pela solicitação.** Implementar startup e decisão de primeira abertura; música leve de piano; introdução narrativa animada; confirmação Sim/Não; seleção de todas as raças; personalização SVG própria por raça em apresentações masculinas e femininas; escolha das 14 classes iniciais canônicas e seus símbolos SVG aplicados visualmente; seleção energética conforme os contratos existentes; confirmação e persistência; transição animada à home.

**Fora da Fase 5.2.** Habilidades raciais ou de classe, combate/idle, balanceamento, evolução de classes, revisão integral de energia, progressão racial, reescrita dos sistemas de jogo e correções de gameplay sem relação direta com criação. Uma escolha de classe salva aqui não depende de habilidade funcional. A PR #9 consolidou os arquivos existentes da Fase 4.1 em `main`; suas pendências de mecânicas continuam independentes e não bloqueiam este trabalho.

**Estimativa-base revisada após auditar a árvore consolidada:** **24–38 horas-agente** acumuladas e **8–13 horas corridas**, com três frentes especializadas e um lead/integrador em paralelo. A redução vem do reaproveitamento confirmado do registry genérico de classes, persistência de classe/energia, seleção racial e de gênero, validadores energéticos e fundação visual/áudio já existentes. As receitas SVG próprias das raças e 14 símbolos continuam novos. Se WebAudio falhar no cold start Android e exigir adaptador nativo, reservar mais **2–4 horas-agente / 2–3 horas corridas**. Se composição híbrida de duas raças for aprovada, reservar **1–3 horas-agente / 1–2 horas corridas**. Às 17:02 BRT restam cerca de 6h58 até o fim de 10/12; a entrega integral hoje não cabe com segurança na faixa estimada sem reduzir escopo. A meta de data permanece; a estimativa não é uma promessa.

## 2. Fontes e evidências

### 2.1 Repositório e auditorias anteriores

- Instruções lidas anteriormente: `.agents/AGENTS.md` (694 linhas), além de `PRODUCT.md`, `DESIGN.md`, `README.md`, `docs/phase-4/content-matrix.md`, `docs/phase-4/content-inventory.csv` e `docs/phase-5.1.md`.
- Skills aplicadas na auditoria anterior: desenho de codebase, decomposição de plano, documentação/ADRs e avaliação visual/UX para Android. A skill Impeccable foi consultada; o CLI instalado não oferece o comando de auditoria descrito pela skill. Nesta consolidação passaram 1.964 testes em 97 arquivos, 209 testes focados, typecheck, ESLint, Prettier, changelog, build web, `assembleDebug` e `lintDebug`. O APK debug tem 16.102.913 bytes, SHA-256 `b7db8255102054b5099924b99bd8f083266b4ee464fc1b0358a57ec625fa13cc`.
- `content/core/races.json`: 29 raças. `content/core/classes.json`: apenas `wanderer` / Andarilho. `content/core/energies.json`: Mana, Aura e Sem Afinidade.
- A PR #6 (`db84bb9`) foi integrada a `fix/phase-3-android-stability`, cujo último checkpoint era `b636c6e`, não à `main`. A comparação mostrou 238 commits não-merge (239 contando `db84bb9`) à frente e 4 atrás. A PR #9 integrou a árvore e a documentação da Fase 4.1 em `main`, com merge commit `b6dda5c`, preservando Fase 5.1 e resolvendo sete conflitos de conteúdo/código. O closeout da Fase 4.1 declara a fase incompleta como conjunto de mecânicas; integrar seus arquivos não muda esse status nem transfere suas pendências para 5.2.
- Nos sete conflitos, `GameApp` conserva os módulos audiovisuais/métricas da `main` e combina os painéis/estado racial da Fase 4.1; registry/schema passam a carregar idiomas, visuais, cues e validações raciais/de status; os testes de ambas as linhas são preservados. O changelog une as categorias e moveu notas que estavam incorretamente no campo raiz `fixed` para `changes.fixed`. O lockfile da `main` foi mantido: `sql.js` está fixado em 1.11.0 porque o loader pré-compilado de `jeep-sqlite` exige o ABI dessa versão; a faixa 1.16 da outra árvore é incompatível.
- A Fase 4.1 já fornece sistemas raciais e energéticos, conteúdo declarativo, progressão/persistência e UI associada. A Fase 5.2 os consome, sem reimplementá-los ou completá-los. `ClassSchema`, `ClassDefinition`, o mapa de classes, `classId`, escolha racial, identidade de gênero e dados energéticos persistidos também existem.
- `docs/phase-4/content-inventory.csv` é auditoria de 26/11 e inclui status mecânicos; esses status não constituem trabalho desta fase. `docs/phase-5.1.md` contém validação AVD da fundação visual/áudio, mas não valida avatar, editor ou piano de abertura.
- Não há avatar de jogador na `main`: `src/visual/sprite-atlas.ts` gera figuras pequenas genéricas para NPCs; `src/visual/SceneViewport.tsx` compõe cenário e não resolve anatomia de personagem.

### 2.2 Notion canônico

| Fonte consultada                                                                                                     | Uso nesta revisão                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Universo e lore](https://app.notion.com/p/41240b2cc88781c5bdf0e3253f953d0e) — atualizado em 08/11                   | Identidade narrativa e pistas visuais das raças; texto da introdução sem protagonista canônico.                                                                            |
| [Classes e evoluções](https://app.notion.com/p/41d40b2cc8878129b545e47587c3169f) — atualizado em 10/12               | Seção “Classes iniciais — referência original do RP (09/12/2026)”: catálogo e descrições canônicas das 14 escolhas. A seção de mecânicas/evoluções não entra neste escopo. |
| [Sistemas originais do RP](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289) — atualizado em 29/11          | Regras de seleção racial/energética que o onboarding precisa consumir.                                                                                                     |
| [Jogo Idle e arquitetura](https://app.notion.com/p/41240b2cc8878106b2a3f521cf3a50ee) — atualizado em 19/11           | Offline-first, mod-first e persistência; não é autorização para implementar classes em combate nesta fase.                                                                 |
| [Registro de decisões e pendências](https://app.notion.com/p/41240b2cc8878147954be337cb296161) — atualizado em 09/12 | Seleção livre de raças e decisões vigentes; referência para não inventar raridades/desbloqueios.                                                                           |

A documentação e o repositório mais recentes apontam para a identidade Golden Frontier + Sigilo das Rotas, pixel art geométrica e composição local. A abertura deve usar essa direção. Toda informação abaixo distingue o que está documentado do que precisa de aprovação visual.

## 3. Diagnóstico focado no onboarding

### 3.1 Inicialização, fluxo e save

- `src/main.tsx` monta o app; `src/app/GameApp.tsx` coordena restauração de perfis/SQLite, telas e criação. A restauração precisa terminar antes de decidir entre onboarding e home.
- Save com personagem abre a home; sem personagem, o formulário atual já oferece escolha de raça e identidade de gênero e pede nome. `createCharacterAction` salva imediatamente, ainda sem draft ou confirmação final, e usa a primeira classe do registry (`wanderer`).
- Não existe tela de lore, pergunta “Vamos criar seu personagem?”, saída em “Não”, rascunho de criação, confirmação final ou retorno animado.
- O modelo em `src/domain/types.ts` já persiste `raceId`, `classId`, identidade de gênero e caminho/afinidades energéticas, mas não aparência. `src/domain/model.ts` cria personagem sem retrato. A home e a ficha não reutilizam um avatar.
- O save é local e versionado; perfis também têm snapshot local. Manter dados desconhecidos, carregar personagens legados e só confirmar o novo personagem depois de validar o resumo.
- `Andarilho` é opção provisória no registry, não classe inicial canônica. Removê-lo da lista de novas criações; manter IDs/saves antigos renderizáveis, sem conversão automática.

### 3.2 Renderer, SVG, animação e Android

- Dependências instaladas incluem `@svgdotjs/svg.js`, `@thi.ng/geom`, `@thi.ng/random`, `animejs`, `chroma-js`, `pixi.js`, `tone` e SVGO. Há primitivas e composição procedurais para cenário, não rigs completos de avatar.
- A stack suporta composição SVG offline e animação de interface. `SceneViewport` usa Pixi/WebGL com fallback Canvas 2D. Ainda é necessário criar o contrato de partes, receitas raciais, pontos de ancoragem, cache e componente de retrato.
- Duas apresentações visuais não implicam duplicar todos os desenhos: partes compatíveis podem ser compartilhadas, preservando silhueta/proporções e componentes identitários exclusivos de cada raça. O renderer não pode ser uma base humana recolorida com acessório.
- Para Android, montar somente a prévia ativa, descartar DOM/instâncias fora da tela, cachear resultado por aparência, pausar animações invisíveis e medir trocas de raça/memória no fluxo real. Não há medição anterior do avatar porque ainda não existe.
- A validação da Fase 5.1 é de cenas, não do editor. O SDK está em `/home/cyberbot/Android/Sdk` e o JDK 21 em `/home/cyberbot/tools/jdk-21`; o APK compila com esses caminhos configurados. `adb devices` não encontrou dispositivo conectado, então esta revisão não fez instalação nem smoke test físico.

### 3.3 Registries de raça e visuais

**Estado do código:** todas as 29 raças canônicas têm registro selecionável no conteúdo-base, mas nenhuma tem asset próprio de avatar na árvore consolidada. Decisões do Notion não indicam bloqueio por raridade. A apresentação visual deve refletir a fonte; itens marcados como indefinidos são pontos de aprovação, não licença para declarar convenção externa como cânone.

**Regra de seleção confirmada para o jogo idle:** todas as raças Comuns, Especiais e Únicas são selecionáveis livremente desde o acesso à escolha racial, sem gate de raridade/obtenção. A limitação administrativa de Darkins e a exigência de Sombra com um Necromante pertencem ao contexto de RP e não viram restrições do picker idle.

| Raça (registry)  | Identidade visual/documentação canônica relevante ao avatar                                                          | Trabalho visual desta fase                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Humano           | Anatomia humana; aprendizado, adaptação e tenacidade.                                                                | Base humana com duas apresentações e controles de face, cabelo, torso e paleta.                         |
| Demônio          | Sete corações; matéria pode formar partes, asas ou garras.                                                           | Silhueta/material moldável e marca visível na superfície escolhida.                                     |
| Fantasma         | Entidade etérea/espiritual, com âncora espiritual.                                                                   | Silhueta translúcida e âncora representada sem depender de pele sólida.                                 |
| Dragonborn       | Descendência dracônica, escamas e asas; não confundir com Dragão.                                                    | Anatomia própria, escamas/asas e marca compatível.                                                      |
| Anão             | Altura canônica até 1,4 m; povo de forja/mineração.                                                                  | Proporções/escala próprias, não apenas redução do humano.                                               |
| Oni              | Humano amaldiçoado e predador noturno. Chifres e cor de pele não estão fixados como universais.                      | Base identitária própria; detalhes não definidos requerem aprovação.                                    |
| Boneco           | Autômato mágico de tecido/madeira, com partes independentes.                                                         | Partes, juntas e superfícies materiais próprias.                                                        |
| Fada             | Forma minúscula até 4 cm ou forma humana até 1,65 m; ligada à natureza.                                              | Escalas/silhuetas distintas e preview com zoom; não reduzir tudo a humano miniatura.                    |
| Gigante          | Altura mínima de 5 m, podendo ultrapassar 10 m.                                                                      | Anatomia e proporções próprias, preview enquadrado sem perder escala.                                   |
| Tritão           | Povo aquático; a fonte não fixa todos os detalhes anatômicos.                                                        | Base aquática; brânquias, nadadeiras/cauda e variantes precisam de aprovação.                           |
| Anjo             | Ser celestial, com Halo; asas não estão confirmadas como universais.                                                 | Silhueta própria e Halo; asas só se aprovadas como escolha visual.                                      |
| Feral            | Humanoides animais de morfologia diversa; perfil animal é configurado pelo jogador.                                  | Receita composta por perfil animal canônico a definir; não inventar uma lista fechada.                  |
| Warforged        | Máquina/android; materiais citados: Prata, Ferro, Bronze e Ouro.                                                     | Rig mecânico e paleta/material selecionável.                                                            |
| Slime            | Gel amorfo, pode assumir forma de objeto ou humana observada; sem sexo biológico definido.                           | Forma gelatinosa própria; apresentações visuais preservam sua natureza amorfa.                          |
| Elfo             | Povo longevo, associado à Luz/Natureza e armas refinadas; orelhas pontudas não confirmadas no texto consultado.      | Anatomia própria; detalhes convencionais não entram sem aprovação.                                      |
| Vampiro          | Predador noturno dependente de sangue; a fonte cita formas de morcego, lobo gigante, névoa e demoníaca.              | Base reconhecível; selecionar forma inicial apenas se autor aprovar que isso pertence à criação.        |
| Arma Inteligente | Objeto animado com personalidade e vínculo/dependência de portador.                                                  | Asset principal de objeto; apresentação do portador e do vínculo precisa de aprovação de escopo visual. |
| Yordle           | Ser de Bandobosque/Bandópolis, com espaço/gravidade/lógica não convencionais; tamanho exato não indicado.            | Silhueta própria pequena/polimórfica sem fixar altura não documentada.                                  |
| Elemental        | Entidade de energia natural ligada a elemento e habitat.                                                             | Silhueta, cor e âncora derivadas da escolha elemental que a fonte permite.                              |
| Mutante          | Humano alterado geneticamente/alquimicamente; fenótipo não detalhado.                                                | Receita anatômica depende de limites visuais aprovados.                                                 |
| Besta            | Monstro ligado a emoções negativas e energia, predador/caçador; forma específica não detalhada.                      | Silhueta bestial própria depende de direção aprovada.                                                   |
| Kitsune          | Raposa em forma humanoide, mantendo orelhas e caudas.                                                                | Formas vulpina/humanoide próprias; quantidade inicial de caudas conforme regra canônica aplicável.      |
| Dragão           | Dragão primordial ligado à pedra animada pela Mana planetária; anatomia de avatar não detalhada na fonte consultada. | Silhueta dracônica própria; definir forma/locomoção antes do asset final.                               |
| Kong             | Descendência de Sun Wukong; sabedoria e agilidade documentadas, anatomia detalhada não.                              | Desenho de criatura com forma específica sujeito à aprovação, sem assumir símio como cânone.            |
| Sombra           | Ser artificial criado por necromante que conserva aspectos da vida anterior.                                         | Forma artificial com traços configuráveis da vida anterior; marca adaptada à superfície.                |
| Nephalem         | Híbrido Anjo/Demônio; quatro asas são parte da identidade documentada.                                               | Anatomia híbrida própria e quatro asas.                                                                 |
| Semi-Deus        | Icor dourado e coroa de Húbris; forma corporal não completamente especificada.                                       | Base própria com Icor/coroa; proporções precisam de aprovação visual.                                   |
| Aspecto          | Hospedeiro Ascendente e manifestação de conceito divino.                                                             | Camada de hospedeiro + manifestação; forma do conceito é escolha a definir.                             |
| Darkin           | Deus guerreiro aprisionado em arma que assume corpo de portador e molda sangue/carne.                                | Composição de arma + corpo do hospedeiro; forma e sobreposição precisam de aprovação visual.            |

**Regra de seleção:** os Sistemas do RP registram até duas raças iniciais e uma terceira mais tarde. Uma decisão posterior limita a uma raça o personagem de RP em contexto especial; ela não esclarece se substitui a regra geral usada pelo jogo idle. A decisão idle mais recente libera todas as raças sem bloqueio de raridade. Recomendo seguir a regra geral de até duas, mas o texto do fluxo pedido está no singular. A composição visual de uma personagem com duas raças também não está documentada. A fonte restringe Sombras adicionais a um contexto de roleplay com Necromante; essa restrição não será copiada para o criador idle, cuja decisão de seleção é livre. Cardinalidade e representação visual precisam de aprovação antes do schema; ver seção 9.

### 3.4 Classes iniciais canônicas para apresentação

A página de classes atualizada em 10/12 fornece estas 14 descrições originais. A descrição é conteúdo de apresentação; efeitos, habilidades e evoluções não fazem parte do contrato do onboarding.

| Classe          | Descrição canônica do Notion                                                                                                          | Estado em `main` / entrega da Fase 5.2                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Espadachim      | Mestres da lâmina, corte e deflexão, focados em duelos.                                                                               | Sem registro; criar entrada selecionável e símbolo SVG único. |
| Guerreiro       | Mercenários, lutadores marciais e guardas versáteis, com espadas, escudos, machados e armaduras; persistência e golpes ferozes.       | Sem registro; entrada e símbolo único.                        |
| Cavaleiro       | Linha de frente, guardiões de fortalezas e cidades, infantaria com armas pesadas de duas mãos ou arma e escudo; pilares dos impérios. | Sem registro; entrada e símbolo único.                        |
| Lanceiro        | Combatentes de armas de haste (alabardas, lanças, bastões, foices longas), montaria, defesa e arremesso.                              | Sem registro; entrada e símbolo único.                        |
| Arqueiro        | Originado dos caçadores, especialista em arcos e bestas, curta/média distância, cadência e mobilidade.                                | Sem registro; entrada e símbolo único.                        |
| Pistoleiro      | Especialista em armas curtas, sobretudo pistolas, duelos rápidos, reação e movimentação.                                              | Sem registro; entrada e símbolo único.                        |
| Atirador        | Mestre de combate a longa distância, adapta táticas de tiro a qualquer alvo.                                                          | Sem registro; entrada e símbolo único.                        |
| Artista Marcial | Lutadores movidos pelo fascínio pela luta, inovação, domínio técnico, força, destreza, disciplina e foco; dojos, escolas e mestres.   | Sem registro; entrada e símbolo único.                        |
| Monge           | Mistura artes marciais e energias, disciplina e foco, sem armaduras pesadas.                                                          | Sem registro; entrada e símbolo único.                        |
| Lutador         | Pugilistas de desgaste, insistência e jogo sujo, encontrados em gangues e arenas clandestinas.                                        | Sem registro; entrada e símbolo único.                        |
| Mago            | Estudantes da magia por conhecimento e prática, responsáveis por avanços acadêmicos e pesquisas sobre energias.                       | Sem registro; entrada e símbolo único.                        |
| Feiticeiro      | Prodígios cujo poder vem do talento, ancestral, dádiva ou linhagem sanguínea.                                                         | Sem registro; entrada e símbolo único.                        |
| Bruxa           | Poder fornecido por Patrono; tradição alquímica criada junto aos magos. Nome feminino pela predominância de mulheres.                 | Sem registro; entrada e símbolo único.                        |
| Assassino       | Especialista na morte, dano explosivo e desaparecimento; oportunista que estuda o alvo.                                               | Sem registro; entrada e símbolo único.                        |

O registry genérico de classes e seu schema já existem; `classes.json` contém apenas Andarilho. Acrescentar as 14 definições canônicas e metadados de apresentação/símbolo reutilizando esse contrato. O Andarilho deixa de ser opção para novas criações e pode ser mantido para saves legados. Metadados opcionais/extensíveis não carregam mecânicas e não tornam a UI de criação dependente delas.

### 3.5 Energia — auditoria limitada ao passo de criação

Não é objetivo reavaliar Mana, Aura, combate ou progressão. Para o criador, o fato necessário é: os validadores existentes em `src/domain/mana-affinities.ts` validam IDs, unicidade, limite de até quatro afinidades Mana e ao menos uma ao selar Mana; a escolha de caminho é persistente. Notion diferencia Mana e Aura, e descreve Sem Afinidade como condição, não uma terceira energia equivalente.

**Plano de consumo:** o passo energético usa `energies`, `selectEnergyPath`, `selectManaAffinities` e demais contratos existentes, sem criar afinidades/desbloqueios/restrições. Exibe caminhos/afinidades já registrados. A escolha já é persistida em `character.energy`; qualquer alteração de domínio fica restrita à validação e serialização de campos estritamente necessários ao onboarding. Não revisar o sistema energético completo.

## 4. Experiência e arquitetura propostas

### 4.1 Fluxo do jogador

1. Abrir app; restaurar perfis e saves antes de escolher a rota.
2. Primeira abertura sem personagem: intro narrativa animada e piano procedural leve, totalmente local.
3. Pergunta “Vamos criar seu personagem?” — Sim abre o editor; Não encerra o app Android. Na próxima abertura, reapresentar a pergunta.
4. Menu lateral deslizável lista todas as raças disponíveis, sem raridade ou desbloqueio; prévia central mostra a receita visual da raça selecionada.
5. Personalização visual da anatomia, partes e cores com apresentações masculina e feminina conforme decisões aprovadas; opções raciais disponíveis vêm do registry/cânone.
6. Seleção de uma das 14 classes com nome/descrição canônica; símbolo individual aparece no avatar como marca, gravação, selo ou superfície compatível com a anatomia aprovada.
7. Seleção energética validada pelas regras existentes.
8. Nome e resumo final; confirmar valida o rascunho e grava personagem/visual/escolhas uma vez.
9. Transição animada para a home com o mesmo avatar composto. Save existente abre a home sem repetir onboarding.

O “Não” não cria save de personagem nem marca um fluxo concluído; conserva somente o estado mínimo para retornar à pergunta na abertura seguinte. A intro pode ser vista antes da pergunta na primeira sessão; depois de recusá-la, a próxima abertura retorna diretamente à pergunta como solicitado.

### 4.2 Contratos mínimos e compatibilidade

- `RaceVisualDefinition`: `raceId`, versão, silhueta/partes, apresentações, paleta e opções de personalização, camadas SVG e âncoras de marca/roupa. Receitas locais e de mods passam pela mesma validação.
- `ClassDefinition` existente: reutilizar `id`, `name`, `description` e extensões toleradas pelo schema atual; acrescentar apenas os metadados mínimos de apresentação/símbolo e seleção inicial. Sem habilidade, efeito, custo, trigger ou dependência de combate no contrato necessário à criação.
- `ClassSymbolDefinition`: ID único, SVG local otimizado, `viewBox` e regras de ancoragem/superfície por anatomia. 14 símbolos distintos; não derivar um ícone genérico por recoloração.
- `CharacterAppearance`: versão, IDs de partes/opções, apresentação visual, cores e seed estável quando houver variação procedural. Guardar IDs, não SVG duplicado por personagem.
- `CharacterCreationDraft`: estado temporário navegável entre etapas. Só vira personagem/snapshot definitivo ao confirmar.
- Persistência: reusar `classId`, identidade de gênero e energia existente; acrescentar `appearance` e, se aprovado, `raceIds` versionado. Preservar `raceId` singular de saves antigos e `classId: wanderer`; o novo fluxo não deve escolher classe silenciosamente.
- Mods podem fornecer visuais e opções no mesmo schema, offline. SVG inválido gera diagnóstico e fallback que não corrompe save. Limitar tamanho/complexidade de paths para evitar travamentos.

### 4.3 Áudio e introdução

- `src/visual/audio-engine.ts` usa Tone.js lazy; sintetiza atualmente ambiente simples, inicia após gesto e já trata parte do ciclo de pausa/retomada. Não há piano ou início a frio garantido.
- Reaproveitar Tone/lifecycle com síntese polifônica leve, envelopes suaves, frase repetível, fades e cues de UI; sem samples/requisições externas. O fluxo Android deve testar cold start sem gesto. Se WebAudio for bloqueado no aparelho, usar adaptador Android local de áudio procedural/PCM dentro da mesma entrega.
- O navegador de desktop pode impor gesto. A exigência de música ao abrir deve ser validada no APK Android, sem um botão silencioso como substituição.
- A introdução combina texto curto canônico e cenas em movimento: surgimento de Kha e Kho, Mana/Aura e panorama dos povos/territórios documentados. Não cria protagonista, campanha, destino ou trilha de progressão. Animação pode ser pulada/reduzida; controles e música respeitam preferências/lifecycle.

## 5. Matriz de assets necessária

| Asset/sistema      | Quantidade e critério de conclusão                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Visuais raciais    | 29 receitas/identidades SVG próprias; anatomia e silhueta distinguíveis. Primitivas comuns apenas onde anatomias forem compatíveis.                                              |
| Apresentações      | Masculina e feminina para cada raça, implementadas como configuração visual sem alegar sexo biológico para formas que não o definem. Partes são compartilhadas quando coerentes. |
| Opções visuais     | Cabelo, face, olhos/expressão, torso, cores e peculiaridades que a fonte/decisão do responsável permitir. Sem catálogo inventado.                                                |
| Símbolos de classe | 14 SVGs originais, IDs únicos, otimização local e âncora/materialização por família anatômica.                                                                                   |
| Intro              | Cenas procedurais/animadas em identidade Golden Frontier + Sigilo das Rotas, textos de lore canônica.                                                                            |
| Música             | Sequência instrumental de piano procedural offline, loop/fades/lifecycle Android e cues de interação.                                                                            |

Não são 58 ilustrações manuais monolíticas. A unidade de trabalho é: ferramenta de composição compartilhada + duas configurações de apresentação + receita e partes distintivas de cada raça. Revisão visual humana confirma que cada raça mantém identidade própria e que símbolos têm leitura adequada.

## 6. Arquivos e módulos afetados

**Criar ou expandir**

- `src/app/OnboardingFlow.tsx` e `src/app/CharacterCreation.tsx`: intro/convite, etapas, draft, confirmação.
- `src/visual/character-composer.ts` e `src/visual/CharacterPortrait.tsx`: compositor/cache e retrato reutilizável.
- `src/content/character-visual-schema.ts` ou extensão equivalente dos schemas e catálogo visual existentes.
- Receitas/anatomias SVG por raça e 14 SVGs individuais de classe, usando carregamento local e extensões mod-first.
- Adaptador Android de áudio apenas se o teste cold start comprovar necessário para a música no lançamento.

**Modificar**

- `src/app/GameApp.tsx`: gate pós-restauração, fluxo, saída Android em “Não”, confirmação e transição para home.
- `src/app/i18n.ts`, `src/app/game-app.css`, controles existentes: textos, navegação, responsividade, acessibilidade/toque.
- `content/core/classes.json`: adicionar as 14 definições canônicas ao registry existente; manter `wanderer` resolvível em saves antigos e fora das novas escolhas.
- `src/content/schema.ts`, `src/content/registry.ts`: reutilizar os mapas de classe/visual/audio já carregados; alterar somente se os metadados mínimos de símbolo ou receita exigirem validação.
- `src/domain/types.ts`, `src/domain/model.ts` e `src/persistence/save-format.ts`: acrescentar aparência do avatar e migração mínima; reutilizar `classId`, raça, gênero e energia já persistidos.
- `src/visual/audio-engine.ts` e config Android somente para piano/lifecycle/autoplay do onboarding.

**Explicitamente fora dos arquivos de combate:** `src/combat/player-actor.ts`, `tag-registry`, efeitos e simulador não recebem implementação de classe/raça nesta fase.

## 7. Frentes, paralelização e caminho crítico

Quatro participantes simultâneos: lead/integrador e três agentes. Contratos de IDs, esquema de aparência, ancoragem e escolha racial são congelados primeiro; depois as frentes escrevem em arquivos/conteúdos com owners separados.

| Participante                      | Entrega                                                                                                                                                                                   | Esforço acumulado estimado |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------: |
| Agente A — composição visual      | Reutilizar primitivas existentes, criar compositor/cache de avatar e receitas próprias para 29 raças nas duas apresentações; geometria compartilhada somente entre anatomias compatíveis. |              9–13 h-agente |
| Agente B — classes e símbolos     | Acrescentar descrições canônicas das 14 classes ao registry existente; criar 14 símbolos SVG individuais e conectá-los às âncoras do compositor. Não implementa mecânicas.                |               3–5 h-agente |
| Agente C — fluxo, escolhas e save | Wizard, menu lateral sobre seletor racial existente, draft visual, seleção energética via funções atuais, confirmação e migração apenas da aparência.                                     |               4–6 h-agente |
| Lead — startup, narrativa e áudio | Gate pós-restauração, convite Sim/Não/fechamento Android, narrativa usando cenas existentes, piano/Tone, teste de cold start e integração.                                                |               4–6 h-agente |
| Integração compartilhada          | Revisão dos contratos, testes do onboarding, build/APK e ciclo Git.                                                                                                                       |               3–5 h-agente |
| Contrato e freeze das decisões    | IDs, pontos de ancoragem, representação visual e validação das fontes canônicas.                                                                                                          |               1–3 h-agente |
| **Total acumulado**               | Soma do trabalho, sem confundir com duração de calendário.                                                                                                                                |         **24–38 h-agente** |

Contingências fora da faixa-base: adaptador nativo se Tone/WebAudio falhar no cold start Android (**+2–5 h-agente**); composição visual para duas raças, se aprovada (**+1–3 h-agente**). O teste do áudio começa cedo, não fica para a validação final.

### Dependências e duração corrida

1. **Decisões visuais e freeze dos contratos: 0,5–1 h.** Resolve raça(s) inicial(is), apresentações para anatomias não sexuadas e direção das anatomias não detalhadas. Classes/energia usam os conteúdos canônicos e contratos já indicados.
2. **Execução paralela: 5–8 h.** Visual, símbolos, fluxo/save e introdução/áudio avançam ao mesmo tempo; o maior caminho tende a ser receitas visuais ou persistência/UI.
3. **Integração: 1–2,5 h.** Conecta renderizador, etapa de classe/energia e confirmação; resolve incompatibilidades em IDs/âncoras.
4. **Validação e release: 2–3 h.** Testes de onboarding, typecheck/build, APK instalável e smoke test Android/Git.

**Tempo corrido estimado:** 8–13 horas-base; até 16 horas se forem necessários adaptador Android e composição visual para duas raças. A paralelização reduz o caminho porque os 14 símbolos/conteúdos não dependem de habilidades, e visual, fluxo e áudio têm frentes separáveis. O caminho sequencial é: decisões que alteram o modelo visual/racial → contrato comum → integração → validação e APK. O teste de cold start começa cedo, em paralelo; se falhar, a trilha Android começa imediatamente. A Fase 4.1 já está integrada nesta base e não deve ser reimplementada. A estimativa supõe três frentes especializadas e lead simultâneos; sem essa concorrência, o tempo corrido aumenta e não equivale à soma das horas-agente.

**Viabilidade de hoje:** às 17:02 BRT, restam ~6h58 e a faixa-base começa em 8h. A entrega integral hoje não é uma previsão confiável sem início imediato, concorrência real de três frentes mais lead e decisões humanas logo no início. Aprovações ou disponibilidade Android tardias ampliam o prazo; nenhum critério será removido. O APK pode ser montado, mas o requisito de áudio a frio precisa de aparelho/ambiente acessível.

## 8. Testes e critérios de aceitação da futura implementação

Os testes cobrem apenas o onboarding e os contratos tocados por ele; não auditam nem validam combate, balanceamento ou sistemas energéticos em geral.

1. Inicialização com save antigo, perfil recuperado, save vazio e personagem novo. Nenhum perfil válido é confundido com primeira abertura.
2. Primeira abertura apresenta introdução e convite; “Sim” cria draft; “Não” encerra Android; reabertura volta à pergunta; personagem existente abre home.
3. Todas as 29 raças aparecem sem locks/raridades. Seleção, personalização e voltar entre etapas mantêm draft e prévia.
4. Cada raça renderiza identidade própria nas apresentações masculinas/femininas, dentro das definições aprovadas; a marca SVG de cada classe ancora sem recorte/materialização ilegível.
5. Registry tem exatamente as 14 classes iniciais selecionáveis, nomes e descrições canônicas; cada uma tem símbolo SVG único. Andarilho não está disponível em novas criações e saves antigos continuam legíveis.
6. Energia chama os validadores existentes; IDs, limites, exclusividade e persistência correspondem às opções atuais. Não cria afinidade ou desbloqueio novo.
7. Confirmar grava uma vez aparência, raça(s), classe e escolhas energéticas; fechar/reabrir restaura o mesmo avatar/seleções. Migração mantém campos desconhecidos e personagem sem appearance.
8. Intro, SVG e áudio funcionam offline; teste de cold start, pausa/resume, fade e preferências no Android.
9. UI responsiva em telas pequenas, safe areas, teclado e botões táteis; swipe também possui controles alternativos; animações não tornam preview/menu lento.
10. Typecheck/build e testes focados passam; APK instalável disponível; smoke test do fluxo/áudio e ciclo Git concluídos.

## 9. Aprovações de design necessárias antes de congelar o trabalho

| Decisão pendente                                                                                                                                                                                                                                         | Recomendação baseada nas fontes                                                                                                                                                                     | Impacto objetivo                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Quantidade e representação visual das raças iniciais**: Sistemas gerais dizem até duas; decisão posterior de RP especial diz uma; a experiência solicitada usa o singular; a regra idle permite livremente as 29 raças, mas não resolve cardinalidade. | Recomendo até duas, conforme a regra geral de criação. Confirmar se o avatar combina ambas ou se a segunda raça é somente uma escolha persistida nesta etapa.                                       | Determina `raceId`/`raceIds`, composição visual e migração. A limitação RP da Sombra/Invocador não será aplicada ao criador idle.                                            |
| **Apresentações masculina/feminina para formas não sexuadas/não humanoides** (Slime, Fantasma, Elemental, Arma Inteligente etc.).                                                                                                                        | Tratar como apresentações visuais que preservam a natureza da espécie; não declarar sexo biológico nem humanizar obrigatoriamente.                                                                  | Define se personalização se aplica a silhueta, ornamentos, proporções ou forma alternativa em cada rig.                                                                      |
| **Anatomias e marcas onde o cânone não especifica forma** (por exemplo, Tritão, Oni, Elfo, Besta, Mutante, Kong, Dragão, Aspecto e Darkin; marcas em objeto/gel/energia).                                                                                | Aprovar as propostas visuais de baixa inferência apresentadas no inventário como interpretação artística do jogo, não como fato canônico; revisar uma prancha de silhuetas antes de fechar os SVGs. | Sem isso não se pode afirmar que todas as identidades visuais representam a intenção do autor. As receitas com anatomia definida podem avançar enquanto essas são revisadas. |

**Decisões já determinadas pelo pedido e pelas fontes:** oferecer 14 classes e substituir Andarilho para novas criações; permitir raças sem raridade; preservar as escolhas atuais de energia; tocar música leve e local na abertura; não exigir habilidades funcionais para salvar uma classe. Não há aprovação de mecânicas de classe/race/combate a solicitar nesta fase.

## 10. Parecer final

- **Já pronto:** bootstrap e lifecycle do app, saves/perfis offline, 29 IDs raciais, regras/validadores energéticos existentes, UI base, composição procedimental de cenário, dependências SVG/animação/Tone e identidade visual recente.
- **Corrigir no escopo:** esperar restauração antes de iniciar; retirar defaults silenciosos da criação; resolver apenas a representação de Sem Afinidade na tela; preservar saves e mover confirmação para o fim; incluir retrato na home.
- **Criar no escopo:** onboarding narrativo/audio, Sim/Não, editor visual com 29 identidades e duas apresentações, registry e símbolos das 14 classes, seleção energética existente, persistência de aparência/escolhas e transição à home.
- **Decisão humana:** cardinalidade de raças iniciais; semântica das apresentações nas anatomias não sexuadas; interpretações visuais das anatomias e marcas não determinadas pelas fontes.
- **Execução paralela:** receitas SVG, classes/símbolos, fluxo/dados e intro/áudio após contrato. Integração, validação, APK e Git são etapas subsequentes.
- **Separado da Fase 5.2:** conclusão das pendências da Fase 4.1, mecânicas adicionais de raças/classes, combate, balanceamento, evolução e revisão global de energia. Os módulos já integrados serão consumidos, sem serem refeitos.

**Status:** plano corrigido ao escopo e à árvore consolidada; onboarding ainda não começou. Depois de aprovada a avaliação e fechadas as decisões da seção 9, a implementação pode usar os contratos existentes sem retomar a implementação da Fase 4.1.
