# Fase 4.1 — encerramento documental

- **Snapshot:** 09/12/2026
- **Commit de conteúdo:** [`ccf5f41`](https://github.com/SatoshoiDaemon/eternity-realms/commit/ccf5f4101f86976f4d7302c246fd986920db4726)
- **Branch:** `feat/phase-4.1-universal-races-energies`
- **PR de implementação:** [#6](https://github.com/SatoshoiDaemon/eternity-realms/pull/6), integrado em `fix/phase-3-android-stability` pelo merge `db84bb9`.

## Decisão de fechamento

Este documento encerra o checkpoint de trabalho da Fase 4.1 e registra o estado revisável do código, conteúdo, testes e builds. **Não declara a Fase 4.1 integralmente implementada.** Os critérios originais — todos os 42 status, todas as características das 29 raças, os três caminhos energéticos e Prodígios plenamente integrados, obteníveis, apresentados na interface e validados — continuam sendo o padrão de conclusão.

As pendências listadas abaixo continuam identificadas como dívida da Fase 4.1. Este fechamento não as transfere para as fases 4.2, 4.3 ou 4.4.

## Retrato do conteúdo

O inventário rastreável [`content-inventory.csv`](./content-inventory.csv) contém **981 registros em 10 colunas**. O número mede registros catalogados, não mecânicas concluídas.

| Área            | Conteúdo registrado                                                                                                          | Estado no snapshot                                                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Motor universal | 42 status canônicos documentados; 73 declarações no registry de efeitos (55 `core`, 16 `race`, 1 `focused-work`, 1 `energy`) | A engine compartilhada interpreta operações declarativas em combate; a auditoria integral de composições e integrações permanece aberta.                                                                                     |
| Raças           | 29 fichas oficiais                                                                                                           | O CSV classifica 26 como parciais; Fantasma consta como completo, Gigante como integralmente implementado e Nephalem como mecânica completa. Essas classificações não substituem a auditoria cruzada de integrações e saves. |
| Energias        | 3 caminhos: Mana, Aura e Sem Afinidade                                                                                       | Todos têm mecânicas executáveis, mas a matriz de conteúdo os mantém parciais.                                                                                                                                                |
| Mana            | 7 afinidades, 18 combinações e 21 evoluções registradas                                                                      | Seleção/selo, Espírito, nós e técnicas automáticas por requisito funcionam; a cobertura técnica por técnica e a obtenção de todo o catálogo ainda precisam de auditoria.                                                     |
| Aura            | Chi, 5 reinos, Ego e Superego                                                                                                | Cultivo, progressão e benefícios estão parcialmente executáveis; técnicas, integrações e interações restantes não estão fechadas.                                                                                            |
| Sem Afinidade   | Forma Incompleta e Restrição Celestial                                                                                       | Ambas são alcançáveis; o estágio da Restrição Celestial abre no nível 100. O conjunto completo de interações e traços permanece parcial.                                                                                     |
| Prodígios       | Arquétipos e benefícios declarados                                                                                           | Há efeitos utilizáveis em partes da progressão; requisitos e interações de todos os sistemas não foram auditados como completos.                                                                                             |

## Implementações presentes

- **Conteúdo declarativo:** registries JSON, schemas, IDs estáveis e validação são usados para status, tags, operações, raças, energias e ações automáticas. A implementação oficial reaproveita os mesmos contratos extensíveis destinados a conteúdo externo.
- **Motor de combate:** há um interpretador compartilhado para gatilhos, condições e operações de status; seleção automática de ações e alvos; modificadores de dano e atributos; mitigação; recursos; eventos ambientais; transformações e algumas formas de controle/invocação. Os sistemas documentados não foram convertidos em motores isolados por raça.
- **Efeitos:** o runtime processa propriedades como Potência, Duração, acúmulo, expiração e interações declaradas. Imunidade, resistência, remoção e substituição passam pelos pontos comuns do combate quando declarados. Ter registro ou suporte de operação não comprova que todas as 42 fichas e todas as combinações possíveis estejam fechadas.
- **Raças:** todas as 29 estão registradas e selecionáveis. Há características com efeitos reais no combate automático e em atividades — por exemplo, fome e regeneração, imunidades, estados reativos, seleção de alvo, transformações, requisitos de travessia e necessidades raciais. A execução de cada traço está descrita por registro na matriz; várias fichas continuam parciais.
- **Energia:** seleção persistente de caminho, restrição de fontes incompatíveis, reservas, requisitos, atributos e benefícios alcançam o ator de combate e a ficha. Mana tem afinidades, combinações e técnicas automáticas; Aura tem cultivo por Chi, reinos e Ego/Superego; Sem Afinidade tem Forma Incompleta e Restrição Celestial obtíveis.
- **Interface:** a ficha apresenta traços raciais, status, transformações e escolhas relevantes. O painel energético mostra progressão e benefícios de Mana, Aura, Sem Afinidade e Prodígios. A interface existe para os fluxos implementados, mas ainda não cobre de forma integral todas as condições, interações e pendências de cada ficha.
- **Integração e persistência:** as mecânicas cobertas pelos testes percorrem o combate comum, expedições, fila de atividades, reconciliação offline e save local. Foram adicionados campos opcionais com round-trip e compatibilidade testada para saves antigos em áreas específicas; isso não equivale a validar toda combinação de dados históricos e sistemas novos.
- **Android/offline:** o projeto continua sem serviço proprietário obrigatório durante o jogo. Gradle 8.14.3 gera APK debug localmente e nos workflows do GitHub.

Os exemplos e decisões de adaptação estão detalhados em [`implementation-decisions.md`](./implementation-decisions.md); checkpoints e pendências por registro permanecem em [`content-matrix.md`](./content-matrix.md) e no CSV.

## Pendências que mantêm a fase incompleta

### Motor universal e os 42 status

- Fazer a auditoria comportamental individual dos 42 efeitos canônicos e de suas propriedades em todas as fases do pipeline e eventos documentados.
- Fechar a matriz de combinações: duplicatas por Potência, prioridade entre fontes, imunidades/resistências, dano verdadeiro, conversões, expiração, remoção/substituição, eventos simultâneos e comportamento offline.
- Confirmar integração ponta a ponta das operações universais exigidas por todo o conteúdo oficial; a existência de uma operação no schema ou no interpretador não fecha todos os usos declarados.

### Raças

- Completar as 26 fichas classificadas como parciais, incluindo necessidades biológicas, características fisiológicas, estados, transformações, condições especiais, comportamentos sociais/ambientais, progressão e equipamento onde a ficha canônica exigir.
- Exemplos ainda registrados na matriz: reconstrução corporal do Boneco; idiomas e consequências morais do Anjo; necessidades biológicas do Yordle; rastreamento/transporte da Besta; travessia física que depende de geometria; além dos traços não implementados de diversas outras raças.
- Completar testes de cada traço e suas combinações com todas as atividades pertinentes, persistência, saves antigos e reconciliação offline. Uma raça com alguns efeitos integrais continua parcial se outros traços oficiais estiverem pendentes.

### Caminhos energéticos e Prodígios

- Concluir os meios de obtenção e os efeitos de todas as combinações e evoluções de Mana, inclusive as interpretações paralelas dos pares cujo nome conflita nas fontes.
- Auditar técnicas, estágios, benefícios e interações de Chi/Aura, equipamentos, nós, habilidades e transformações em combate e offline.
- Completar o conjunto de efeitos e interações da Forma Incompleta, Restrição Celestial e Prodígios, e confirmar que requisitos, UI, saves e combate usam as mesmas condições.

### Integração, interface e release

- Validar sistematicamente os sistemas em expedições, dungeons, raids, treinamentos, profissões, itens/consumíveis, economia, missões, nós, mods e sessões offline; os fluxos atuais cobrem subconjuntos.
- Fechar a apresentação na ficha de todas as características ativas, futuras, bloqueadas, imunes/vulneráveis e obteníveis, com os requisitos e comportamentos configuráveis correspondentes.
- Completar a matriz de migração e persistência para saves antigos de todos os caminhos e validar o APK instalado em aparelho Android. O artefato disponível nesta entrega é debug, não um release assinado.

## Testes e validação registrados

No commit `ccf5f41`:

- **1.884 testes passaram em 83 arquivos.**
- **Cobertura V8: 100%** — statements 9.634/9.634, branches 10.714/10.714, functions 2.172/2.172 e lines 8.731/8.731.
- Typecheck, ESLint, verificação Prettier, validação de registry (55 testes), validação do changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram.
- APK local debug: 15.780.017 bytes; SHA-256 `e0f89fa6e81a259cd72f4f15c5c557e465d5c98bce4c2b0b102ff5ec6e11c464`.
- [Workflow CI da PR #6](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/48208862547) e [workflow Android](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/48208601447) passaram. O [APK debug do workflow](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/48208601447/artifacts/16240150021) tem retenção até 23/12/2026.

Esses números demonstram a validação técnica daquele commit, não a conclusão do conteúdo. Cobertura de código não substitui testes de aceitação para traços ainda não implementados.

### Recuperação da CI

A falha de `npm audit` no branch `main` foi resolvida separadamente pela [PR #7](https://github.com/SatoshoiDaemon/eternity-realms/pull/7), que atualizou dependências vulneráveis. O commit `509cd06` está em `main`; CI (`48209853133`) e build Android (`48209853283`) passaram. **A recuperação da CI em `main` não levou o conteúdo da Fase 4.1 para `main`.** O conteúdo desta fase está integrado à branch `fix/phase-3-android-stability` via PR #6.

## Limitações e adaptações conhecidas

- Algumas fichas vêm de RP textual e não definem valores, geometria, tempos ou escolha automática. Os valores iniciais usados pelo idle são configuráveis e as justificativas estão em `implementation-decisions.md`.
- Exemplos documentados: Manhattan configurável para proximidade de Slimes; modelo single-player para identificar o criador do Boneco; limiares iniciais para categorias narrativas como “iniciante”; e interpretações paralelas para combinações elementais ambíguas. Esses valores não devem ser apresentados como números canônicos do RP.
- Não há geometria geral de colisão/terreno no modelo atual; alguns traços que exigem atravessar sólidos ou movimento físico espacial ainda não podem ser representados completamente.
- O estado dos sistemas depende do conteúdo declarado. A arquitetura facilita extensões por JSON; a fase não entrega a integração completa de scripts Lua nem validação exaustiva de mods.
- Os workflows geram APK debug. Não há nesta entrega um APK release assinado nem evidência registrada de teste físico de todos os fluxos Android.

## Referências

- [PR #6 — checkpoint de mecânicas, raças e energias](https://github.com/SatoshoiDaemon/eternity-realms/pull/6)
- [PR #7 — recuperação da CI de segurança](https://github.com/SatoshoiDaemon/eternity-realms/pull/7)
- [Matriz rastreável de conteúdo](./content-matrix.md)
- [Inventário CSV](./content-inventory.csv)
- [Decisões de implementação](./implementation-decisions.md)
- [Sistemas originais do RP no Notion](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289)
