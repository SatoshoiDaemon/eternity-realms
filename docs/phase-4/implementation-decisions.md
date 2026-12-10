# Decisões de implementação da Fase 4.1

Este registro documenta adaptações necessárias ao jogo idle quando a regra original não especifica o comportamento do motor. Os valores canônicos permanecem na ficha de origem; adaptações não devem ser tratadas como regras originais do RP.

## Combate e status

- **Consequências de alinhamento moral:** atividades declaram `moralAlignment` e raças declaram listas de status em `racialMechanics.moralConsequences`. Ao concluir uma atividade, efeitos são armazenados em `character.extensions.pendingCombatStartEffects` e aplicados pelo evento universal `combat.start` no próximo combate, inclusive após reconciliação offline; a fila é consumida depois de uma expedição ou partida na Arena. Essa cadência evita punir o Anjo antes da decisão estar concluída e reaproveita as regras comuns de imunidade e duplicação. Furto de bolsos é classificado como `evil` como adaptação inicial configurável, pois a documentação não enumera escolhas malignas. A ficha omite a Duração de Terror, então vale o padrão 1.

- **Conversão de Penetração de Resistência:** cada ponto de Penetração de Resistência transfere 10 pontos do dano que seria absorvido pela Tenacidade para o HP e reduz a mitigação declarada em 1 ponto da escala do motor. Isso converte os pontos de Resistência do RP (10 Tenacidade por ponto) sem adicionar um atributo ou limite artificial.
- **Empate na aplicação de status:** o status já aplicado permanece quando uma aplicação duplicada tem Potência igual ou menor. Se a Potência for maior, a nova instância substitui a anterior. Em aplicações empatadas originadas por fontes diferentes, prevalece a ordem canônica Itens > Habilidades > Classes > Raças.
- **Status contínuos:** efeitos persistentes mantêm Duração zero; os demais valores de Potência e Duração omitidos ou zero valem 1. Frações resultantes são arredondadas para baixo. Um tick marcado para coincidir com a expiração ocorre antes da remoção.
- **Contribuições de status de fontes derrotadas:** ao fim de cada combate de expedição, cada espécie derrotada perde suas entradas correspondentes em `sourcePotencies`. A Potência é recalculada como contribuições restantes mais `untrackedPotency`; contribuições parciais não emitem remoção. Quando a última entrada remove o status, o motor universal emite `status.removed` com `cause: source_dead` e `removalOperation: defeated_source_stack`; o último atacante é `remover`, com o jogador como fallback para inimigos já derrotados ao encontrar a expedição. Isso mantém reações raciais persistentes no mesmo contrato que remoções explícitas e funciona em sessões offline.
- **Dano verdadeiro:** ele ignora status defensivos, imunidades e modificadores de dano recebido, Tenacidade, mitigação e redução universal, conforme o pipeline universal. Não consome escudos defensivos de status.
- **Restrições de uso declarativas:** usos por combate, usos por alvo, dependência de outro gatilho e intervalo em turnos são controlados pelo registry de tags/ações. Esse contrato evita estado especial por habilidade e preserva IDs estáveis para conteúdo de mods.
- **Efeitos temporários na transição da expedição:** o combate mantém no retrato os status temporários do último instante da luta, enquanto um estado clonado remove `combatOnly` remanescentes e status sem `persistent: true` para a próxima atividade. Cada remoção usa `removalOperation: combat_end`, executa reações pelo motor comum e anexa seus registros à luta; personagens e aliados controlados recebem o estado transitado, inclusive em sessões offline. Assim, o save não perde efeitos silenciosamente nem altera o retrato de combate.

## Adaptações raciais e energéticas

- **Canto da Sereia do Tritão:** a ficha canônica restringe a habilidade a mulheres, mas o jogo não possuía identidade de gênero. O personagem agora salva uma escolha de identidade (`Mulher`, `Homem`, `Não binário` ou `Não informado`), editável na ficha; a ausência em saves antigos equivale a `Não informado`. Apenas Tritões que escolheram `Mulher` ficam elegíveis. Como a ficha cobra quatro Cargas sem declarar sua fonte nem sua duração, cada acerto confirmado da propriedade reutilizável `water-martial-art` concede uma Carga, com duração inicial configurável de 99 turnos e decaimento universal normal, sem teto de Potência. Assim Canto da Sereia e Golpe de Maré são efetivamente alcançáveis pelo mesmo caminho de combate. Canto gasta quatro Cargas, escolhe automaticamente um inimigo ainda sem Charme e aplica Charme 20/4; uma reação universal `status.applied` concede Frágil 7/1 somente quando Charme realmente supera imunidade/resistência. Golpe de Maré tem prioridade sobre Canto quando seis Cargas estão disponíveis, preservando ambos os custos canônicos. ([Decisão registrada no Notion](https://app.notion.com/p/43040b2cc8878122971cc9125088e366))

- **Evolução por Confronto da Besta:** `damage.received` acumula Proteção 1/1 por atacante e limita cada entrada de `sourcePotencies` a 10, mantendo o modificador `incoming_damage` restrito à fonte correspondente. As Potências de fontes distintas podem coexistir sem se protegerem entre si; o status é `combatOnly` e desaparece quando o combate termina. Só dano final positivo aciona a adaptação. Isso interpreta “Proteção 1/1 contra aquela fonte, acumula até 10/1” como pilhas separadas por fonte, coerente com a defesa adaptativa descrita e com o rastreamento de origem do motor.
- **Marcos da Warforged:** a cada 200 níveis, até o marco configurável de nível 1000, o jogador seleciona um atributo físico. Cada escolha adiciona 25% ao multiplicador racial daquele atributo, com resultados de combate arredondados para baixo pelo pipeline já existente. A escolha fica no save do personagem e pode ser reavaliada pela interface; 1000 e 25% são valores iniciais configuráveis porque a progressão precisa de números utilizáveis no RPG.
- **Proteção integrada da Warforged:** a cada 100 níveis até 500, o personagem recebe +1 Potência permanente de Proteção. Um marco declarativo agrega a Potência em um único status persistente, preservando o mesmo interpretador de efeitos e evitando contadores de buff que expirem no combate.
- **Sete corações demoníacos:** o gatilho avalia o HP anterior ao dano e exige valor estritamente acima de 50% do máximo. Uma carga evita a morte, deixa o Demônio com 1 HP, zera Tenacidade e aplica Escudo 10/1 e Proteção 4/1 para a continuação do combate. O escudo não desfaz o dano que já consumiu o coração. Ao consumir a sétima carga, o campo declarativo `racialMechanics.revivalExhaustionEffects` aplica Feridas Dolorosas 5/1 e Frágil 5/1, persistentes até o fim daquele combate. O motor genérico respeita imunidade por ID/categoria, imunidades de tags, prioridade de Potência e o término `combatOnly`; a mesma operação pode ser configurada por qualquer raça ou mod.
- **Arma pesada do Anão e do Gigante:** a propriedade `heavy` é concedida à arma equipada por configuração racial. O motor dispara os efeitos de arma pesada somente em acertos com essa propriedade, mantendo a mesma regra disponível para itens e conteúdo de mod.
- **Karatê dos Homens-Peixe:** o elemento Água precisa estar entre as afinidades Mana seladas ou ser o elemento racial selecionado. Terreno árido e água doce são condições ambientais declaradas; a duração de sessão idle dessas condições depende do contexto fornecido pela atividade.
- **Restrição Celestial:** a redução de 80% aplica multiplicador 0,2 à Potência e à Duração de status aplicados diretamente por ações marcadas como Mana/Aura. Dano de ações energéticas não é reduzido por essa regra.
- **Sexto Sentido e visão energética:** o estágio Incompleto pode adquirir como alvo usuários com Mana/Aura ou entidades etéreas mesmo sob invisibilidade/camuflagem, mas não as revela visualmente. Restrição Celestial acrescenta revelação visual para esses mesmos alvos. As duas características são tags raciais que reutilizam os gates e a operação universal `reveal_target`; não concedem visão contra alvos sem energia ou sem estado etéreo.
- **Ímpeto da Restrição Celestial:** a imunidade a ilusão, subordinação, intimidação e sedução usa o contrato universal `statusImmunities` da entidade: Confusão e Ilusão (DoT/CC), Domínio mental, Terror e Charme. O estágio e a lista são declarados no registry de energia, e a ficha exibe as categorias.
- **Sede Assassina:** cada inimigo eliminado é absorvido pelo evento universal `entity.devoured`; a operação compartilhada `attribute_harvest` seleciona o maior atributo físico do alvo e concede permanentemente 10% desse valor ao personagem, arredondado para baixo. O ganho entra no resultado de expedição como treino do atributo, é gravado no save e acompanha reconciliação offline. Esta seleção e permanência inicializam duração, acúmulo e escolha não definidos pela ficha.
- **Aura e Prodígios:** reino, benefícios e requisitos sem cadência idle definida são calculados a partir de Chi/feitos e de requisitos declarados no JSON. O nível 100 para Restrição Celestial e o nível 20 para reivindicar Prodígio são requisitos iniciais configuráveis desta adaptação.
- **Kekkijutsu do Oni:** cada acerto concede uma Carga por `core:charge`; ao alcançar quatro, a prioridade automática usa a técnica e consome as quatro cargas para aplicar Sangramento 15/1 e Feridas Dolorosas 5/3. O custo e os estados vêm da ficha canônica; a adaptação apenas define a geração por acerto e a ativação automática para o combate idle.
- **Disponibilidade de ações declarativa:** uma ação pode listar condições com os mesmos comparadores usados por prioridades de combate. O motor avalia essas condições contra o ator, alvo, ação e estado observado; elas determinam se a ação pode ser selecionada. Karatê dos Homens-Peixe requer Água entre as afinidades ativas. Essa regra implementa o requisito canônico e estabelece uma operação comum para conteúdo oficial e mods.
- **Carga do Elemental em combate idle:** ações energizadas acertadas acrescentam duas Potências a `core:charge` e preservam a bateria por 99 turnos, até seu consumo. Isso implementa a geração canônica de Carga 2 e permite que acertos de ações diferentes se acumulem entre ciclos; quatro unidades liberam automaticamente o efeito correspondente ao elemento único escolhido. As sete condições e efeitos são conteúdo de raça. Corpo Elementar executa a conversão de Benção descrita abaixo; Mix Elemental, Explosão Elemental e custos por ambiente seguem pendentes.
- **Carga e Impulso Selvagem do Feral:** cada acerto físico gera uma unidade de `core:charge`, que permanece por até 99 turnos; a ficha dá o custo de quatro Cargas, mas não define fonte de geração. Ao alcançar quatro, o combate usa automaticamente Pressa 4/1 e Aumento de Ataque 4/1. Enquanto esses status estiverem ativos, acertos físicos renovam a Duração sem aumentar sua Potência. Lado Animal e suas escolhas autorais ainda exigem uma configuração persistente do personagem e continuam pendentes.
- **Cadência de acertos declarativa:** regras de `damage.dealt` podem declarar `everyHits` para executar um efeito somente a cada N acertos que atendem às condições. O contador é independente por regra e entidade, avança apenas em acertos resolvidos e reinicia ao criar o ator do próximo combate. Isso executa o bônus canônico de Pressa 1/1 e Proteção 1/1 do Feral a cada cinco acertos físicos; Pressa de Potência menor não substitui a Pressa 4 ativa, conforme a regra universal de duplicação.
- **Renovação de Duração por evento:** tags podem declarar `status_duration_refresh` em eventos de combate para reiniciar a Duração restante de um status nomeado sem recalcular sua Potência. O contador só aumenta até o valor declarado, respeita o limite próprio do efeito e aplica-se apenas quando o status está ativo. A operação fica disponível ao conteúdo oficial e a mods.
- **Forma Pequena da Fada:** o modificador canônico de 20% é aplicado diretamente às barras máximas de HP e Tenacidade, mantendo os atributos físicos base. A transformação e Pressa permanecem durante todo o combate e os dois desvios são consumidos pelo contador de garantia. Ao selecionar uma forma que reduz HP, HP salvo acima do novo máximo é limitado ao máximo da forma para o ator de combate.
- **Tipagem elemental e Ruptura da Fada:** “elemento efetivo” não especifica um valor numérico; a adaptação configurável inicial multiplica por 1,5 o dano mágico do elemento racial escolhido e das combinações listadas no registry de Mana. Cada acerto mágico dessa família gera uma aplicação de Carga, usando o empilhamento universal de Potência para tornar alcançável o custo canônico de oito. A ação declarativa consome oito Cargas, aplica Ruptura 0/3 (o motor normaliza Potência zero para um) e só pode ser usada uma vez por combate. A escolha usa o campo racial persistente e o seletor genérico da ficha; outras características da Fada permanecem pendentes na matriz.
- **Exposição urbana e tecnológica da Fada:** atividades nos ambientes `urban` e `imperial-city` reaplicam Confusão 12/1 a cada ação da personagem enquanto ela permanecer exposta, usando `environment.tick`. Ataques com a propriedade reutilizável `technological` aplicam Frágil 7/3 em um acerto, via `damage.received`; Clockwork Saboteur, Cão Hextech, Executor de Fábrica e o Núcleo Ferros já declaram essa propriedade em seus ataques. O golpe em área do Núcleo Ferros também declara `ranged`, pois o voo da Fada impede que ataques limitados ao solo alcancem o alvo. A adaptação usa eventos e efeitos universais, sem condição especial para a raça no núcleo.
- **Mentes Perturbadas da Fada:** `status.nearby_applied` permite que qualquer tag observe aplicações a até uma casa Manhattan do aplicador. A Fada copia integralmente Confusão, Ilusão (DoT), Provocar, Domínio mental, Terror, Charme, Ilusão (CC) e Enlouquecido quando a própria Fada não for a fonte. A cópia mantém fonte e valores do status, passa pela imunidade e pelo empilhamento normal do alvo e não dispara uma nova propagação; o raio adjacente é uma adaptação inicial configurável porque a ficha não informa distância numérica.
- **Animais bestiais e a Fada:** a tag universal `base:beast` registra o atacante que causa dano em `provokedBy`. Enquanto esse atacante não tiver causado dano à Fada, a resolução de ataques com dano os bloqueia antes do acerto e a seleção universal exclui a Fada de ações sem dano. A checagem continua respeitando requisitos de alcance, voo, ocultação e outras regras de alvo; a criatura pode agir contra outros alvos e inimigos sem a característica bestial não são alterados. Uma tentativa que erra ou causa zero dano não provoca; o estado vale durante o combate e é serializado com o ator para continuar em sessões offline.
- **Halo, Feito aos Céus e Executor Divino do Anjo:** armas são identificadas pelo `damage.origin.kind=weapon`; um acerto concede Carga 2/1 e Aumento de Ataque 2/1. Elemento Luz/Sagrado ou propriedades `light`, `holy` e `sacred` habilitam Ruptura 1/1 por 8 Cargas. O valor 1/1 é uma configuração inicial por falta de potência/duração canônica, e um custo embutido no `on_target_effect` é consumido somente quando status não é imune nem rejeitado pela prioridade de aplicação. Ações mágicas com `black-magic`/`necromancy` ficam proibidas pelo mesmo evento universal `action.select`. O Halo inicia combates com Provocar 15/1: a ficha omite Duração, portanto usa o padrão universal 1. Executor Divino executa sobreviventes `base:malignant` após Expurgo; como a ficha não define os alvos qualificados, o marcador maligno existente é a qualificação explícita escolhida. O executor só age se o alvo ainda está vivo após o golpe fatal, e não registra efeito adicional quando o dano já matou.
- **Luz Inconveniente do Halo:** a ficha diz que Anjos normalmente não conseguem se ocultar, sem quantificar chance ou duração. Quando uma seleção hostil encontra `base:invisible` ou `base:camouflaged` no Anjo, o mesmo `targeting.check` revela o alvo antes da aplicação do bloqueio e o ataque prossegue. Isso reaproveita a revelação/portão universal; o `combat.start` já provoca os inimigos com Provocar 15/1. O teste cobre invisibilidade, camuflagem e a expedição offline; a regra não concede detecção geral a aliados.
- **Expurgo e banimento do Anjo:** `attack.outgoing` e `damage.dealt` automatizam o Expurgo em ataques de contato físico. “Dano adicional 1,5× especialidade” é interpretado como acréscimo de 1,5× sobre o golpe base (multiplicador total 2,5); contra alvos com `base:malignant`, o dano total dobra para 5× e Potência/Duração dos status normais dobra de 3/1 para 6/2, além de Atordoamento 1/1 e Queimadura 7/3. A regra declarativa `target_gate_bypass` permite a esses ataques atravessar apenas a interação `targeting:phase` de `base:ethereal`; não revela invisíveis nem ignora outros bloqueios ou imunidades de status. Alvos com `base:ghost` ou `base:ethereal` e HP abaixo de 90% perdem forma por 24h; um Demônio na mesma condição é banido ao Inferno por 48h. A regra menciona também criaturas debilitadas sem definir outro limiar, então a implementação usa o único critério quantificado, HP <90%, medido após o golpe; um alvo morto pelo dano não recebe banimento extra. Como o bestiário cria atores a partir de definições recorrentes, o cooldown fica indexado pelo ID estável da definição inimiga e impede todos os novos encontros desse inimigo até expirar. O horário do efeito combina início da sessão com o tempo virtual do combate, é persistido em `GameState.enemyBanishments` e gera `enemy.banished`; isso mantém o resultado estável ao reconciliar atividade offline. O marcador `base:malignant` não tem regras próprias e fica no Soberano das Cinzas. Dano à distância e mágico não ativam Expurgo.
- **Forma Completa do Dragão:** o multiplicador canônico de 2× é aplicado aos seis atributos físicos quando essa forma é escolhida. A transformação é persistente durante o combate, pois a duração original não foi especificada; o jogador pode removê-la pela seleção de forma na ficha.
- **Chakra do Kitsune:** cada acerto físico ou mágico gera duas Potências de `core:charge`; a regra declarativa de Pressa gera Potência correspondente. Fogo-fátuo custa duas Cargas e aplica Queimadura 6/3 e Confusão 6/3, sem dano direto não especificado. Benção Kage custa quatro Cargas e aplica Benção 6/6 quando HP ≤50%; teleporte para distância adjacente também custa quatro. Charme ou Temor 16/1 custa oito e o alvo é escolhido pela política automática conforme HP. A sexta cauda concede quatro Cargas ao aplicar Charme/Temor/Confusão e Frágil 3/1 ao alvo; a sétima amplia o fogo-fátuo em seis turnos e aplica Feridas Dolorosas 4/1 aos alvos de efeitos mentais. A quarta cauda concede Benção 2 permanente no nível 300; os marcos de ação seguem os níveis canônicos de 400, 500, 600 e 800. O motor de consumo, gatilhos e regras de seleção são compartilhados com outras raças e conteúdo de mods. Valores de duração omitidos usam o padrão 1; o dano da esfera elemental usa valor inicial configurável, e voo, teleporte global e demais características pendentes estão listados na matriz.
- **Sétima cauda do Kitsune:** a fonte diz que Fogo-fátuo “ganha seis turnos”, então a técnica desbloqueada no nível 600 declara Duração 9 (base 3 + 6); uma multiplicação global de Queimadura/Confusão ampliaria também efeitos de outras fontes do Kitsune. Regras `targeting.check` priorizam Charme, Confusão ou Terror somente para a técnica da sétima cauda, preservando seleção comum das demais ações. Essa adaptação é conteúdo declarativo e pode ser reutilizada por outras técnicas e mods.
- **Ilusão reativa Kage:** após um golpe acertar e antes do pipeline de dano, uma tag declarativa pode consumir uma quantidade configurada de um status de Carga e transformar o acerto em evasão. A regra do Kitsune exige oito Cargas e admite três usos por combate; o contador vive no ator do encontro. O evento compartilhado `attack.hit`, condição numérica sobre as Potências de status e operação `forced_evasion` permitem que futuras raças e mods declarem a mesma reação.
- **Limite de Carga da oitava cauda:** a partir do nível 700, um marco racial declarativo limita `core:charge` a Potência 20 e Duração 10, conforme 20/10 canônico. Os limites são aplicados durante a normalização de status existentes e em novas aplicações; abaixo do requisito, Potência e Duração permanecem sem limite racial. A mesma operação `statusCapMilestones` aceita limite de Potência, Duração ou ambos para outros conteúdos, sem impor um teto global.
- **Voo da segunda cauda do Kitsune:** no nível 100, um marco racial declarativo concede `base:flying`. A tag universal impede ataques sem propriedades de alcance/ranged contra o ator e mantém a política genérica de voo; abaixo do nível 100, o ator não recebe essa proteção.
- **Corpo Etéreo e Rancor do Fantasma:** voo e invisibilidade usam tags genéricas de movimento e seleção, para que qualquer raça, inimigo ou mod possa reutilizar os mesmos contrajogos. Visibilidade pode ser vencida com revelação, rastreamento ou área; o voo exige alcance. Dano sagrado aplica o multiplicador canônico 2×; ataques espirituais causam crítico, cujo multiplicador inicial configurável é 1,75× por falta de valor explícito na ficha. Possessão, Poltergeist e a restrição de equipamento são executados por ações, transformações reversíveis e propriedades universais. Como o cânone exige “local de vínculo/morte”, mas não registra a localização individual do vínculo, a ficha permite escolher uma região oficial como vínculo espiritual; fora dela, `base:ghost` aplica `core:fragile` 4/1 com origem racial persistente durante os combates. O status é limpo no início do combate quando o personagem retorna ao vínculo, perde o vínculo ou o contexto geográfico está ausente; a remoção filtra a origem `race:base:ghost` para não apagar Frágil de itens ou outras fontes. A Fundição Perdida e sua incursão foram associadas à região industrial de Dross como adaptação jogável, pois o lore oficial não fixa sua localização. Travessia física por sólidos permanece parcial até existir geometria de colisão no motor.
- **Sem Almas do Vampiro:** a tag universal `base:soulless` observa toda tentativa de ressurreição do ator e bloqueia Cargas Raciais e Âncora Espiritual antes de consumir sua reserva. Ela preserva o estado `dead` para qualquer tentativa posterior. Magia dependente da alma e transformação de terceiros seguem pendentes porque esses meios não existem no motor.
- **Potência de fortalecimento controlado de Aura:** a quantidade deriva da reserva de Aura/Chi e do multiplicador do reino sem teto genérico 99. Valores são arredondados para baixo como os demais resultados numéricos; apenas os limites seguros de representação do JavaScript se aplicam.

## Lacunas preservadas

- Combinações de Mana com resultados conflitantes (Água + Terra e Luz + Fogo) são mantidas como técnicas separadas. Com as afinidades e a maestria exigidas, todas as interpretações registradas ficam disponíveis; assim o jogador pode usar cada uma sem declarar um nome como canônico.
- Quando a ficha canônica omite duração, custo ou requisito de obtenção, o valor configurável fica identificado como adaptação. Não se usam lacunas documentais para marcar uma característica completa.

## Limites universais de status

Potência e Duração não recebem teto genérico de jogo. O motor preserva qualquer inteiro seguro informado e aplica `maxPotency` ou `maxDuration` somente quando a definição daquele efeito declara o limite. O uso do maior inteiro seguro é uma salvaguarda de representação do runtime, não um mecanismo de balanceamento. A auditoria removeu os antigos limites presumidos de 99 de Potência/Duração, mantendo os limites explicitados por cada ficha canônica.

## Absorção de energia por reação

O Dragonborn pode absorver um ataque recebido quando ele é mágico, possui a propriedade `energy` e seu dano modificado antes da defesa é menor que o `energyPower` do Dragonborn. O dano é zerado antes da mitigação e da aplicação em HP/Tenacidade; o valor absorvido é restaurado no recurso indicado por `energyPath` (Mana ou Aura) e o personagem recebe Benção 7/1. A mesma regra é reutilizável por qualquer tag declarativa, incluindo mods. Como o combate idle mede turnos pelo ciclo de ação da entidade, o intervalo canônico de três turnos foi adaptado para três ações do Dragonborn; ataques mais fortes que seu poder energético atravessam a regra normalmente.

## Cadência declarativa de gatilhos

Regras de tags podem declarar `everyHits` para limitar a execução de um efeito a cada N acertos válidos. O contador é independente por regra e ator, avança apenas em acertos que satisfazem as condições da regra e é reiniciado quando um novo ator de combate é criado. Isso permite expressar cadências raciais sem ramificações específicas no motor.

## Absorção sem restauração de recurso

A operação `resource_absorption` aceita omitir `resource` quando o conteúdo só precisa absorver ou anular dano. Quando o campo está presente, a quantidade absorvida ainda é restaurada no recurso nomeado. Essa forma cobre escudos de energia sem inventar um recurso a restaurar e conserva a mesma operação declarativa para o conteúdo oficial e os mods.

## Explosão Elemental do Elemental (06/12/2026)

- **Origem sem Mana:** `racialElement` é selecionado na ficha racial e se torna a afinidade primária de combate quando o personagem não possui afinidade de Mana. O mesmo campo alimenta as condições declarativas da Trava Elemental e da Explosão.
- **Acerto com a origem:** `damage.element` precisa corresponder à afinidade ativa. Um acerto aplica Redução de Defesa 6/1 ao alvo e Aumento de Ataque 4/1, Pressa 4/2 e Benção 4/2 ao Elemental; ambos os grupos compartilham um intervalo de quatro ações próprias por meio de `cooldownFromRule`.
- **Gatilho de emergência:** “perder mais de 70% do HP ou receber dano pesado” é adaptado para HP após o golpe ≤30% do máximo ou dano final de um golpe ≥20% do HP máximo. O limiar de dano pesado é configurável na regra declarativa e ambos os ramos são avaliados por condições OR, além das condições AND de origem e estado do alvo.
- **Explosão e custo:** oito Potências de `core:charge` liberam o status correspondente ao elemento escolhido contra inimigos vivos até uma célula Manhattan. A mesma operação concede Escudo 10/4 e Benção 4/4 ao Elemental. O custo só é descontado quando um estado do pacote é realmente aplicado; imunidade total ou custo insuficiente preservam as Cargas.
- **Operações reutilizáveis:** regras de tag suportam `anyConditions`, o evento `damage.received` para `area_effect`, efeitos próprios e custo de status. `on_self_effects` no evento `damage.dealt` aplica cada status pelo mesmo registro e executa as reações de `status.applied`.

## Modificação declarativa de status já aplicado

Tags de `status.applied` e `status.incoming` podem usar `status_modify` para localizar um status ativo pelo ID, opcionalmente consumir outro status como custo e alterar Potência, Duração ou mecânicas executáveis. Mudanças em mecânicas de duração por turnos removem o vencimento baseado em relógio; mudanças para duração em segundos recalculam o vencimento a partir da Duração restante. Valores alterados são arredondados para baixo, respeitam somente máximos declarados pela mecânica e normalizam zero para um, como as demais aplicações de status. O Vampiro usa essa operação para gastar quatro Cargas ao aplicar Sangramento e substituir sua mecânica por dano periódico com decaimento. A reação falha sem modificar o alvo quando não há status ou custo suficiente; a Carga não é consumida em falha. A operação é genérica para conteúdo oficial e modificado e preserva o ID do status para efeitos visuais, remoção, imunidades e persistência.

## Fraquezas ambientais do Vampiro

O combate idle não representa linha de visão ou contato com objetos do cenário. Para manter as consequências de alho e símbolo sagrado utilizáveis em atividades automáticas, encontros podem declarar os valores `garlic` e `sacred-symbol` em `CombatEnvironment.hazards`, junto do campo singular legado `hazard`. A tag racial converte essas exposições em Veneno 15/15 ou Atordoamento 1/1 durante `environment.tick`. A lista de perigos é local ao encontro, reaproveita o status registry e pode ser contrariada por imunidades ou pela remoção do perigo. Apexia: rota de risco e Xochitlan: masmorra regional exercitam os hazards pela simulação oficial de expedição.

## Estaca no coração do Vampiro

O combate atual não modela zonas anatômicas nem orientação do golpe. A propriedade de dano `stake-to-heart` representa uma estaca que alcança o coração e ativa, pela tag racial, um multiplicador 2× antes das defesas, reproduzindo dano super efetivo. Uma estaca de coração equipada declara essa propriedade e pode ser comprada por 80 Fragmentos na loja permanente; dano base e preço são valores configuráveis iniciais porque a ficha canônica não os define.

## Magia e ataques anímicos do Vampiro

Combate não possui magia tipada por dependência de alma nem ataques dirigidos à alma. Conteúdo de ação declara `soul-bound` para que a tag racial bloqueie automaticamente ações mágicas com essa propriedade; ataques com `soul-strike` aplicam Ruptura 25/2 por `damage.received`. A Lâmina anímica torna a fraqueza alcançável por uma arma obtível; o preço e dano base são configurações iniciais porque a ficha não os especifica. A ausência em espelhos/fotografias é mostrada na ficha racial, pois esses objetos não existem no jogo.

## Necessidade de sangue e fome vampírica

Necessidades biológicas são declaradas em `racialMechanics.needs`: cada uma define o item que a satisfaz, o intervalo de consumo, a carência, poderes suprimíveis e o modificador aplicado após esgotar esses poderes. O Vampiro inicia seu relógio ao primeiro carregamento/reconciliação em saves antigos, evitando fome retroativa causada por uma versão anterior que não persistia alimentação. O relógio usa intervalos de 24 horas, não retrocede após mudança de relógio e avança mesmo sem sessões ativas. Após três dias completos, perde um dos sete poderes a cada novo dia, em ordem pseudoaleatória estável para aquele personagem; depois dos poderes, todos os atributos físicos recebem multiplicador 0,9 por dia, sem teto adicional. Um Frasco de sangue satisfaz a necessidade e reativa todos os poderes e atributos. Como custo e cadência de alimento não foram definidos na ficha, o intervalo diário e o preço ilimitado de 20 Fragmentos são valores iniciais configuráveis. O mesmo mecanismo permite futuras necessidades raciais sem ramificações por raça no núcleo.

## Hipnose e Domínio mental do Vampiro

- A expressão ambígua “50 levels” significa, nesta adaptação, que o nível do Vampiro deve superar o nível do alvo em pelo menos 50. Comparações numéricas entre campos aceitam um `offset` aditivo, para que requisitos equivalentes possam ser declarados por outras raças, habilidades e mods.
- Hipnose aplica Charme 1/1 e Ilusão aplica Ilusão (CC) 1/1. Os valores e a seleção automática são declarados em `content/core/races.json`; não se inventou custo de energia sem indicação na ficha. Como o sistema textual não define cadência, cada técnica pode ser usada uma vez por alvo em cada combate. Isso evita que a automação recaste indefinidamente controles curtos e deixe um duelo sem término.
- Domínio mental aplica `core:mental-control` 1/2. Durante duas ações do alvo, a regra universal `forceTargetSource` direciona ataques ofensivos ao Vampiro aplicador. Imunidades e resistências do alvo continuam valendo; não existe bypass racial para controle mental.
- Conteúdos de inimigos podem declarar `level` para comparações relativas; inimigos legados sem nível explícito recebem nível 1 ao entrar no combate. Esse padrão mantém NPCs antigos operáveis e deixa a progressão de inimigos configurável por JSON.
- Mordida de subversão e as três técnicas mentais declaram `powerId=race:vampire:blood-magic-bleeding`; perder esse poder por fome suprime essas ações junto com a conversão de Sangramento. O traço universal `base:vampiric` permanece separado e ainda cura ao acertar, pois não faz parte dos sete poderes raciais suprimidos.

## Subversão e aliados vampíricos

A ficha de Vampiro permite transformar em Vampiro Subvertido um alvo que aceite a conversão ou seja fraco demais para resistir, que passa a obedecer ao criador. O jogo não modela consentimento ou teste de resistência social; a adaptação escolhe, de forma configurável na ação JSON, permitir a mordida quando o HP do alvo está em 10% ou menos do máximo. A operação universal `transform_actor` altera espécie, tags e facção para a do Vampiro, mantendo atributos, ações e equipamento do alvo para preservar seu valor como aliado. O status de transformação é persistente e acompanha personagens convertidos entre encontros, sessões salvas e reconciliação offline; entidades mortas não retornam automaticamente como aliadas. A ficha apresenta os aliados disponíveis. A interação de convite residencial permanece sem efeito no jogo enquanto não houver moradia ou entrada em residências no modelo de atividades.

## Possessão do Fantasma

O combate idle não possui uma ação de consentimento; portanto, a ação racial automática só considera alvos severamente enfraquecidos, com HP igual ou inferior a 10% do máximo. A posse dura cinco turnos do alvo, impede uma segunda tentativa contra o mesmo alvo no combate e respeita imunidade ao efeito. `transform_actor` pode guardar e restaurar facção, espécie e tags originais quando o efeito expira ou é removido; a posse não altera atributos, ações ou equipamento. O efeito e os limites ficam declarados no conteúdo JSON para permitir a mesma operação a outras raças e mods.

## Poltergeist e contato com símbolos sagrados

O poder de telecinese usa o Poder Energético ativo; a ficha atual calcula esse valor de forma genérica (Aura usa Chi; Mana combina Mana, Espírito e maestrias). Cada ponto sustenta até 1 kg. Como o combate não modela objetos arremessáveis, a adaptação idle permite arremessar inimigos dentro da capacidade, causa dano físico de esmagamento igual ao Poder Energético e desloca o alvo uma unidade. A ficha original não define custo, então o ataque não consome recurso adicional. Entidades sem massa declarada usam 70 kg configuráveis, e inimigos/summons podem sobrescrever o valor em JSON.

O hazard `sacred-symbol` representa contato visual com uma cruz ou símbolo sagrado, pois o motor não tem linha de visão nem objetos visuais. A tag universal `base:ghost` aplica Atordoamento 1/2 por esse evento ambiental; outras entidades que usem a tag recebem a mesma regra.

## Metamorfose e vulnerabilidades do Slime

O jogador pode selecionar as formas humanoide, de objeto ou aparência testemunhada na ficha racial. A identidade/descrição da pessoa imitada é salva em `Character.extensions.racialAppearance`; não há um catálogo de pessoas observadas nem simulação de disfarce social, então a escolha registra a apresentação do personagem sem inventar vantagens de combate. Passar por aberturas exige geometria de terreno, ausente no combate idle atual, e permanece pendente. Como necessidades biológicas são declaradas por raça, a ficha do Slime não declara necessidades de comida ou sono e não recebe penalidades desse sistema. A Mente Colmeia é adaptada por compartilhamento de foco e resposta automática à fonte de status mentais em Slimes próximos; digestão de materiais orgânicos é coberta pela regra configurável registrada abaixo.

## Mente Colmeia do Slime

“Próximos” não define alcance. A adaptação usa uma unidade Manhattan editável em `shareTargetFocus.range`; Slimes com `base:gelatinous` compartilham o alvo anterior de um aliado que já tenha escolhido um foco válido. Entre candidatos adjacentes, o membro de maior nível lidera; empate usa ID estável. O foco é preferência automática, então requisitos, alcance, invisibilidade, provocações e outros bloqueios universais continuam valendo. `lastTargetId` fica no ator serializável do combate e atravessa checkpoints de simulação offline. A adaptação entrega coordenação telepática e hierarquia audíveis no combate sem criar efeitos para outras raças; percepção direta de emoções permanece pendente porque não há estados emocionais no jogo.

A fraqueza física combina Frágil 1/1 com duração permanente, aplicado no início do combate, e Redução de Dano 2/1 contra golpes desarmados. A escala de Proteção existente é −10% de dano recebido por Potência; portanto, a redução de Potência 2 foi representada pelo multiplicador declarativo 0,8 no golpe que satisfaz a propriedade universal `unarmed`. O bônus “Ímã de Novatos” aplica 1,25× contra dano físico com propriedade de arma `iron` ou `silver` quando o atacante tem nível até 20. O texto canônico não define o limiar de iniciante; nível 20 é a configuração inicial editável na condição JSON, sem regra específica no núcleo.

## Rejeitados pelo Sol do Oni

O combate deriva dia/noite do horário mundial UTC para atividades que não fornecem um período explícito. A janela inicial é 06:00–17:59 e cada expedição pode configurar `daylightStartHour` e `nightfallHour`, inclusive uma janela que atravesse a meia-noite; a propriedade explícita `timeOfDay` sempre prevalece. O estado é recalculado a cada ação e tique de status a partir do horário inicial e do tempo decorrido, inclusive durante sessões offline que cruzam amanhecer ou pôr do sol. A Arena interativa injeta seu relógio atual, enquanto expedições mantêm a hora inicial persistida no encontro.

Durante o dia, a tag racial aplica Queimadura 10/10 e um modificador ambiental genérico `healingBlocked`. Ele bloqueia regeneração passiva, regeneração declarativa, efeitos periódicos de cura, vampirismo e cura por ações de combate, inclusive efeitos aplicados por aliados. Separar a aplicação do status e a supressão de cura em interações declarativas distintas evita que o agrupamento de efeitos descarte uma das consequências. No checkpoint solar, farejamento e repercussões sociais ainda estavam pendentes; os Sentidos Predatórios foram implementados depois conforme a decisão abaixo, enquanto as repercussões sociais seguem pendentes.

## Coerção Infinita e alimentação do Oni

Necessidades raciais aceitam `penaltyEffect` declarativo. O relógio de `human-flesh` usa intervalos de sete dias, sem penalidade retroativa em saves antigos; ao completar uma semana sem alimentar-se, deriva Feridas Dolorosas de Potência 1 permanente, removida ao consumir Carne humana. O status reaproveita `core:painful-wounds`, então reduz cura recebida em 10% pelo pipeline existente e respeita as mesmas regras de status e mitigação. Carne humana é um consumível `satisfy-racial-need`, obtível na Loja de Fragmentos por 30 Fragmentos como custo inicial configurável; o inventário desativa seu uso para outras raças. Como o texto canônico não especifica penalidades semanais adicionais, a Potência permanece em 1 até alimentar-se. A ficha informa o período, o status ativo e o meio de satisfazer a necessidade.

## Sentidos Predatórios do Oni

Os dois sentidos são efeitos declarados no `combatTag` racial `race:oni`. Farejamento concede bypass aos gates universais de invisibilidade e camuflagem somente quando o alvo está vivo e não carrega `base:undead`, `base:construct` ou `base:ghost`; essas tags definem quais corpos não deixam um rastro vivo nesta adaptação. A visão no escuro ignora o gate ambiental `environment:darkness`. Esse gate é geral: encontros que listam `darkness` em `CombatEnvironment.hazard` ou `hazards` bloqueiam ataques sem `area`, `illuminated`, `revealing` ou `tracking`; ações com essas propriedades continuam sendo contra-jogo para qualquer personagem. A escolha de alvo e a resolução do dano consultam o mesmo ambiente e as mesmas operações declarativas do registry.

## Presença Pesada do Oni

Animais representados por `base:beast` e entidades humanas representadas por `base:human` priorizam o Oni como alvo quando ele está no grupo adversário. `base:human` é um marcador reutilizável associado à raça Humana e aos inimigos humanos declarados. A regra `targeting_modifier: forced_target` já faz parte do selector universal e é habilitada pelo `combatTag` do Oni, sem desviar a seleção de mortos-vivos, construtos ou outros tipos de inimigo. A perseguição narrativa por ordens e igrejas continua pendente porque o jogo ainda não tem um sistema de facções sociais que altere suas atividades.

- **Âncora Espiritual e equipamentos:** a ficha do Fantasma proíbe propriedades declarativas `corporeal-weapon` e `corporeal-armor`. Itens usam o campo genérico `equipmentProperties`, separado de propriedades de ataque, para a incompatibilidade não vazar para dano ou seleção de ações. O forge valida a raça, a interface oculta itens incompatíveis e o ator de combate reconcilia equipamentos incompatíveis de saves antigos. A mesma infraestrutura permite que qualquer raça ou mod defina propriedades proibidas.
- **Fios do Titeleiro e Brinquedo do Boneco:** cada acerto físico ou mágico reaplica o efeito de Fantoche 1/1, incrementa Potência e restaura a Duração; cada Potência reduz Velocidade em 10%. Se o alvo recebe dez Potências antes de seu próximo turno, a política automática usa Titeleiro: Brinquedo e transfere sua facção para a do Boneco por três turnos próprios. Esse limiar adapta o controle textual automático, e a condição universal `effects.<id>.potency` permite declarar requisitos por status a qualquer raça ou mod. O efeito de Brinquedo usa `transform_actor`, restaurando facção, espécie e tags ao expirar ou ser removido.
- **Encanto Mágico do Boneco:** acertos mágicos e físicos marcados `imbued` concedem Carga 1/1 e incrementam Potência se já houver Carga, renovando a duração durante a sequência de acertos. Seis Cargas ativam automaticamente um efeito de controle ausente no alvo entre Temor, Provocar, Confusão e Charme (8/3). Com doze, há ações declaradas para Potência dobrada (16/3) e Duração dobrada (8/6); a política prioriza essas variantes por serem as opções mais fortes, sem teto de Carga adicional. A ficha do personagem mostra os custos. Sem Coração também bloqueia treinamento físico e regeneração; Titeleiro e Encanto Mágico continuam ativos após um transplante.
- **Prioridade de ações raciais:** a ficha persiste a ordem escolhida em `Character.extensions.racialCombatActionPriority`, por ID de raça e de ação. O ator de combate aplica essa configuração às ações raciais sem mudar a ordem de itens, habilidades ou classes. Assim, o jogador pode escolher entre variantes com a mesma prioridade de política, incluindo Potência ou Duração dobrada do Encanto Mágico; a mesma configuração serve às próximas raças com múltiplas respostas automáticas.
- **Sem Coração do Boneco:** antes do transplante, um status da categoria `buff` é recusado quando o ator que o aplica é diferente do alvo. A condição usa o comparador universal `neq_field` (`actor.id` versus `defender.id`), então buffs próprios ainda funcionam. A checagem acontece antes de aplicar efeitos diretos e em gatilhos raciais, não apenas na interface ou no suporte entre aliados. A transição declarativa do coração desativa essa interação junto com as imunidades de Ser Artificial.

## Predação Humana do Oni e colheita de atributo

O Oni sobrevivente devora automaticamente as vítimas humanas derrotadas ao fim de cada combate de expedição. Esse gatilho adapta uma ação ativa de RP ao fluxo idle e satisfaz sua necessidade `human-flesh`; Carne humana comprada continua sendo uma alternativa para alimentar-se sem crescimento de atributo.

A regra usa o evento universal `entity.devoured` e a operação declarativa `attribute_harvest`, que seleciona o maior atributo físico declarado da vítima e aplica 5% ao Oni, arredondando para baixo. Empates selecionam o nome do atributo em ordem alfabética para manter o resultado determinístico. A documentação não escolhe qual atributo da vítima é transmitido, então usar seu maior atributo físico preserva a intenção de herdar uma característica marcante sem inventar um novo atributo. O ganho vira atributo permanente via progressão e emite `attribute.increased`; a necessidade é reconciliada no mesmo checkpoint offline e emite `racial.need.satisfied`.

O gatilho está na ficha declarativa do Oni e exige o marcador reutilizável `base:human`; outras raças e mods podem declarar a mesma operação sem adicionar ramos ao motor. Não há teto ou redução de ganhos sucessivos. Se os atributos declarados da vítima não contiverem valores úteis, a alimentação ainda ocorre e o ganho numérico é zero conforme o arredondamento canônico.

## Fragilidade física e metálica do Elfo

A ficha canônica indica Frágil 1/1 permanente, Feridas Dolorosas 7/3 por feridas de armas metálicas, dano e impacto metálicos em dobro, Redução de Ataque 6/1 por força bruta e Atordoamento 10/1 quando o dano supera 10% do HP máximo por turno. O combate aplica Frágil persistente no início de cada batalha; a tag racial reconhece as propriedades de materiais metálicos listadas nos equipamentos oficiais e duplica o dano recebido, além de aplicar Feridas Dolorosas. `heavy`, `impact`, `brute-force` ou dano `crushing` representam força bruta e aplicam Redução de Ataque.

O evento `damage.received` dispõe do dano do golpe, mas não acumula todo o dano de um turno. A Soberba compara cada golpe estritamente acima de 10% do HP máximo (não `>=`) e aplica Atordoamento 10/1. Essa aproximação mantém um gatilho automático verificável; a leitura de ataque massivamente mais forte e a agregação por turno ficam pendentes até haver um contexto de combate que represente esses conceitos sem inferência de atributos.

A operação atual não possui um atributo de impacto separado do dano; dobrar o dano representa o impacto ampliado no golpe. Nenhum empurrão ou deslocamento extra foi inventado. Caso o cânone se refira a deslocamento além do dano, essa consequência física fica pendente de uma propriedade universal de impacto.

## Evento universal `action.used`

`action.used` dispara quando uma ação selecionada passa pela falha forçada; a engine já debitou seus custos, mas ainda não determinou acerto, erro, esquiva ou bloqueio. Assim, a ativação de habilidade produz efeitos mesmo se o ataque errar. No primeiro corte, o evento declara `on_self_effect` e `on_target_effect`; ambas operações passam por imunidades e pelo pipeline universal de status, efeitos energéticos diretos recebem o modificador de potência/duração do alvo, e um custo em status só é removido quando o efeito é aplicado. Usos com custo insuficiente, alvo imune ou status atual mais potente não consomem o custo nem contam contra `maxUsesPerCombat`. O registry rejeita outras operações nesse evento até que possuam uma consequência de execução equivalente.

Elfos usam o evento para receber Carga 4/2 ao ativar habilidades de Luz, mesmo em erro. `damage.dealt` aplica ao alvo Redução de Defesa 2/1 e Enraizamento 2/1 se o alvo estiver marcado `base:plant` ou o golpe usar o elemento `nature`. IDs de interação iguais unem as duas condições por status, evitando duplicação quando ambas forem verdadeiras. Raças e mods podem reutilizar os dois gatilhos sem condicionais específicas no motor.

## Inimigo das Trevas do Elfo e dano composto por HP máximo

Em 05/12/2026, a ficha do Elfo foi adaptada para executar Inimigo das Trevas como ação racial automática, de alvo único e uso máximo uma vez por combate. O requisito declarativo `requires-charge-20` usa a Potência de `core:charge` e desconta 20 antes da ação; a ação fica inelegível enquanto não houver Carga suficiente. Seu dano verdadeiro é calculado como 20% do HP máximo do alvo antes dos modificadores ofensivos, arredondado para baixo. Para alvos marcados como `base:ghost`, `base:ethereal`, `base:undead` ou `base:dark_attuned`, uma condição reutilizável do `combatTag` racial aplica o multiplicador super efetivo 2× e Atordoamento 1/2. O status é aplicado pelo evento `damage.dealt`, respeitando imunidades e prioridade universal de status.

A ação remove toda categoria `buff`, o que cobre escudos e demais efeitos positivos sem enumerar IDs. `CombatAction.requirements` passa a filtrar candidatos durante seleção do alvo, permitindo que uma técnica dirigida a Espíritos/trevas escolha um alvo elegível depois de inimigos comuns e não gaste Carga em um alvo incompatível. Ataques compostos carregam a propriedade `elements`; interações elementais são avaliadas para cada elemento declarado, com multiplicadores independentes.

Para compor Luz com o elemento principal, ações podem declarar `includePrimaryAffinity`. O motor adiciona a primeira afinidade de Mana salva em `character.energy.affinities`; se não houver afinidade de Mana, usa o elemento racial escolhido. A decisão preserva a ordem de seleção já utilizada para definir a afinidade primária do ator e mantém o elemento base Luz no campo legado `element`. Não se impõe teto ao dano por fração de HP nem limite genérico de afinidades. A relação super efetiva usa o valor canônico de efetividade de +100% (2×). A ação fica disponível ao escolher a raça Elfo e a ficha mostra nome, ordem, custo de Carga e descrição; danos, remoção e efeitos são executados pelo mesmo pipeline universal usado por conteúdo de mods.

## Afinidade com Sutileza do Elfo e armas finas

A propriedade reutilizável `fine-weapon` identifica armas refinadas; o Sabre de Prata foi escolhido como primeiro item oficial para tornar a característica obtenível sem exigir um novo sistema de qualidade de itens. A tag racial aplica a operação declarativa `attack_stat_modifier` apenas quando o ataque carrega essa propriedade. O bônus de +20% é representado por +0,2 ao multiplicador crítico; os +20 de Letalidade são 20 pontos de `resistance_penetration`, mesma escala por Potência implementada no efeito universal `core:lethality`. Assim o bônus vale só para o golpe com arma fina e permanece reutilizável por armas e mods futuros.

## Soberba élfica e ataques de força massiva

O texto canônico distingue ataques de força massiva do limiar de dano por golpe. Para preservar a diferença, a propriedade reutilizável `mass-strength` aplica Atordoamento 10/1 sem depender do percentual de HP, enquanto `heavy` sozinho não é suficiente. O Malho de Ferro recebe `mass-strength` como exemplo oficial e obtenível. A mesma propriedade pode ser usada por conteúdo e mods.

## Percepção Natural do Elfo

A ficha só descreve sentidos e percepção naturais, sem intensidade ou lista de alvos. A adaptação revela inimigos com as tags existentes `base:invisible` ou `base:camouflaged` no evento `targeting.check`, antes que o motor avalie os gates de seleção. Isso cria um efeito direto no combate sem conceder acerto automático; a infraestrutura `reveal_target` pode ser usada por qualquer raça ou mod.

## Penalidade élfica por derrota profana

A ficha determina Redução de Ataque 2/1 permanente após derrota para um profano, até vencer aquele adversário, acumulando até 8/1. Como o conteúdo atual não tem um marcador universal `profane`, a adaptação usa `base:demonic`, que já identifica inimigos demoníacos no catálogo. O evento genérico `combat.loss` aplica o status reutilizável `race:elf-profane-defeat-penalty`; `status_stack` acumula Potência em passos de 2 até 8 e registra contribuições por `speciesId`, o ID estável da definição do inimigo. Ao derrotar uma fonte com esse ID, a expedição remove apenas a contribuição dela. As contribuições persistem em `persistentCombatEffects` no save, sobrevivem à morte e são apresentadas na ficha. IDs de definição são a identidade estável disponível entre encontros offline; inimigos gerados sem ID próprio são tratados como a mesma fonte de conteúdo.

## Desprezo pelo Rebuscado do Anão

A ficha canônica aplica Redução de Ataque 6/1 enquanto o Anão usa uma arma refinada. O `combatTag` racial avalia `action.used` e a propriedade universal `fine-weapon`, aplicando `core:attack-reduction` antes do acerto ou erro. Como esse status reduz o dano em 10 por Potência, cada golpe refinado perde 60 de dano pela regra já usada em outros conteúdos; a propriedade também funciona para ações de armas futuras e mods, sem identificar itens individuais no motor.

## Sem Vínculo do Anão

A ficha canônica declara que Anões não recebem vantagem mágica direta e aprendem feitiços mais lentamente, mas não quantifica a velocidade. A adaptação inicial reduz a 0,5 o XP de Magia recebido em atividades com skill `magic-skill`, arredondando para baixo junto com os multiplicadores de Prodígio. O valor é configurável em `activityBonuses` no registry racial; não cria bônus mágico direto nem ramificação por raça no motor. A sessão oficial `spell-research` e a reconciliação repetida verificam o ganho e sua idempotência.

## Movimentos finos do Anão

A ficha canônica limita aceleração fina a 40% da Velocidade no primeiro turno e acrescenta 20 pontos percentuais por turno posterior; acelerações explosivas são isentas. `race:dwarf-fine-step` acumula o status persistente `race:dwarf-fine-movement` por `action.used`, até quatro estágios. Como a simulação idle resolve eventos por ações e agenda o próximo movimento, os estágios representam 40%, 60%, 80% e 100% da Velocidade normal, traduzidos nos multiplicadores de intervalo 2,5, 1,667, 1,25 e 1. Só ações marcadas `fine-movement` recebem o modificador; demais ações e propriedades de explosão mantêm o tempo normal.

Para permitir conteúdo declarativo com modificadores não lineares por Potência, `CombatStatusModifier.valueByPotency` define valores diretos por estágio e repete o último valor se uma configuração não definir teto. A imunidade a buffs de Velocidade também é declarativa: `has_status_modifier` identifica modificadores de atributo e reduções de intervalo de ação; `status_modifier_immunity` remove apenas o modificador que acelera Velocidade ou a cadência ao aplicar um status. Assim, uma aura composta preserva força, resistência, cura e dano enquanto a Velocidade permanece intacta. `core:haste` e `core:speed-increase` continuam rejeitados integralmente. A altura máxima de 1,40 m é apresentada na ficha racial; personagens ainda não possuem campo numérico de altura, portanto não existe validação individual de medida nesta adaptação.

## Propagação da Tragédia de Dante do Nephalem

O texto canônico diz que tragédias atingem o Nephalem e quem está próximo, sem definir raio nem se cada pessoa recebe o mesmo debuff. A adaptação copia o debuff recebido, com sua duração já dobrada, a entidades vivas a uma unidade Manhattan do Nephalem. Cada receptor resolve imunidades e duplicatas pela regra universal de status: imunidade bloqueia a cópia e uma instância de Potência maior é preservada. A regra declarativa `copy_status` aceita alcance Manhattan, escopo `all`, `same_side` ou `opposing_side`, e propagação recursiva opcional; valores omitidos usam alcance 1, todos os lados e sem recursão. O Nephalem declara explicitamente alcance 1, todos os lados e sem recursão. Quando um mod ativa recursão, cada entidade só recebe uma instância enquanto a regra universal preserva status duplicados de Potência igual ou menor, encerrando a cadeia sem limite artificial. A cópia e o controle de alvos usam o mesmo evento universal de aplicação de status e podem ser reutilizados por outras raças e mods.

## Anjo Caído do Nephalem: desejos sacrificiais e decadência offline

Em 05/12/2026, os quatro desejos do Anjo Caído passaram a conceder buffs executáveis permanentes. Como o cânone não enumera os desejos, o jogador escolhe uma definição de status da família configurada; cada benefício precisa ser único e passa pelo mesmo carregamento de efeitos usado em combate. Cada desejo consome uma asa e um item valioso, habilidade conhecida ou memória nomeada. O descarte de item remove uma unidade do inventário; o de habilidade também a remove da prioridade de construções. Memórias são custos narrativos declarados pelo jogador e não alteram dados além do registro do sacrifício.

O cânone não especifica valor mínimo, frequência ou fração de perda. Os defaults iniciais são 10.000 Fragmentos para objetos, 24 horas após o quarto desejo e redução de 10% de cada atributo físico por ocorrência, arredondada para baixo. São valores configuráveis em `racialMechanics.sacrificialWishes`. A quarta asa trava ganho de níveis, distribuição de pontos e treinamento. A decadência é reconciliada pela sessão offline, atualiza HP máximo e causa morte quando qualquer atributo físico chega a zero; a regra persiste no save pela extensão do personagem sem exigir aumento da versão do formato.

## Síndrome da Oni-potência do Nephalem: convicção e campo gravitacional

O cânone afirma que a distorção próxima de espaço, tempo e gravidade cresce com a convicção, mas não define escala nem cadência. A adaptação concede uma Potência persistente de `race:nephalem-conviction` após cada vitória. Em cada `environment.tick` do Nephalem, o tag universal `area_effect` seleciona inimigos vivos a até três unidades Manhattan, puxa-os em uma unidade base mais uma por stack e aplica Lentidão e Enraizamento com Potência base 1 mais uma por stack. As durações iniciais são 1/1; imunidades são avaliadas por alvo, e a resistência universal a deslocamento pode reduzir ou impedir a atração. A Lentidão mantém seu teto próprio de Potência 9; Convicção e Enraizamento não recebem teto adicional. Raio, atração, escala e duração inicial são configurações da tag, não regras codificadas para a raça no motor. `combat.victory`, `status_stack` e `area_effect` são operações reutilizáveis por conteúdo futuro.

## Prodígios: tempo real de treino e percepção sem reação

O texto recebido lista +100 pontos, treinos 2× mais rápidos, +20% de ganho, requisitos de aprendizado reduzidos pela metade e percepção de ataques até 2× mais rápidos, explicitando que percepção não garante reação nem esquiva. O nível 20 para reivindicar um arquétipo é um marco configurável da adaptação; a escolha é única, pode ser feita por qualquer raça e concede os pontos no momento do despertar. “Um em um milhão” permanece uma descrição de raridade do lore: como ainda não há eventos Heroicos de obtenção, um marco configurável previsível evita que um sorteio impeça o acesso permanente ao sistema. O multiplicador 2× agora reduz a duração armazenada de sessões que treinam atributos, enquanto +20% altera o ganho por sessão. A duração originalmente pedida fica junto à sessão no save para a fila continuar editável; sessões antigas sem esse campo mantêm sua duração original. Requisitos numéricos de nível e maestria em técnicas energéticas são arredondados para baixo sem um limite mínimo adicionado; afinidade, número exato de afinidades e reino são condições qualitativas e permanecem iguais. A percepção registra no evento de combate quando a velocidade atacante está acima da do Prodígio e dentro do multiplicador declarado, sem alterar acerto, evasão ou escolha de ação. Os arquétipos específicos iniciais são adaptações configuráveis: Intelectual recebe +50% XP de skill, Emissor custa 50% menos energia e Físico amplia atributos físicos de combate em 20%.

## Trabalho Duro humano em sessões e forja

A ficha humana declara multiplicador de produção ×3 para as profissões registradas. Esse bônus passa a valer também para receitas cuja `skillId` tenha um `activityBonus` racial, multiplicando `resultQuantity` depois de pagar os insumos; os eventos de item criado/adquirido registram o total resultante. O motor consulta apenas o registry da raça pela skill da receita, sem uma condição especial para Humanos. Valores fracionários seguem o arredondamento universal para baixo; quantidades fora do intervalo inteiro seguro ou menores que 1 são rejeitadas antes de mutar o save. Talentos autorais estão descritos na decisão seguinte; as três limitações sem escala numérica permanecem descritivas.

## Talentos autorais Humanos

O cânone define slots nos níveis 1, 200, 500 e 700 e um Talento inicial adicional para Prodígios, mas deixa os efeitos e seus valores a cargo do personagem. A adaptação registra quatro slots configuráveis e um slot extra que se torna elegível quando o Humano escolhe um arquétipo de Prodígio no jogo. Cada criação recebe nome e descrição exclusivos no save; as operações disponíveis inicialmente são bônus físico permanente, multiplicador de treino físico e multiplicador de XP para uma skill existente. Seus valores são definidos pelo jogador por Talento, sem teto de balanceamento, e cada efeito usa os caminhos universais de ator de combate, sessão offline ou XP/crafting. Essa adaptação deixa aberta a autoria por conteúdo de mods e não simula cópia de Talento por mimetismo. Elo Fraco, Biologia Comum e Magicamente Ineficazes permanecem apenas descritivos porque o texto não estabelece efeitos numéricos.

## Mente Colmeia — percepção emocional

Na adaptação ao combate automático, status mentais declarados em Slimes próximos são sinais de sofrimento ou controle emocional. Se o Slime não tem foco compartilhado de um líder elegível, ele passa a priorizar o inimigo que aplicou um dos status configurados. A lista de status, a tag da raça, o alcance e a liderança são dados declarativos; alvos forçados continuam acima dessa escolha. Esta regra torna a percepção emocional útil para proteger aliados e deixa conteúdo equivalente disponível a mods.

## Invisibilidade e travessia de barreiras de Sem Afinidade

Incompletos e Restrição Celestial recebem as tags universais `base:invisible` e `energy:unaffiliated-invisible`. A invisibilidade comum admite rastreamento/revelação como contrajogo; a ausência de Sem Afinidade acrescenta um portão separado que continua bloqueando ataques direcionados mesmo quando o atacante tem essas propriedades. Ataques em área ainda podem acertar porque não precisam localizar uma presença. A `regionAccessBypassTags` declarativa permite ignorar pré-requisitos regionais de lugares com `mystical-barrier`, preservando o nível exigido pela região; isso adapta a travessia da barreira para expedições, lojas, missões e atividades offline.

## Aptidão Intuitiva de Sem Afinidade

Os estágios Incompleto e Restrição Celestial declaram `requirementMultiplier: 0.5`. Pré-requisitos numéricos de skills e técnicas são multiplicados por esse valor e arredondados para baixo; o produto se acumula multiplicativamente com Prodígio. A regra alcança pré-requisitos de skills em atividades, receitas e compras, níveis de ações de combate e maestria/nível de técnicas energéticas. Requisitos qualitativos como afinidade, contagem de elementos e reino continuam intactos. A maestria com qualquer arma permanece para a integração de proficiência de armas, pois o modelo atual ainda não tem essa dimensão.

## Restrição de ações energéticas de Sem Afinidade

O cânone proíbe usar Mana e Aura, salvo por armas físicas, mecânicas ou passivas. Os dois estágios declaram `combatActionRules` no registry de energia. O ator bloqueia propriedades e custos explícitos `mana`, `aura`, `chi` e `spirit`, inclusive em ações sem custo; propriedades `physical-weapon`, `mechanical-weapon` ou `passive-weapon` isentam a ação. A propriedade genérica `energy` não basta para bloquear uma ação, pois técnicas raciais como o Sopro Elemental de Dragão usam Energia própria e custo de Carga, sem consumir Mana ou Aura.

A regra é derivada do estágio salvo, executada pelo mesmo seletor de ações em combate automático e sessões offline e exposta na ficha energética. O schema valida a forma da regra para extensão por conteúdo/mods. Os nomes das propriedades de exceção são o contrato inicial configurável do jogo; ações de mods que usam Mana/Aura devem declarar a propriedade ou custo correspondente.

## Escolhidos pela Morte da Restrição Celestial

O cânone permite que usuários da Restrição Celestial continuem se movimentando em gravidade e espaço adversos, inclusive tempo parado e domínios, sem quantificar intensidade. A adaptação idle adiciona multiplicadores de intervalo de ação e distância de deslocamento a `CombatEnvironment`, reutilizáveis em expedições e mods. Os defaults são configuráveis por ambiente: `time-distortion` ×2, `time-stop` ×100, distorção gravitacional/espacial ×0,5 na distância e `spacetime-domain` aplica ambos. As quatro atividades de Caelum declaram o fator temporal ×2.

A tag declarativa `energy:unaffiliated-chosen-by-death`, ativa somente no estágio Celestial, ignora o multiplicador temporal nos hazards `time-distortion`, `time-stop` e `spacetime-domain`, e ignora o multiplicador de deslocamento em `gravity-distortion`, `spatial-distortion` e `spacetime-domain`. Os valores explícitos do ambiente substituem os defaults e continuam configuráveis por mods. Resistência ambiental não concede imunidade a dano nem a efeitos de status que não venham desses multiplicadores.

## Prenúncio instintivo da Restrição Celestial

A ficha canônica informa premonição contra ataques surpresa, mas não define quantidade, chance ou consequência. A adaptação prepara no início de cada combate uma carga de `energy:unaffiliated-premonition`; a primeira ação com propriedade `surprise` que acertaria a Restrição Celestial consome a carga e produz uma evasão reativa. Ataques com a propriedade `inevitable` ignoram a reação. A Form Incompleta não recebe o traço. `core:quarry-stalker` resolve seu Salto de emboscada como ataque em área marcado `surprise`; a adaptação permite que a ação acerte alvos sem presença detectável e ativa o Prenúncio sem permitir ataques diretos contra o Incompleto/Celestial invisível. O marcador da ação e o uso único por combate são configurações declarativas; o motor compartilha `on_combat_start_effect` e `forced_evasion` com o conteúdo de mods.

## Mobilidade vertical e travessia

A ficha descreve voo para Fantasmas, Fadas e Yordles, e salto aéreo/caminhada em paredes para Restrição Celestial, mas não quantifica movimento em um mapa de combate idle. A adaptação preserva as capacidades como requisitos de acesso de atividades: a Escadaria das Nuvens aceita voo ou caminhada em paredes; a rota externa da masmorra aceita voo ou salto aéreo. O schema universal permite anyOf e allOf, então futuras atividades e mods podem declarar travessia sem adicionar condicionais por raça. As sessões verificam o requisito ao enfileirar e na reconciliação; níveis e pré-requisitos regionais continuam sendo aplicados.

## Digestão orgânica do Slime

O Slime pode selecionar `Digerir` para consumir uma unidade de qualquer item marcado com a propriedade declarativa `organic`; a regra racial configura essa propriedade e restaura até 10 HP por unidade. O valor é configurável porque a ficha canônica descreve digestão de matéria orgânica, mas não quantifica cura. A recuperação usa o HP de combate persistido, respeita o máximo derivado de Vigor, registra os eventos normais de consumo/restauração e sobrevive a saves/reaberturas. A ação não aplica multiplicadores de Alquimia ou implantes, pois representa fisiologia racial, não uma poção ou consumível preparado. Digestão é uma ação opcional: não cria necessidade de alimento nem penalidade por abstinência; o Slime também não precisa dormir. Itens orgânicos brutos e alimentos marcados podem ser digeridos sem perder suas outras funções consumíveis, como a carne humana que ainda satisfaz a necessidade do Oni. Travessia por aberturas e interações de composição continuam dependentes de geometria e dados de composição.

## Presa Natural do Feral

Presa Natural reage a ataques marcados `mass-strength`, a ataques marcados `effective`/`super-effective` e a modificadores de dano efetivos executados pelo motor, a dano final estritamente superior a 15% do HP máximo, ou a um atacante pelo menos 50 níveis acima. A diferença de nível usa a condição universal `gte_field` com `offset`, disponível também nos schemas de tags raciais e de inimigos. O dano efetivo fica exposto como contexto declarativo `effectiveDamage`; relações elementais que aumentam dano, como a fraqueza elemental 2×, qualificam o gatilho.

Cada gatilho aplica Medo (`core:terror`) 15/1 e Frágil (`core:fragile`) 7/1. A duração mental ×2 da raça torna o Medo ativo por dois turnos do Feral. Frágil é persistente durante o combate e usa o escopo universal `combatOnly`, removido depois das reações de vitória/derrota; a remoção fica registrada na última entrada de combate. `on_self_effects` permite declarar vários estados para um gatilho, e o motor avalia imunidade e prioridade de cada status separadamente. Dano de exatamente 15% não aciona a condição `gt`; imunidades existentes permanecem válidas. A raça ainda permanece parcial por interações fisiológicas e ambientais específicas da espécie que não têm implementação neste checkpoint.

## Lado Animal, Impulso Selvagem e instintos sociais do Feral

Em 06/12/2026, o painel racial passou a guardar a espécie, a descrição corporal, um modificador inteiro de atributo físico configurado pelo jogador, o nome/descrição de uma habilidade e seu atributo ofensivo. Essa habilidade é adaptada como ataque natural automático, com dano inicial de 3,5 por ponto do atributo escolhido; o atributo corporal pode receber qualquer inteiro seguro, inclusive negativo, pois o cânone não define escala ou limites. Descrições continuam sendo texto de autoria do jogador, enquanto o modificador e o ataque produzem consequências mecânicas. Saves antigos sem `feralProfile` seguem válidos.

Ferais com nomes de espécie iguais após trim, lowercase e normalização de espaços compartilham o foco de alvo quando estão a uma unidade Manhattan ou menos; a coordenação reutiliza `sharedTargetFocus` com `allyGroupPath` e líder de maior nível. As ações criadas pelo jogador permanecem individuais e não podem ser copiadas. O Instinto de Perigo reutiliza `base:beast`, que já revela alvos invisíveis/camuflados e percebe armadilhas.

O jogador escolhe Necessidade de Bando ou Hábito Solitário. A primeira penaliza cada ação ofensiva usada sem outro aliado vivo; a segunda penaliza cada ação ofensiva quando há mais de um aliado vivo que não consta dos IDs íntimos escolhidos. A contagem exclui o próprio Feral, portanto ele e um companheiro satisfazem o requisito de duas pessoas. Os efeitos por ataque são Frágil 2/1 e Redução de Ataque 2/1; `action.used` aplica a consequência mesmo quando o ataque erra.

Ao ativar Impulso Selvagem com quatro Cargas, `race:feral-animal-side-surge` duplica o modificador corporal e multiplica por dois o dano de ações com propriedade `animal-side`. Os modificadores são mecânicas de status universais declaradas por caminho do ator e propriedade de ação; qualquer conteúdo pode reutilizá-los. Os sentidos declarados pelo jogador não alteram regras adicionais além da percepção bestial compartilhada, pois a ficha não define efeitos numéricos separados para cada espécie.

## Silêncio e Desarme em ações universais

Em 06/12/2026, a validação comportamental do catálogo revelou que Silêncio verificava ações de energia e Tributo apenas por custo explícito ou propriedades exatas. A regra agora também bloqueia qualquer propriedade `requires-charge*` ou `tribute-*`, inclusive ações que consomem Carga sem custo de recurso; a ação fica indisponível antes do consumo de Carga. Desarme também bloqueia `ranged`, porque o arco/besta selecionado é uma ação de arma normal no modelo de combate. `special_attack` e `sword_technique` continuam como exceções universais em qualquer um desses tipos.

## Armazenamento externo de Aura no reino Igual aos Céus

Em 06/12/2026, o benefício declarativo `externalChiStoragePerMinute: 10` do reino Aura Igual aos Céus passou a gerar 10 pontos de reserva Aura por minuto. Como o texto canônico disponível nomeia armazenamento externo por minuto sem definir um contêiner separado, a adaptação interpreta esse valor como acúmulo da reserva Aura consumida por técnicas; essa escolha mantém o recurso utilizável pelo combate e não acrescenta um teto. O tempo restante de cada minuto é salvo em `character.extensions`, e sessões concluídas aplicam a taxa anterior até o horário de conclusão e ativam a taxa nova somente depois de alcançar 100.000 Chi. Saves antigos iniciam o relógio no primeiro reconhecimento do reino e não recebem recursos retroativos; relógios repetidos ou regressivos não duplicam a reserva. A ficha exibe a taxa ativa e o acúmulo continua durante períodos offline.

## Benefícios cumulativos e Sentido de Aura

Em 06/12/2026, os benefícios de cada reino de Aura passaram a ser tratados como marcos: ao calcular o estado atual, todos os benefícios dos reinos alcançados são reunidos em ordem crescente de Chi; uma declaração posterior substitui apenas o mesmo campo, enquanto benefícios omitidos continuam adquiridos. Isso conserva a Coleta de Aura ×2 e o Sentido de Aura do Devoto depois do avanço para Sábio. O Sentido de Aura usa a operação declarativa reutilizável `target_gate_bypass` para selecionar alvos ocultos ou camuflados com qualquer caminho energético ativo exceto Nulo, Poder Energético positivo ou reserva não-Nulo positiva; ela não revela o alvo e não exige recurso energético restante. A ficha apresenta o requisito de Chi e os novos benefícios do próximo reino.

## Densidade de Aura no dano de ações

Em 06/12/2026, a propriedade `auraDensityMultiplier` dos reinos Sábio e Igual aos Céus estava registrada e visível na ficha, mas não alterava o combate. A adaptação aplica esse multiplicador ao dano de toda ação que declare `aura` nas propriedades da ação ou do bloco de dano. Assim, técnicas oficiais, ações compiladas de nós e conteúdo de mods compartilham a mesma regra, sem identificar individualmente raça ou técnica no motor. O dano é ajustado antes do pipeline universal de dano e segue o arredondamento para baixo; ações sem a propriedade `aura` permanecem inalteradas. Os valores e marcos seguem configurados no registry energético, sem limites adicionais.

## Sentido de Aura do Devoto: percepção e estimativa

Em 06/12/2026, a ficha canônica confirma que o reino Devoto percebe todas as energias exceto Nulo e estima a força dos adversários. A adaptação usa a condição declarativa reutilizável `has_non_nulo_energy` para reconhecer caminhos energéticos e reservas positivas, ignorando Nulo; `target_gate_bypass` permite selecionar alvos invisíveis/camuflados sem revelar sua presença visual. `estimateCombatStrength` registra a soma dos seis atributos físicos efetivos e do Poder Energético do alvo; quando o alvo não declara esse campo, a soma das reservas energéticas não-Nulo fornece a estimativa inicial. O resultado fracionário segue o arredondamento para baixo e aparece em `sensedStrengthEstimate` no log de combate. A fórmula, escolhida porque a fonte não define uma escala de força, não impõe limites e permanece disponível ao conteúdo de mods.

## Sexto Sentido de Aura e reação a pontos cegos

Em 06/12/2026, o reino Igual aos Céus passa a habilitar automaticamente `energy:aura-sixth-sense` ao atingir 100.000 Chi. A regra reativa de `attack.hit` evita toda ação recebida declarada com propriedade `blind_spot`; ataques com propriedade `inevitable` preservam a garantia de acerto do motor. Como a ficha canônica não define cargas ou limite de usos, a adaptação não consome Chi, status ou carga, e reage novamente a cada novo ataque elegível. A tag do Salto de emboscada do Rastreador da Pedreira demonstra o mesmo contrato de propriedade que pode ser reutilizado por conteúdo de mods.

Para permitir essa habilidade sem criar uma segunda operação de evasão, `forced_evasion` agora aceita configuração sem custo ou com o par completo `statusId`/`potencyCost`; as reações existentes com cargas conservam seu consumo. A ficha de Aura informa que o benefício reage automaticamente a ataques de pontos cegos.

## Ocultação de densidade de Aura em Igual aos Céus

A ficha de Igual aos Céus documenta uma Aura 100 vezes mais densa que pode ser ocultada para parecer iniciante a quem percebe energias. Como a fonte não define um controle, a interface oferece uma escolha persistente no próprio painel de Aura, disponível ao atingir 100.000 Chi. Enquanto ativa, a estimativa energética declarada pelo alvo passa a usar `floor(Chi / auraDensityMultiplier)`, apresentando 1.000 Chi para um personagem com 100.000 Chi e densidade ×100. A força real, Chi, reservas, atributos e cálculo de dano permanecem intactos. O campo separado `perceivedEnergyPower` permite que os sensores universais e conteúdo de mods usem o valor percebido sem adulterar `energyPower`.

## Recompensas de combate declaradas pelo caminho energético

Em 06/12/2026, as fichas de energia passaram a poder declarar `combatRewards`, regras reutilizáveis por combates simulados e conteúdo de mods. Cada regra escolhe estado final do oponente, condição de caminho energético e uma fórmula de valor fixo ou fração do Poder Energético do oponente; valores fracionários arredondam para baixo e são agregados por atributo antes de atualizar a personagem. Aura declara +100 Chi por inimigo não-Aura eliminado, 20% do Chi do usuário de Aura morto e 10% do Chi de um usuário de Aura banido ainda vivo. A ficha distingue “derrotar” e “eliminar”, mas não diz se os percentuais se acumulam: neste RPG idle, morte concede somente 20% e banimento sobrevivido concede somente 10%, evitando duplicar o mesmo prêmio. Derrotas, sobreviventes e aliados não pagam recompensas. O ganho usa o pipeline normal de treino energético, atualiza Chi e reserva Aura e persiste após reconciliação offline.

## Escamas e transformações do Dragonborn

A ficha de Dragonborn no Notion descreve Proteção natural 1/1 e três estágios de Escamas: 2 Fúria concede Proteção 3/3; 4 Fúria concede asas, Proteção e Pressa 4/4; 6 Fúria concede forma híbrida, Aumento de Cura, Proteção e Pressa 6/6, com manutenção de 2 Fúria por turno. A ficha da personagem persiste a forma escolhida, mas a ativação permanece automática durante o combate: uma ação declarativa de guarda exige a forma selecionada e a Potência mínima de Fúria, consumindo o custo pela regra universal `actionRules`.

A proteção natural começa no combate. As formas aladas acrescentam `base:flying` enquanto o status de transformação estiver ativo, o que também habilita travessia de voo em atividades compatíveis; a expiração restaura as tags anteriores do ator. A Forma Híbrida usa `status_consume` no `turn_end`: consome 2 Fúria por turno próprio e, se não puder pagar, remove a transformação e apenas os status de Proteção, Pressa e Benção originados por ela. Benção representa Aumento de Cura usando o modificador universal de cura recebida e força de escudo. A Fúria continua sujeita à própria perda canônica no fim dos turnos.

Os thresholds e efeitos vêm da ficha, sem criar níveis adicionais de desbloqueio ou limites de balanceamento. Formas e operação permanecem declarativas; `racialForm` é um dado de combate genérico exposto às condições de ações, e `status_consume` pode ser reutilizado por qualquer status oficial ou de mod. A raça permanece parcial enquanto os demais traços Dragonborn não estiverem integrados.

## Dependência de Energia do Dragonborn

A ficha define Frágil 1/1 depois de mais de dois turnos sem Fúria ou Carga; recuperar 1 Fúria ou 4 Cargas consome o recurso para limpar debuffs. O combate idle conta ciclos próprios concluídos: três ciclos consecutivos sem Fúria com Potência ≥1 nem Carga com Potência ≥4 ativam Frágil. Cada ciclo adicional acumula uma Potência, respeitando o máximo canônico de Frágil. O contador de ausência reinicia quando qualquer um dos limiares está presente.

Se Frágil estiver ativo quando o Dragonborn recuperar um limiar, a operação consome 1 Fúria primeiro; se não houver Fúria suficiente, consome 4 Cargas. Essa ordem configurável resolve o caso em que ambos existem. A limpeza remove todos os efeitos da categoria `debuff` do Dragonborn, já que a ficha deixa o escopo em aberto; quando ainda não há Frágil, nenhum recurso é gasto para preservar a intenção de consumir energia para efetivamente limpar debuffs. A operação universal `status_dependency` acompanha o contador por chave em `AppliedCombatEffect`, acumula o status configurado e executa a recuperação declarada, sem identificar a raça no núcleo. Os demais traços Dragonborn continuam incompletos.

## Tiara Dracônica do Dragonborn (06/12/2026)

- **Fonte canônica:** a ficha Dragonborn diz “Tiara zera Fúria”; não define slot, forma de obtenção ou preço.
- **Adaptação implementada:** a Tiara Dracônica ocupa a cabeça, pode ser comprada na Loja de Fragmentos por 80 Fragmentos e, se equipada por um Dragonborn, bloqueia formas que exigem Fúria e remove o status de Fúria ao fim de cada turno próprio.
- **Operação universal:** `status_remove` recebe o ID do efeito a remover e um gatilho permitido (`turn_end` ou `action_start`); preserva demais efeitos e pode ser reutilizada por conteúdo JSON/mods. A regra de equipamento e a seleção de formas ficam declaradas na tag racial, sem identificação específica no runtime.
- **Justificativa:** a remoção contínua representa o “zera” dentro de um combate idle automático e impede o personagem de acumular Fúria para usar as formas; o slot de cabeça torna a contrapartida explícita e substituível.
- **Valores configuráveis:** preço 80 e venda 40 Fragmentos são valores iniciais para tornar a Tiara obtível pela economia existente. A fonte não os prescreve.

## Herdeiros de um Trono do Dragonborn (06/12/2026)

- **Fonte canônica:** Dragonborn não fazem votos divinos/profanos nem recebem benefícios diretos, mas podem cooperar indiretamente.
- **Adaptação implementada:** ações com `divine-vow` ou `profane-vow` são bloqueadas pela regra racial declarativa. Buffs recebidos diretamente de ator marcado `base:divine` ou `base:profane` são recusados; status negativos ainda podem atingir o Dragonborn e suporte de aliados sem essas tags permanece válido.
- **Operação universal:** `action_property_forbidden` bloqueia ações por propriedade sem impedir outras ações do mesmo tipo. As tags de fonte e a regra de imunidade a buffs são contratos declarativos para raças e mods.
- **Justificativa:** propriedades explícitas diferenciam votos de outras ações de suporte, preservando a cooperação indireta descrita pela ficha. O combate ainda não modela uma fonte de bênção divina como sistema próprio, então os marcadores permitem que conteúdo futuro seja exercitado pelo mesmo contrato sem condicional por raça no runtime.
- **Escopo da imunidade:** benefícios de combate atualmente são representados por status de categoria `buff`; a regra bloqueia essa categoria de fontes diretas identificadas, sem inventar proteção contra efeitos negativos.

## Duração do backlash da Garra Elemental do Dragonborn (06/12/2026)

A ficha canônica mantém Confusão 1/1 no Dragonborn ao fim de cada turno próprio até o encerramento da luta. A regra declarativa da Garra aplica `race:dragonborn-backlash` como status `persistent` e `combatOnly`; a operação `turn_end` aplica `core:confusion` sem um `maxDuration` de quatro turnos. A limpeza própria do combate encerra o backlash ao fim da luta.

A versão anterior terminava após quatro turnos e contrariava o texto canônico. O teste integrado avança uma luta além desse limite, verifica que o backlash continua ativo e conta as aplicações repetidas de Confusão.

## Devoração de energia do elemento racial escolhido (06/12/2026)

A ficha canônica permite absorver ataques energéticos mais fracos, restaurar energia igual ao dano e receber Benção 7/1 uma vez a cada três turnos, “livre para ataques do próprio elemento”. Como não define se “livre” remove o intervalo ou o custo, a adaptação interpreta a frase como exceção de intervalo: ataques mágicos marcados como energia do elemento racial escolhido podem ser devorados sem cooldown; ataques de outros elementos continuam limitados a uma absorção a cada três ações próprias. O dano continua precisando ser menor que o Poder Energético.

A exceção permanece declarada no tag racial e compara `damage.element` com `defender.racialElement`, separado das afinidades de Mana. As regras compartilham a interação de absorção; a regra sem cooldown tem preferência quando o elemento corresponde. Um teste integrado consome primeiro o intervalo com um elemento diferente e verifica a absorção seguinte do elemento racial.

- **Exclusões de recuperação de status:** `status_dependency` aceita `recoveryExcludedStatusIds` para preservar efeitos que não devem ser removidos pela limpeza genérica de categorias. A Dependência de Energia Dragonborn exclui `race:dragonborn-backlash`: a recuperação remove Frágil e outros debuffs, mas não interrompe a Confusão aplicada até o fim do combate.

- **Técnicas derivadas Dragonborn:** o traço da Garra Elemental usa o editor universal de nós. Ao escolher Fogo, Água, Terra ou Ar na ficha, a ação libera os nós de origem, tipo escolhido, golpe e dano correspondentes; o jogador monta, valida, salva e equipa a técnica como construção `technique`, e o compilador existente a executa em combate automático e expedições. A ficha não fixa custo nem formato das derivações, então o grafo permanece configurável e não recebe uma fórmula ou custo inventado. O schema e o registry validam a ação de origem e os nós declarados, mantendo a capacidade disponível a conteúdo de mods.

## Mótsognir do Anão — Fragmentação nos golpes pesados seguintes (06/12/2026)

A ficha canônica de Anões especifica que o primeiro acerto com arma pesada aplica Ruptura 20/1 e Atordoamento 1/1; os golpes seguintes aplicam Fragmentação 7/3. A tag declarativa já separava o primeiro uso com `maxUsesPerCombat` do efeito posterior via `requiresUsedRule`, porém o segundo efeito apontava incorretamente para `core:fragile`. Corrigi apenas o ID de status para `core:fragmentation`, mantendo potência, duração, gatilhos, ordem e operação universal. Os testes de combate confirmam a sequência com um personagem Anão equipado com maça pesada, garantem que Frágil não é aplicado e verificam as três ativações máximas de Proteção por combate.

### Validação do checkpoint Mótsognir (06/12/2026)

1.205 testes em 65 arquivos; cobertura V8 100% — statements 7.125/7.125, branches 7.698/7.698, functions 1.696/1.696 e lines 6.448/6.448. ESLint, Prettier, registry/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local de 15.660.909 bytes, SHA-256 `0ac9f183719e37de497459d1612d958c0bf22dd28ce8ca67cdf7710e6f9b5be8`.

## Arma de Dúrrin — mitigação de dano interno (06/12/2026)

A ficha do Anão especifica que armaduras mitigam danos internos, mas não informa o percentual. O RPG idle marca esses danos com a propriedade reutilizável `internal` e consulta `corporeal-armor` nas propriedades declarativas de qualquer equipamento equipado. A tag racial aplica multiplicador 0,5, uma configuração inicial explícita que pode ser ajustada no JSON quando houver um valor canônico; a mitigação de canal física/mágica do item continua no estágio de defesa normal. A condição universal `has_equipment_property` avalia propriedades de itens equipados e também pode ser usada por conteúdo de mods. A ficha também define Proteção 2/1 com armadura, 3/1 com armadura e escudo, 1/1 só com escudo. A adaptação aciona essa Proteção após um golpe recebido; a duração usa a regra normal do status. Um escudo de ferro craftável ocupa o slot secundário e permite alcançar os três casos. Testes confirmam dano interno, Proteção para cada combinação, propriedade espiritual/âncora nas armas e criação/equipamento do escudo. A Arma de Dúrrin e a Fase 4.1 seguem parciais enquanto os outros traços ainda estão em auditoria.

## Validação do checkpoint Arma de Dúrrin (06/12/2026)

1.209 testes em 65 arquivos; cobertura V8 100% — statements 7.129/7.129, branches 7.712/7.712, functions 1.697/1.697 e lines 6.452/6.452. ESLint, Prettier, typecheck, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. O build web emite avisos conhecidos para o crypto externalizado pelo jeep-sqlite e para o bundle principal de 1.507,94 kB; não impediram o build. APK local de 15.662.102 bytes, SHA-256 `efcb2cf90393f2ab3751394462c1b4f6e5f72e74b1106636406c7216f35a8f85`.

## Casca Vazia da Besta — classificação de status mental (06/12/2026)

O registro canônico define o efeito, sem enumerar quais status são mentais. A adaptação marca `core:confusion`, `core:illusion-dot`, `core:taunt`, `core:mental-control`, `core:terror`, `core:charm`, `core:illusion-cc` e `core:madness` com `mental-negative`, usando os oito estados antes enumerados explicitamente pela regra da Fada. A Fada e a Besta agora leem o mesmo marcador em `status.mechanics.tags`, validado pelo schema, então status de mods podem participar sem alterar o motor.

`race:beast-empty-shell` reage a `status.incoming` e `status.applied`. Aplica duração ×0,5 a categorias `buff` e `energy-buff` quando fonte e alvo diferem; assim cobre buffs recebidos e concedidos e exclui autoaplicações. Ao receber um status `mental-negative`, aplica Potência ×2 e Duração ×2. O arredondamento e o piso mínimo de 1 permanecem os do motor universal.

## Luz Morrendo da Besta — marca inicial de Presa (06/12/2026)

Como a ficha define uma Presa singular, Luz Morrendo é uma ação de suporte racial automática com seleção normal de inimigo, prioridade configurável pela política racial e limite de um uso por combate. Aplica `race:beast-prey-mark` com Potência 1 e Duração 99 turnos; o status usa a expiração comum e fica identificado por uma tag reutilizável. A adaptação de relógio ocioso usa turnos de combate para permitir resolução em sessões offline. Este checkpoint implementa somente a marca inicial. O aumento de Potência enquanto a Besta não ataca, o consumo ao atingir a Presa, o Aumento de Ataque, a Carga e o rastreamento/transporte ainda não estão concluídos e não são considerados parte funcional desta entrega.

## Luz Morrendo da Besta — crescimento, foco e conversão (06/12/2026)

A marca da Besta usa as operações e gatilhos universais. `source_idle_stack` registra o contador de ataques da fonte e acrescenta Potência no turno da Presa se ele não mudou; ataques contam mesmo quando erram ou são bloqueados, pois a condição canônica é a Besta não atacar. A seleção automática prefere somente uma marca cuja `sourceActorId` corresponde à Besta que está agindo.

Ao acertar a própria Presa, `status_exchange` remove a marca independentemente de o atacante aceitar ou não as recompensas. A Potência removida vira a mesma Potência de Aumento de Ataque e concede uma Carga stackable. Como a ficha não informa a quantidade de Carga nem a duração do bônus convertido, a adaptação inicial concede 1 Carga e usa Duração 1 para Carga e Aumento de Ataque, valores configuráveis no JSON e coerentes com os formatos `1/1` do catálogo. Potências permanecem sem teto adicional; o status Presa declara Duração máxima 99.

O relógio ocioso foi mapeado para o fim de cada turno da entidade marcada. Isso produz passos determinísticos em combate e continuação offline e interrompe o crescimento quando o contador de ataques avança. A busca por localização exata e o transporte até o alvo ainda não têm um contrato canônico no modelo de navegação; permanecem pendentes em vez de serem convertidos em alcance/teleporte de combate presumido.

### Validação deste checkpoint (06/12/2026)

1.250 testes em 65 arquivos; cobertura V8 100% — statements 7.291/7.291, branches 7.918/7.918, functions 1.721/1.721 e lines 6.602/6.602. Typecheck, ESLint, Prettier, validação do conteúdo/changelog, build web/Capacitor, `assembleDebug` e `lintDebug` passaram. APK local de 15.671.028 bytes, SHA-256 `cf13545e079f2e71b90384cf3fe0ba679d57c59223da63aab2be86596cf755e5`.

## Deixar Melhor para Final da Besta (06/12/2026)

A regra canônica impede a Besta de matar a Presa nos quatro turnos iniciais. A adaptação conta as quatro primeiras ações próprias, pois o relógio ocioso do combate representa turnos por ação agendada; ações falhas e bloqueadas também contam como turno. O valor fica configurado em `beforeActions: 4`.

A operação universal `nonlethal_target` só se ativa para um status de marca configurado. A configuração oficial exige que o `sourceActorId` da Presa seja o da Besta que está atacando. Quando a Besta acerta e a operação `status_exchange` remove a marca, `nonlethalTargets` preserva o alvo até a janela terminar. O campo faz parte do `CombatActor` serializável e recebe cópia própria ao clonar a simulação, então a continuação offline mantém a proteção sem dividir estado mutável entre checkpoints. Outras raças e mods podem declarar o mesmo contrato e optar por aceitar marca de qualquer origem.

A checagem ocorre ao resolver dano e antes das ressurreições, mantendo o alvo com 1 HP e Tenacidade zero quando o dano seria letal. Também impede `execute_target` após o golpe, evitando que uma operação posterior ignore o limite. Não reduz dano não letal e não protege alvos sem a marca correspondente. A ficha exibe a condição; a tela de combate ainda não mostra a marca temporária do inimigo. Rastreamento/transporte, Maldade Encarnada e Assombração social/ambiental continuam pendentes.

## Dependência de extração usada pelo Capacitor CLI (06/12/2026)

O CI reportava vulnerabilidades em `cross-spawn`, `minimatch` e `tar`. `npm audit fix` atualizou as duas primeiras dentro das faixas compatíveis. O Capacitor CLI aceita `tar@^7.5.3`, faixa que ainda resolvia uma versão afetada; fixei somente essa dependência transitiva em `tar@8.0.2` via `overrides`. O CLI, sync Android, `assembleDebug` e `lintDebug` passaram no ambiente Node 24/Gradle 8.14.3, e as auditorias de dependências de produção e geral ficaram sem vulnerabilidades. O override é restrito à ferramenta de desenvolvimento Android e não participa da execução offline do jogo.

## Temor da Besta por Evolução por Confronto (06/12/2026)

O catálogo canônico permite gastar 8 Carga para aplicar Temor 20/1. Adaptei a habilidade como ação mágica automática da Besta, com prioridade configurável e seleção de inimigo que ainda não tenha Temor. A propriedade de ação `requires-charge-8` reaproveita o custo universal do status `core:charge`; o conteúdo aplica o status `core:terror` 20/1 e a operação compartilhada consome as oito unidades apenas quando a ação pode ser escolhida. O runtime normal de Temor restringe ataques contra a Besta e reduz Velocidade em 20%; imunidades continuam sob as regras universais de status.

Essa habilidade não substitui a desvantagem Assombração da ficha: animais fugirem, medo humano e dificuldade social permanecem integrações ambientais pendentes. O teste de ator de personagem usa a raça oficial e registry completo, comprova o custo/efeito com oito Cargas e comprova que sete não habilitam a ação.

### Validação deste checkpoint (06/12/2026)

1.255 testes em 65 arquivos; cobertura V8 100% — statements 7.329/7.329, branches 7.959/7.959, functions 1.723/1.723 e lines 6.638/6.638. Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, auditorias npm geral e de produção, `assembleDebug` e `lintDebug` passaram. APK local de 15.672.445 bytes, SHA-256 `5b842df35247c03348db15991c21a284be1ac2397051f258c06a9fca7c51955f`.

## Janela de presença e Carga de Luz Morrendo da Besta (06/12/2026)

A ficha pede que a Besta só use habilidades após permanecer algum tempo na caçada, sem fixar uma unidade numérica. O combate idle representa essa presença com as quatro primeiras ações próprias agendadas; ações básicas continuam liberadas, a ação de marcar Presa é preparação e habilidades raciais de combate declaram `combat-skill`. O gatilho universal `action.select` bloqueia essa propriedade até `actor.actionsTaken` alcançar quatro. A regra não lista IDs de habilidades e pode ser reutilizada por outras raças e mods.

A integração revelou que a recompensa de Luz Morrendo aplicava 1 Carga com Duração 1. A atualização de um status stackable preservava a Potência maior, mas a nova aplicação substituía sua Duração pela menor, fazendo a Carga expirar antes do fim da janela e tornando Temor 20/1 inacessível no ciclo racial normal. A recompensa agora configura Duração 99 para `core:charge`; sua operação universal ainda reduz a Duração em 1 por turno, e o recurso permanece utilizável durante a preparação. O valor é inicial e ajustável no conteúdo. A Potência, o custo de oito e a duração de Temor permanecem os definidos no registro de conteúdo.

Teste comportamental cobre ausência de Temor nas quatro ações iniciais, uso após a janela, aplicação do estado e consumo das oito unidades sem perder Carga excedente. A escolha de janela quatro e Duração 99 é adaptação configurável para a experiência idle, não uma medida numérica afirmada pela ficha do RP. Rastreamento/transporte, Maldade Encarnada e os efeitos sociais/ambientais da Assombração seguem pendentes.

### Validação deste checkpoint (06/12/2026)

1.256 testes em 65 arquivos; cobertura V8 100% — statements 7.329/7.329, branches 7.959/7.959, functions 1.723/1.723 e lines 6.638/6.638. Typecheck, ESLint, Prettier, validação de registry/changelog, auditorias npm geral e de produção, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK local de 15.673.010 bytes, SHA-256 `9458ba14e57fbb3b43412c8033b1e57dedf36e6cf73cce2a5814f9d96414e822`. A Fase 4.1 continua em andamento.

## Evolução por Confronto da Besta — golpe de quatro Cargas (06/12/2026)

A ficha permite gastar quatro Cargas para que o próximo ataque aplique Frágil 4/4 ou remova buffs. No combate idle, as ações `race:beast-confrontation-purge` e `race:beast-confrontation-fragile` representam esse próximo ataque; ambas consomem quatro Cargas somente quando escolhidas. A primeira é elegível quando o alvo possui `buff` ou `energy-buff` e recebe prioridade maior; caso contrário, a segunda aplica Frágil 4/4. O combate automático resolve a escolha pela situação do alvo e a política racial mantém as prioridades configuráveis.

Para não inventar dano base, ambas declaram `inheritBasicAttack`: o ator recebe o dano, a precisão, o intervalo e as propriedades da arma equipada ou do ataque desarmado normal; o efeito e o custo permanecem próprios da ação. O schema adiciona `includes_category` às condições universais de ações/políticas, permitindo que conteúdo selecione um alvo por categoria de status sem enumerar IDs.

Testes exercitam remoção de buffs preservando debuffs, aplicação Frágil quando o alvo não tem buffs, consumo, espera das quatro ações iniciais e dano herdado. Os valores 4/4 e a priorização automática do modo de remoção são a adaptação configurável de jogo para uma escolha originalmente ambígua entre efeitos. Detecção de medos, ilusões/disfarces por 12 Cargas, rastreamento/transporte, Maldade Encarnada e Assombração social/ambiental continuam pendentes.

## Altura do Jotun Body do Gigante (06/12/2026)

A ficha canônica determina altura mínima de 5 m e crescimento de Aumento de Ataque/Proteção, mas não especifica teto. A altura padrão é 5 m para saves antigos; o jogador pode configurá-la na ficha do Gigante sem limite máximo. Em cada metro adicional completo, Ataque recebe +1 Potência; a cada dois metros adicionais completos, Proteção recebe +1. Frações de etapa são arredondadas para baixo pelo cálculo do atributo, mantendo os valores de status inteiros. `racialMechanics.heightScaling` declara a chave persistida, mínimo, padrão e efeitos por etapa; o mesmo formato pode servir a outras raças e conteúdo de mods. O ator inicializa esses status no combate, e o incremento de Aumento de Ataque aumenta dano real. `extensions.giantHeightMeters` preserva a escolha em saves e a ausência da chave mantém o padrão canônico de 5 m.

### Validação do checkpoint Jotun Body (06/12/2026)

1.271 testes em 67 arquivos; cobertura V8 100% — statements 7.383/7.383, branches 8.015/8.015, functions 1.736/1.736 e lines 6.686/6.686 (71 arquivos instrumentados e três vazios ignorados). Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK local de 15.675.542 bytes, SHA-256 `05b417eaaa6783a1eae5d9f498d838ee20cc86827fb65bf91ec8187137f21c7a`. Este checkpoint implementa Jotun Body configurável; as outras características do Gigante e a Fase 4.1 continuam parciais.

## Efetividade dos ataques de Terra do Gigante (06/12/2026)

A ficha de Megadorza especifica ataques de Terra como efetivos, mas não fornece percentual. Adaptei efetividade para dano 1,5×, o mesmo multiplicador inicial já usado por ataques efetivos elementais e configurável no registry racial. Regras `attack.outgoing` cobrem ataques cujo elemento primário é Terra e ataques mistos em que Terra aparece em `damage.elements`, sem aplicar o bônus duas vezes quando ambos os campos incluem Terra. Essa regra altera o modificador ofensivo e continua passando pelas etapas usuais de estados defensivos, resistências e mitigação. O runtime não depende de um `if` por raça; novas raças e mods podem declarar o mesmo tipo de regra. Testes integrados confirmam que dano de Terra e da combinação Fogo/Terra supera Fogo puro.

### Validação do checkpoint Megadorza (06/12/2026)

1.271 testes em 67 arquivos; cobertura V8 100% — statements 7.383/7.383, branches 8.015/8.015, functions 1.736/1.736 e lines 6.686/6.686 (71 arquivos instrumentados e três vazios ignorados). Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK local de 15.676.097 bytes, SHA-256 `9474a73f0b33465001b3b0384a7c8b57c48e4f9f432721609d54d144bb690acf`. Os workflows do CI e Android para a implementação Megadorza passaram (runs 47682323120 e 47682319284); o próximo commit de Passo Terremoto também será validado no GitHub Actions.

## Passo Terremoto do Gigante (06/12/2026)

A ficha descreve que passos, saltos e avanços do Gigante atordoam criaturas menores no solo uma vez a cada cinco turnos; nas demais ocasiões aplicam Frágil 3/1. Como a ficha não fixa um alcance, usei uma célula adjacente no mapa de combate (`range: 1`), configurável na tag racial. O filtro exclui alvos `base:colossal`, voadores `base:flying` e atores cujo `movementState` seja `airborne` ou `flying`.

O efeito usa `action.used` com ações que declaram `movement`, e a regra de Atordoamento compartilha sua marca de uso com a regra de Frágil por meio de `cooldownFromRule`. Assim, a primeira ação e cada quinta ação de movimento aplicam `core:stun` 1/1; as quatro ações intermediárias aplicam `core:fragile` 3/1. A operação universal `area_effect`, o contador de recarga e a infraestrutura declarativa de tags são reutilizáveis por conteúdo de mod. Testes integrados verificam a cadência, os alvos e a execução de efeitos de área sem limite de uso.

### Validação deste checkpoint (06/12/2026)

1.273 testes em 67 arquivos; cobertura V8 100% — statements 7.400/7.400, branches 8.043/8.043, functions 1.737/1.737 e lines 6.700/6.700 (71 arquivos cobertos e três vazios ignorados). Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local de 15.676.903 bytes; SHA-256 `7a07a715c3d2cab2ca8b47126612fc63e330e90708098aca17985ee3ecd06ec8`. O CI passou (https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47684690101); o Android passou (https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47684604482) e publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47684604482/artifacts/16002746310), disponível até 20/12/2026.

## Lentidão Virtual do Gigante por altura (06/12/2026)

A ficha dá cinco pontos permanentes de Lentidão Virtual por metro e diz que a penalidade afeta aceleração/precisão, sem reduzir Velocidade ou ataque bruto, mas não fornece a conversão de cada ponto. A adaptação inicial configurável converte cada ponto em +1% no intervalo de ações e −1 ponto percentual na chance de acerto. O perfil `racialMechanics.heightScaling` declara 25 pontos na altura mínima de 5 m e acrescenta cinco pontos por metro completo, sem altura máxima artificial. O status racial persistente usa os alvos universais `action_interval` e `accuracy`; `accuracy` modifica a chance do ataque sem alterar o atributo de Precisão ou os modificadores de dano.

O painel do Gigante mostra a Potência de Lentidão Virtual e explica a conversão. Testes integrados comparam as alturas de 5 m e 8 m: a maior altura reduz o acerto e estende a cadência, preservando os atributos base e o dano fixo do ataque. A escolha de 1% por ponto é uma adaptação inicial, registrada porque o texto não define a conversão mecânica dos pontos virtuais.

### Validação deste checkpoint (06/12/2026)

1.274 testes em 67 arquivos; cobertura V8 100% — statements 7.401/7.401, branches 8.043/8.043, functions 1.737/1.737 e lines 6.701/6.701 (71 arquivos cobertos e três vazios ignorados). Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local de 15.677.612 bytes; SHA-256 `1effd25285480733099926ba2ea0046e3338058f8d5d65df949ced7c56677ee7`. CI passou (https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47686681367); Android passou (https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47686651207) e publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47686651207/artifacts/16002722923), disponível até 20/12/2026.

## Megadorza: Muralha de Terra automática (06/12/2026)

A fonte canônica descreve manipulação rápida de Terra e estruturas rígidas, sem definir custo, alvo, alcance, limiar, potência defensiva ou duração. A adaptação configura a técnica como uma ação automática de suporte: quando um aliado vivo está com até 75% do HP e não possui Proteção, o Gigante escolhe o aliado elegível com menos HP e ergue uma muralha. A ação usa a cadência inicial configurável de 1 segundo e aplica `core:protection` 5/3; são 50% de redução de dano por três turnos. Não há limite artificial de usos; o status ativo impede desperdício de ações enquanto a muralha protege o aliado.

A escolha usa `CombatAction`, requisitos declarativos de HP/status, prioridade racial e a operação universal de aplicar status. A UI mostra o efeito e permite ordenar a técnica junto às demais ações raciais. Um teste integrado usa ataque de área para confirmar que o aliado recebe Proteção e dano físico de 100 é reduzido para 50. Os valores são decisões iniciais configuráveis, não números canônicos.

Validação deste checkpoint: 1.275 testes em 67 arquivos; cobertura V8 100% — 7.401 statements, 8.045 branches, 1.737 functions e 6.701 lines (71 arquivos instrumentados e três vazios ignorados). Typecheck, ESLint, Prettier, conteúdo/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local de 15.678.176 bytes, SHA-256 `5fdabb3b1f3f685a169e40510c6665e0f428b55a5fdf0b9911fc70c1b9ebbea5`. O [CI passou](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47689235550); o [workflow Android passou](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47689089635) e publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47689089635/artifacts/16004520776), disponível até 20/12/2026.

## Corpo Elementar: conversão automática de Benção em defesa (06/12/2026)

A ficha determina o custo de duas Bençãos e os resultados Escudo 4/2 ou Proteção 4/2, mas não especifica a condição de escolha. A adaptação usa Escudo quando HP está em 50% ou menos e não há Escudo ativo; caso contrário, usa Proteção se ela ainda não estiver ativa. As duas ações raciais exigem `requires-blessing-2`; `core:blessing` concede esse requisito pelo contrato universal de status, e o motor só consome a Potência quando executa a ação. O limiar de HP e a regra de escolha ficam configuráveis no conteúdo declarativo. Forma verdadeira, voo, necessidades biológicas e a regra de não agressão natural de monstros ainda precisam de suas próprias integrações.

## Convite residencial do Vampiro (06/12/2026)

A ficha canônica impede Vampiros de entrar em residências sem convite, mas a atividade e o domínio não tinham propriedades residenciais. Para dar consequência jogável à regra, Apexia recebe uma expedição de combate no Solar do Clã Ferros, uma residência nova derivada da localidade canônica Clã Ferros. A recepção acontece à noite e usa dois Cães Hextech já registrados; nenhuma residência ou personagem canônico novo é pressuposto.

A expedição declara `residentialAccess`: ID estável da residência, tags de raça que exigem convite e ID do item de entrada. O acesso universal compara essas tags com a raça e exige que o item configurado permaneça no inventário. A carta não é consumida, pois representa autorização continuada; custa inicialmente 50 Fragmentos na loja permanente, valor configurável por oferta. Só entidades com as tags declaradas precisam dela, então outras raças mantêm acesso normal. O mesmo contrato funciona com novas raças e expedições de mods sem adicionar uma condição por espécie ao domínio.

O Solar e seu preço são adaptações de jogo porque a fonte não nomeia residências nem define forma de convite. A ausência de reflexos/fotografias permanece uma lacuna própria; este checkpoint não conclui a raça.

## Afinidade inata de Sangue do Vampiro (06/12/2026)

A ficha canônica dá ao Vampiro o elemento extra Sangue, sem definir alcance, forma de ataque, dano ou custo para a magia elemental. Para que a afinidade produza consequências no RPG idle, `racialMechanics.innateCombatAffinities` declara Sangue como afinidade adicional do ator. O campo é genérico para conteúdo oficial e mods, sem uma ramificação específica por raça no núcleo, e a afinidade participa de condições e interações de combate junto das afinidades energéticas.

A ação automática Chicote de Sangue usa dano mágico elemental de Sangue equivalente a 1% do HP máximo do alvo e aplica Sangramento 1/2 somente quando o alvo ainda não sangra. O Sangramento permite ativar as regras raciais já existentes de conversão por Carga e regeneração próxima. Domínio mental e Hipnose mantêm prioridade maior que o ataque, preservando as respostas de controle da ficha antes do dano. A ação não consome Mana: é parte da capacidade racial e também fica sob a supressão de poderes causada por fome. O dano e o status são valores iniciais configuráveis porque a ficha não os quantifica para o combate idle.

## Ego autoral e Superego em Aura (06/12/2026)

A documentação canônica define o Ego como manifestação pessoal e única, e registra que o jogador deve poder criá-lo; os seis estilos descrevem sua natureza, não seis identidades fixas. O painel de Aura agora salva nome e descrição próprios, permite escolher um estilo-base e compor a técnica automática com status selecionados do registry oficial, cada um com Potência e Duração configuráveis. O compositor expõe os efeitos registrados sem teto numérico de jogo; entradas repetidas continuam sujeitas à regra universal que preserva o status de maior Potência.

O compilador reutiliza a ação declarativa do estilo escolhido, substitui seu nome/descrição pela identidade salva e acrescenta a composição à lista de `AppliedCombatEffect`. O Superego conserva a composição pessoal e acrescenta a ampliação de sua técnica declarada. Custos, alvos, dano e política automática continuam sendo os da técnica-base registrada. Isso preserva o espaço de autoria mecânica com operações de status existentes sem criar um editor de scripts Lua fora da fase de modding.

Nome, descrição, estilo e composição persistem no save do personagem. Como a mesma compilação de ator atende arenas, expedições e sessões offline, os efeitos personalizados funcionam no combate automático e sobrevivem à exportação/importação e à reconciliação de sessões. Valores de Potência e Duração são escolhidos pelo jogador; não se adiciona balanceamento ou limite artificial.

### Validação local do checkpoint Ego autoral

Passaram 1.334 testes em 68 arquivos; cobertura V8 100% — 7.582 statements, 8.266 branches, 1.786 functions e 6.869 lines (73 arquivos cobertos e três vazios). Typecheck, ESLint sem avisos, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. O APK local tem 15.686.191 bytes e SHA-256 `f1c2af4616a59293b7b498664c75aa389d51dfacdc5ad6967c0b8dfea7965638`. O build web mantém os avisos existentes de `crypto` externalizado pelo `jeep-sqlite` e do bundle principal acima de 500 kB; ambos terminaram com sucesso. Este é um checkpoint parcial; Mana, Aura, Sem Afinidade, Prodígios e as 29 raças continuam sob implementação/auditoria integral da Fase 4.1.

## Decisão executada — painel de progressão de Mana (06/12/2026)

Os registros já liberavam as técnicas por afinidade e maestria no ator automático, mas a ficha não agrupava separadamente combinações elementais e evoluções. A ficha agora deriva cada estado de desbloqueio dos mesmos registros usados pelo combate: combinações procuram técnicas com o mesmo conjunto de afinidades; evoluções procuram técnicas da afinidade e estágio documentados. O progresso numérico reaproveita os requisitos declarados, o multiplicador efetivo de Prodígio e os valores atuais de maestria.

A UI enumera as sete afinidades, as 18 combinações e as 21 evoluções (intermediárias, avançadas e despertas), mostrando quais técnicas entram automaticamente em combate. Fonte conflitante permanece visível como variantes jogáveis. Se um pacote declarar conteúdo sem técnica executável, a ficha o indica como não registrado em vez de afirmar que está desbloqueado.

A adaptação não altera requisitos nem cria recompensas; revela de forma verificável a progressão já aplicada pelo motor. A auditoria mecânica individual das técnicas e interações de Mana continua aberta.

### Validação local do painel de Mana

Passaram 1.341 testes em 69 arquivos; cobertura V8 100% — 7.640 statements, 8.342 branches, 1.811 functions e 6.920 lines. Typecheck, ESLint, Prettier, registries/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local de 15.687.932 bytes; SHA-256 `338894e4b7f766d7cffa031b485dbcc98b5d18bf9e025e946b6dfb40bc338d6c`. Build web exibiu os avisos existentes sobre `crypto` externalizado pelo `jeep-sqlite` e bundle acima de 500 kB, sem impedir o build.

## Visualização de estados finais de combate (06/12/2026)

Os combates simulados já guardam os atores e seus efeitos finais nos registros offline, mas a tela mostrava apenas eventos do log. A nova seção reutiliza `CombatState` e o registry de efeitos existente para listar estados por entidade em Arena e histórico, sem recalcular ou alterar o combate. A ficha também expõe a forma racial selecionada no ator. Cada efeito mostra a definição oficial quando disponível e usa seu ID estável quando veio de um mod desconhecido.

A apresentação usa as unidades de Duração do próprio registry; registros sem unidade declarada usam turnos, e valores zero de Potência/Duração são apresentados como 1, em linha com as regras universais. O nome da fonte vem do ator correspondente no mesmo estado, com fallback para o ID da fonte. Efeitos persistentes e `combatOnly` recebem rótulos distintos; registros antigos sem `effects` são lidos como lista vazia. Esta camada é apenas de inspeção, não altera ordenação, expiração, persistência ou efeitos mecânicos.

### Validação local do painel de estados

Passaram 1.347 testes em 70 arquivos, com 100% de statements, branches, functions e lines: 7.659/7.659, 8.391/8.391, 1.818/1.818 e 6.938/6.938 (75 arquivos cobertos e três vazios). Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local de 15.688.190 bytes; SHA-256 `4906249cae3607a76f0698b39708a2f025845fdf242006475cbedf2c84744019`. O build web mantém os avisos existentes de `crypto` externalizado pelo `jeep-sqlite` e bundle acima de 500 kB; Gradle mantém os avisos `flatDir`.

## Decisão executada — Submundo e Pavor do Demônio (2026-12-07)

- **Escopo:** adaptação das características demoníacas ao combate automático e a escolhas persistidas.
- **Submundo:** com 2 Cargas e sem os benefícios ativos, a política automática aplica Proteção 2/1 e Aumento de Ataque 2/1. O bônus ofensivo exige `limb-coating` na ação básica para não se propagar a ataques sem o membro revestido. O motor não possui zonas anatômicas; por isso a Proteção é aplicada ao ator e a localização anatômica exata segue pendente.
- **Pavor da Sociedade:** cada status negativo infligido, golpe que retire estritamente mais de 10% do HP máximo do alvo e status mental negativo testemunhado concede Benção 3/2 e três Cargas. “Próximo” foi adaptado para uma célula Manhattan. O limiar é estrito e compara HP realmente perdido com o máximo do alvo.
- **Emoção favorita:** como o jogo não possui catálogo separado de emoções, a ficha persiste um status do registry marcado `mental-negative`. Infligir esse status concede Aumento de Ataque 7/1 e Pressa 3/1. A seleção reutiliza o status real do alvo como representação da emoção e seu efeito mecânico associado.
- **Justificativa e limites:** essas escolhas preservam gatilhos e consequências canônicas usando condições, eventos, propriedades e operações comuns. Alcance e representação da emoção são adaptações configuráveis; outras lacunas continuam pendentes, então esta decisão não conclui a raça.

## Decisão executada — Demônios Nunca Choram (2026-12-07)

- **Escopo:** hierarquia demoníaca em combate idle, incluindo o comportamento de obediência e a penalidade canônica por desobedecer.
- **Superior:** é o aliado vivo de espécie demoníaca com maior nível, desde que tenha pelo menos 50 níveis a mais e um alvo inimigo ativo. Sem um superior elegível ou um alvo atual, não há ordem nem penalidade. O combate não impõe distância artificial à hierarquia.
- **Obedecer:** modo padrão salvo na ficha. A seleção de alvos usa `targeting_modifier` e a infraestrutura compartilhada de foco para seguir o alvo que o superior está atacando, respeitando os alvos válidos e restrições normais de cada ação.
- **Desobedecer:** ao iniciar um ataque contra um inimigo, o superior aplica Atordoamento 0/1 e Frágil 7/1 aos subordinados que configuraram desobediência. A aplicação usa o pipeline normal de status, incluindo imunidades, prioridade por Potência e reações de status. Atordoamento impede a próxima ação do subordinado; a preferência e os efeitos são persistidos e integrados à ficha de combate.
- **Adaptação:** o combate idle não possui ordens táticas separadas de ações. Por isso, seguir o foco de ataque atual representa obedecer, e configurar desobediência representa ignorar a hierarquia quando o superior inicia um ataque. A decisão é explícita e configurável, preserva os valores canônicos e reutiliza a seleção universal de alvos, sem lógica por raça espalhada pelo núcleo.

## Decisão executada — Hierarquia celestial dos Anjos (2026-12-07)

- **Escopo:** adaptar a desvantagem canônica `Hierarquia no Céu` ao combate automático e à ficha racial configurável.
- **Superior:** é o aliado Anjo vivo de maior nível, desde que esteja pelo menos um nível acima. O cânone não quantifica “superior”; um nível é o requisito inicial configurável. Sem um superior elegível, não há foco compartilhado nem penalidade.
- **Obedecer:** preferência `angelObedience=obey`, padrão e persistida no save, faz o Anjo acompanhar o alvo que o superior ataca. A regra usa o modificador universal de seleção de alvos e mantém as restrições normais da ação.
- **Desobedecer:** quando o superior inicia um ataque, o subordinado configurado com `defy` recebe Atordoamento 0/8 e Frágil 8/8 pelo evento universal de combate. A Potência zero é normalizada para 1. A ficha global de Atordoamento define máximo de 5 turnos, então a duração efetiva é limitada a 5; Frágil mantém os 8 turnos declarados. Imunidades e resolução de status seguem o motor comum.
- **Justificativa:** a ficha racial não especifica uma interface de ordens em combate; seguir o foco atual representa obediência no loop idle. A diferença de nível e a escolha persistida tornam a interpretação legível e configurável sem condicionais especiais no núcleo. A decisão moral agora é modelada por alinhamentos declarativos e eventos universais; outras lacunas raciais seguem registradas na matriz.

## Decisão executada — Idiomas raciais e inscrições celestiais (2026-12-07)

O Anjo compreende idiomas e fala um idioma Celestial exclusivo. O registry de conteúdo agora possui idiomas com IDs estáveis; raças declaram compreensão universal, idiomas compreendidos e idiomas falados. Atividades podem exigir qualquer uma dessas capacidades, e a validação rejeita referências a idiomas inexistentes. A ficha racial exibe as capacidades e os detalhes de atividade mostram os requisitos. O mesmo contrato fica disponível a conteúdos de mod.

O jogo ainda não possui diálogos nem ações sociais que usem linguagem. Para dar consequência efetiva à compreensão Celestial, foi criada a atividade `read-celestial-inscriptions` em Caelum. Ela exige nível 15 e compreensão de Celestial e pode ser executada em sessões online ou reconciliadas offline. A ficha não define duração nem recompensa dessa atividade; os valores iniciais configuráveis são um ciclo de 5 minutos, 45 XP e 4 Fragmentos. Esses valores ficam no conteúdo JSON. A compreensão universal do Anjo também libera qualquer atividade futura que declare um requisito de compreensão, sem regra especial por raça no motor. As competências linguísticas e a resposta moral do Anjo agora têm implementações funcionais; outras lacunas raciais permanecem em aberto.

### Validação local — consequências morais (07/12/2026)

1.409 testes em 71 arquivos passaram; cobertura V8 100%: 7.896 statements, 8.736 branches, 1.871 functions e 7.149 lines. Foram exercitadas a declaração de alinhamento, a fila persistida, o próximo combate offline, imunidades, consumo no primeiro combate real, Arena, ficha racial, tela da atividade e round-trip do save. Typecheck, ESLint, Prettier, schemas/registries, changelog, build web, `assembleDebug` e `lintDebug` passaram. APK local de 15.697.300 bytes; SHA-256 `f29eae98ed7e67cb103d0cdd97e7dc354c71b4092d6c2418c0e687b9788fc7ff`. Permanecem os avisos de `crypto` externalizado por `jeep-sqlite`, bundle principal de 1.620 kB e dependências Android via `flatDir`. A classificação de Furto de bolsos como `evil` é uma adaptação de jogo configurável porque o cânone não enumera todas as escolhas morais. CI aprovado ([run 47747749606](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47747749606)); o workflow Android publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47747749606/artifacts/16028837671), artefato compactado de 10.656.088 bytes, disponível até 21/12/2026.

## Decisão executada — Elixir Dourado de Kong (2026-12-07)

- **Escopo:** tornar os efeitos imediatos e recorrentes do Elixir Dourado funcionais no loop comum de combate automático.
- **Gatilhos:** o registro racial reage a `damage.dealt` somente quando o canal é físico, concedendo Pressa 1/1 e uma Carga; ataques que não acertam não disparam `damage.dealt`. Dano recebido usa uma recarga declarativa de quatro turnos para conceder Proteção 4/1.
- **Gasto de Carga:** com quatro Cargas, uma ação de suporte de prioridade alta consome quatro e aplica Benção 4/1. O teste integrado confirma a ação no ator normal, o consumo e o efeito resultante.
- **Imunidade:** Veneno é listado em `racialMechanics.statusImmunities`, portanto respeita o mesmo pipeline de aplicação e imunidade que as outras origens de status.
- **Limites:** envelhecimento e doença não têm ciclo de vida implementado no idle; Tédio do Mais Forte, Clones de Fio, Iluminação nos Olhos, Passo das Nuvens, Tiara Dourada e Ira do Rei de Jade continuam pendentes. Esta entrega não classifica Kong como concluído.
- **Validação local (07/12/2026):** 1.411 testes em 71 arquivos; cobertura V8 de 100% — 7.896 statements, 8.736 branches, 1.871 functions e 7.149 lines. Typecheck, lint, formatação, conteúdo/changelog, build web, APK debug e `lintDebug` passaram. APK local de 15.697.800 bytes; SHA-256 `f7caf6ea0c0b395ec83f0661e1c2e2dddb3e1ef968e37b13157b0403de6265cd`. Workflow Android do GitHub aprovado ([run 47750739753](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47750739753)); APK debug publicado como [artefato 16029039522](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47750739753/artifacts/16029039522), compactado em 10.656.920 bytes e disponível até 21/12/2026.

## Decisão executada — Sangue Alquímico do Mutante (2026-12-07)

- **Gatilhos:** ferimentos com dano de corte ou aplicação não danosa de Sangramento concedem Carga 2/1 e Pressa 2/1; Pressa ganha uma Potência por Carga e acumula até o máximo documentado de 5. O gatilho para Sangramento não danoso evita duplicação quando o mesmo golpe causa dano e aplica o status.
- **Gasto:** a preferência racial salva um benefício automático entre Proteção 4/2, Aumento de Ataque 9/2 e Benção 5/2. Como a ficha não quantifica o gasto de Carga, o custo base inicial é uma unidade configurável. Volátil multiplica esse custo por dois, portanto o Mutante consome duas Cargas por ativação.
- **Metabolismo Adaptativo:** aplicações repetidas nas categorias negativas `dot`, `control` e `debuff` recebem metade da Potência e Duração. Após o Mutante ter atacado, um golpe recebido concede Proteção 4/2. Se um oponente evade um ataque físico do Mutante, aplica Pressa 4/2 ao atacante; se o Mutante bloqueia um golpe, aplica Aumento de Ataque 5/2 ao defensor.
- **Sangue Ácido e regeneração:** um acerto físico contra o Mutante aplica Frágil 3/1 e Feridas Dolorosas 4/1 ao agressor. A regeneração total é 3 HP por turno de ator, com 2 declarados na raça e 1 fornecido pelo traço universal `base:regenerative`.
- **Eventos universais:** `attack.evaded` e `attack.blocked` agora também processam `status_stack` declarativo no ator que recebeu o evento. Custos de Carga em `requires-*` usam o mesmo multiplicador racial de energia; propriedades `gene-x` mantêm o custo declarado. Testes cobrem o caminho universal, imunidades, custo dobrado e a exceção de Gene X.
- **Validação inicial (07/12/2026):** 1.430 testes em 71 arquivos; cobertura V8 100% — 7.923 statements, 8.750 branches, 1.873 functions e 7.172 lines.
- **Validação após tratamento persistente (07/12/2026):** 1.439 testes em 71 arquivos; V8 100% — statements 7.941/7.941, branches 8.768/8.768, functions 1.879/1.879 e lines 7.188/7.188. Typecheck, ESLint, Prettier, conteúdo/changelog, build web, APK debug e `lintDebug` passaram com Gradle 8.14.3. APK local de 15.701.315 bytes; SHA-256 `e02ef7e7483dca61678f0d3d8538b331761dc0f59742716d83bdb87ab9a2b1a6`. Testes integrados cobrem aplicação de dano em expedição offline, persistência entre combates, compra e uso do tratamento, remoção seletiva e interface contextual.
- **Sangue Maldito e tratamento:** Veneno e Sangramento persistem sem decaimento natural e causam dano 2× até serem removidos. O Antídoto Hemático é um consumível universal, vendável por 12 Fragmentos, que limpa apenas os dois status configurados; o uso registra `status.removed` e permanece salvo. A limpeza é bloqueada na interface quando nenhum status correspondente está ativo.
- **Rejeição Celular:** a fonte exige cicatrização lenta fora de combate, mas não define uma taxa. A adaptação inicial reduz para 0,5× a cura recebida por consumíveis fora de combate; o multiplicador é declarativo/configurável em `outOfCombatHealingMultiplier` e aparece na ficha racial.
- **Limites:** a raça permanece parcial enquanto instabilidade emocional e outras características não estão completas. `base:adaptive` e `base:volatile` foram removidos da ficha do Mutante porque adicionavam resistência a canal repetido e explosão ao morrer, efeitos sem correspondência com as características canônicas; os comportamentos declarados agora substituem essas aproximações.

### Gene X autoral do Mutante (07/12/2026)

- A habilidade é configurada na criação: nome, descrição, dano base, canal físico/mágico e afinidade (sem elemento ou um dos sete elementos). O valor inicial de 55 de dano físico sem elemento é uma sugestão configurável, não um teto.
- O conteúdo define os campos no `race:mutant-gene-x`; os valores salvos usam `Character.extensions.mutantGeneX`. A infraestrutura genérica valida campos, recupera defaults e resolve a ação sem identificar a raça no núcleo.
- Cada personagem recebe ID próprio e a ação preserva `non-copyable`; o combate automático executa o ataque configurado pelo pipeline comum, inclusive modificadores de canal e elemento.
- O fluxo usa controles do jogo, mostra a autoria na criação e os parâmetros na ficha racial. Instabilidade emocional está adaptada abaixo; os demais traços do Mutante seguem pendentes.
- Validação local (07/12/2026): 1.450 testes em 72 arquivos; cobertura V8 100% — statements 8.061/8.061, branches 8.900/8.900, functions 1.915/1.915 e lines 7.297/7.297. Typecheck, ESLint, Prettier, conteúdo/changelog, build web, APK debug Gradle 8.14.3 e lintDebug passaram. APK debug local: 15.704.259 bytes, SHA-256 b25c1da533b8638f715344c4a6d13b98ff7c453fb99a9e60e99bd7f0f1d7241b.

### Instabilidade emocional do Mutante (07/12/2026)

- A ficha canônica registra o traço, mas não especifica gatilho nem consequência. A adaptação idle aplica Confusão 1/1 por um turno após cada ação efetivamente executada que consuma Mana ou um status-recurso fora de Gene X.
- O evento universal `action.used` dispara depois do consumo; a regra declarativa cobre custo de `CombatAction` e propriedades `requires-*` para Carga, Fúria e Benção. O campo `gene-x` exclui a habilidade autoral.
- O status usa o efeito canônico `core:confusion`, sem chance aleatória inventada; o gatilho e os valores são configuráveis no registry. Essa adaptação inicial mantém a instabilidade visível e afeta o combate sem reescrever habilidades individualmente.
- Validação local (07/12/2026): 1.452 testes em 72 arquivos; cobertura V8 100% — statements 8.061/8.061, branches 8.900/8.900, functions 1.915/1.915 e lines 7.297/7.297. Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, APK debug Gradle 8.14.3 e lintDebug passaram. APK debug local: 15.704.865 bytes, SHA-256 319b490bd7625f285807099b39b435b10b0c77ca666bd884b28074150f21fc09.

## Decisão executada — Corpo Etéreo e travessia sólida do Fantasma (07/12/2026)

- A ficha canônica permite ao Fantasma voar, ficar invisível e atravessar sólidos. O motor idle não tem navegação por geometria contínua; a adaptação declara `solid-traversal` como capacidade universal e faz o acesso a atividades verificar `traversalRequirements`.
- `expedition:caelum:quest:2:solid-passage` cria uma entrada real pela porta selada da Escadaria das Nuvens. Usa encontros/recompensa da expedição já existente, conserva os gates de Caelum e nível 17 e não concede bypass regional.
- A capacidade aparece na ficha com o rótulo “Passagem por sólidos”. Fantasmas a recebem desde o início; a capacidade pode ser declarada por outros conteúdos/mods sem mudar o motor. A sessão é salva e reconciliada offline pelo fluxo normal.
- Validação local (07/12/2026): 1.454 testes em 72 arquivos; cobertura V8 100% — statements 8.061/8.061, branches 8.900/8.900, functions 1.915/1.915 e lines 7.297/7.297. Typecheck, ESLint, Prettier, validação de conteúdo/changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK local: 15.705.425 bytes, SHA-256 `268ec4b616c2d671fb315ee421a7dea290b58f2912da26bedb0ed8e281dee799`. Workflow Android passou ([run 47772578034](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47772578034)) e publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47772578034/artifacts/16038298400), 10.662.549 bytes compactados, disponível até 21/12/2026.

## Decisão executada — Colhedor de Sonhos Yordle (07/12/2026)

- A ficha canônica permite alterar uma regra de realidade em combate por 12 Cargas, não causar dano diretamente e perder a alteração ao terminar o combate; ela não especifica qual regra nem como gerar Cargas. A adaptação oferece duas escolhas comportamentais persistentes na ficha: dobrar o espaço (multiplicador inicial de movimento 0,5) ou dilatar o tempo (intervalo de ações 2×).
- Cada acerto que gera `damage.dealt` concede uma Carga por regra declarativa `race:yordle-capture`; esse meio de obtenção e seus valores são parâmetros iniciais configuráveis. A ação exige saldo 12, pode ocorrer uma vez por combate e é uma ação de suporte próprio sem dano ou cura direta.
- `environmentChanges` atualiza propriedades numéricas universais do ambiente do combate, aplica os multiplicadores validados e emite `environment.changed`; outras tags/mods podem reagir pelo mesmo motor de eventos. O estado ambiental pertence ao `CombatState` e termina com a luta, inclusive no fluxo de combate automático/offline.
- A Magia de Captura permanece ativa: debuffs/controle recebidos dobram de Potência e removem Carga. Valores de conversão de movimento e cadência são escolhas iniciais configuráveis, não uma definição da ficha. Polimorfo, teleporte/voo/portais e as restrições comportamentais de Yordle continuam pendentes na matriz.
- Validação local (07/12/2026): 1.462 testes em 72 arquivos; cobertura V8 100% — statements 8.083/8.083, branches 8.927/8.927, functions 1.917/1.917 e lines 7.319/7.319. Typecheck, ESLint, Prettier, registry/changelog, build web, `assembleDebug` e `lintDebug` Gradle 8.14.3 passaram. Build web mantém avisos de `crypto` externalizado por jeep-sqlite e bundle principal acima de 500 kB. APK local: 15.706.918 bytes, SHA-256 `ded3254611018d2d8ad671b7facf69fc4dfd62f0072a24195291cf39d277c626`.
- O [workflow Android](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47777366278) passou e publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47777366278/artifacts/16041151686), 10.664.098 bytes, disponível até 21/12/2026.

## Decisão executada — Espaço Pessoal Yordle (07/12/2026)

- A regra canônica impede pactos/votos e bênçãos/buffs recebidos de terceiros. `action.select` bloqueia as propriedades declarativas `pact`, `vow`, `divine-vow` e `profane-vow`, permitindo que raças e mods reutilizem o mesmo contrato.
- `status.incoming` rejeita a categoria `buff` quando a identidade da fonte difere do alvo; efeitos aplicados pelo próprio Yordle permanecem válidos. A regra usa comparação universal `neq_field` e `status_immunity`, sem ramo de raça no pipeline de dano.
- Teste comportamental confirma rejeição da Proteção aplicada por aliado, aceitação do auto-buff e bloqueio de cada uma das quatro propriedades. Os demais traços de Yordle seguem explicitados como pendentes na matriz.

- Defaults de `racialMechanics.combatPreferences` são resolvidos no `CombatActor` e usados pelo combate automático mesmo sem escolha persistida; uma opção salva sempre substitui o padrão. Isso alinha o comportamento com a opção marcada como ativa na interface e também cobre raças/mods com escolhas declarativas.
- Validação local do checkpoint (07/12/2026): 1.466 testes em 72 arquivos; V8 100% — statements 8.086/8.086, branches 8.933/8.933, functions 1.918/1.918 e lines 7.322/7.322. Typecheck, lint, Prettier, registry/changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK local: 15.707.623 bytes, SHA-256 `8acb526f58b07cd11f6ae7f15622e780a4c430e78a43335eefe10a12374451b9`. O [workflow Android](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47782672557) passou e publicou o [APK debug](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47782672557/artifacts/16043811085), 10.664.790 bytes compactados, disponível até 21/12/2026.

## Decisão executada — Polimorfo Yordle (07/12/2026)

- A ficha canônica define o crescimento até 10m e o encolhimento abaixo de 40cm com Proteção, Pressa e evasões por Velocidade, mas não fixa custos, durações ou a forma inicial. O personagem começa com 0,39m; crescer e encolher custam quatro Cargas e mantêm a forma por dois turnos; a transmutação custa 12 Cargas e dura um turno. Esses valores são parâmetros configuráveis no conteúdo.
- O comportamento automático é escolhido na ficha entre forma pequena, gigante ou miniaturizada. A ação selecionada executa via `requires-charge`; efeitos de crescimento e encolhimento usam operações declarativas comuns para alterar/restaurar altura, aplicar status e converter atributo em evasões garantidas.
- A transmutação aplica Lentidão 99/1 e um estado de controle que impede ataques e ações energéticas por um turno; sua seleção de alvo é automática pelo pipeline comum. Carga é obtida pelo evento racial de acerto já implementado.
- Foi ampliado o schema universal de efeitos para aceitar `heightMeters` restaurável e `grant_guarantees`; a persistência de `actorRestore` aceita saves antigos sem altura. As operações são reutilizáveis por outras raças, invocações e mods, sem ramo de Yordle no motor.
- A altura e suas restaurações são estado de combate, portanto seguem a serialização e reconciliação offline de `CombatState`. A altura base racial é resolvida ao criar o ator, sem exigir atributo novo no save do personagem.
- Neste checkpoint anterior, teleporte, portais, voo e restrições de Inocência Obrigatória ainda não tinham sido implementados; o checkpoint cobria apenas crescimento, encolhimento e transmutação e mantinha a raça parcial.
- Validação local (07/12/2026): 1.476 testes em 72 arquivos; cobertura V8 100% — statements 8.103/8.103, branches 8.956/8.956, functions 1.919/1.919 e lines 7.338/7.338. Typecheck, ESLint, Prettier, registry/changelog, build web, `assembleDebug` Gradle 8.14.3 e `lintDebug` passaram. Build web mantém avisos existentes sobre `crypto` externalizado pelo jeep-sqlite e bundle principal acima de 500 kB. APK local: 15.709.353 bytes, SHA-256 `4dfe91e33c77fc1deb0f2bd7bd817390b71f9983662d012d36c983f7b1daeb2f`. O [workflow Android 47789360327](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47789360327) passou e publicou o [APK debug 16046800981](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47789360327/artifacts/16046800981), 10.666.954 bytes compactados, disponível até 21/12/2026.

## Decisão executada — Teleporte, travessia e força massiva Yordle (07/12/2026)

- A ficha permite teleporte e voo e informa travessia de paredes, mas não define distância nem limite de uso. O conteúdo declara um teleporte curto de distância 3, uma vez por combate; a operação universal move somente o ator, sem carregar ou deslocar terceiros. O número é configurável no JSON.
- Voo e caminhada em paredes são capacidades em `traversalCapabilities`; os requisitos das atividades usam o verificador universal de acesso, sem condicionais por espécie.
- Ataques cuja ação declara `mass-strength` causam `core:stun` com valor canônico `0/1`. O motor aplica a regra universal que normaliza Potência zero para um nos cálculos. Ataques sem essa propriedade não atordoam.
- A interface racial já apresenta as técnicas automáticas, sua ordem e capacidades de travessia. Portais, alimentação especial e ingenuidade social seguem pendentes e continuam explicitados na matriz.
- Validação local (07/12/2026): 1.479 testes em 72 arquivos; V8 100% — statements 8.103/8.103, branches 8.956/8.956, functions 1.919/1.919 e lines 7.338/7.338. Typecheck, ESLint, Prettier, registries/changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK local: 15.709.740 bytes, SHA-256 `79b02e4e8b41005954fd6727c1f92b76d2b83b70b5165acd32edbb84113b6d67`. O [workflow Android 47793242920](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47793242920) passou e publicou o [APK debug 16048725808](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47793242920/artifacts/16048725808), 10.667.368 bytes compactados, disponível até 21/12/2026.

## Decisão executada — Inocência Obrigatória Yordle (07/12/2026)

- O motor não possuía restrição declarativa para impedir morte por dano normal. `nonlethal_attack` aplica essa regra durante o estágio de resolução de HP e é reutilizável por raças/mods; condições, número máximo de ativações e cooldowns continuam sob o contrato comum de tags.
- A permissão de defesa é baseada em dano positivo: atacantes que feriram qualquer membro de um lado são registrados em `hostileAggressorIds` dos atores daquele lado. Uma regra com `allowLethalInDefense` libera golpes não raciais contra esses agressores. O campo é opcional e clonado no estado de combate, portanto saves de sessão antigos continuam válidos.
- Técnicas emitidas por registries raciais recebem a propriedade universal `racial`; se o template não declara origem, a ação recebe origem `race`. A operação também reconhece ações explicitamente marcadas como raciais, mesmo quando possuem outra origem. Assim, habilidades raciais nunca matam; a defesa letal aplica-se somente a ataques comuns.
- O jogo não modela ferimentos narrativos. “Não causar dano sério” foi adaptado a um piso configurável de 50% do HP máximo (`minimumTargetHpRatio`), arredondado para baixo; assim, um golpe que cruzaria o limite termina no piso, sem curar o alvo, e golpes seguintes não o reduzem enquanto a regra estiver ativa. O valor inicial é configuração de conteúdo, não limite universal nem regra de balanceamento. A suscetibilidade a enganos sociais permanece pendente até haver um fluxo de diálogo/negociação.
- Validação local (07/12/2026): 1.488 testes em 72 arquivos; V8 100% — statements 8.136/8.136, branches 9.008/9.008, functions 1.924/1.924 e lines 7.366/7.366 (78 arquivos cobertos, três vazios ignorados). Typecheck, ESLint, Prettier, conteúdo/changelog, build web/Capacitor, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK local: 15.710.797 bytes, SHA-256 `7347c1360ff4f47debb1a6ebff4ed1065a72ec032c850879a492326082f4c7ec`. Build web mantém avisos de `crypto` externalizado pelo jeep-sqlite e bundle acima de 500 kB; Gradle mantém `flatDir`. O [workflow Android 47801112966](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47801112966) passou e publicou o [APK debug 16051063950](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/47801112966/artifacts/16051063950), 10.668.608 bytes compactados, disponível até 21/12/2026.

## Decisão executada — Portal e comida roxa Yordle (07/12/2026)

- O Bandobosque é uma dimensão com acesso por portal, mas o jogo ainda não tem deslocamento livre entre dimensões. A travessia é representada por `bandobosque-portal` e uma atividade individual de coleta, sem acrescentar uma décima região ou criar participantes que a ficha não descreve.
- O portal não carrega nem força terceiros: a atividade não aceita grupo nem convocação. Seu requisito usa o mesmo `traversalRequirements` extensível a raças, energias e mods.
- `grant-status` é uma operação reutilizável de consumíveis. Ela referencia o registro universal de status, emite `status.applied` e persiste a maior Potência aplicada com o maior prazo absoluto existente.
- A comida concede `core:blessing` 1/1 até a próxima meia-noite UTC. O cânone não fixa um fuso; UTC corresponde ao relógio das atividades diárias já existente. `expiresAtWorldTime` acompanha o status no combate, é removido antes da ação no prazo e é filtrado ao persistir uma sessão que termina depois da expiração. Saves anteriores continuam sem o campo opcional e mantêm seus efeitos persistentes legados.
- A ficha racial exibe a capacidade de portal, a ficha mostra o prazo dos efeitos ativos e o inventário usa o fluxo comum de consumo. A coleta, o consumo, os modificadores de Benção, saves/expedições offline e bloqueio do acesso sem portal passam pelo conteúdo e domínio oficiais.

## Decisão executada — suscetibilidade social Yordle (07/12/2026)

- Como o jogo não possui diálogos livres, Charme é a representação mecânica mais próxima de persuasão enganosa. Receber `core:charm` de uma fonte marcada com `base:deceiver` dobra sua Duração; outros status e Charme de uma fonte sem essa marca preservam os valores originais.
- Kage marca Kitsunes como enganadores por conteúdo, sem ramo por raça no motor. A tag genérica pode ser reutilizada por NPCs, novas raças e mods com condições semelhantes.
- A duração ×2 é uma configuração inicial por a ficha não quantificar a suscetibilidade. A ficha Yordle explica o efeito e a ficha Kitsune descreve Kage como fonte de engano. Nenhum dado adicional é necessário no save: o status e sua duração seguem a persistência existente.
- A Potência ×2 de debuffs/controle continua no campo declarativo `statusCategoryPotencyMultipliers`; a tag `race:yordle-capture` continua removendo Carga por `status.incoming`. Assim não se acumula duas vezes o mesmo modificador.

## Decisão executada — Esfera da Nona Cauda do Kitsune (07/12/2026)

- A ficha canônica descreve uma esfera flutuante que altera tamanho e pode receber qualquer elemento escolhido, sem números de HP, dano ou tamanho. A ação de nível 800 agora a invoca como entidade de combate automática; a invocação preserva os 35 de dano mágico e a cadência de 1 segundo já declarados pela técnica.
- A esfera usa 100 HP iniciais e altura padrão de 1 metro, ambos configuráveis no registry. O campo declarativo `summonSizeControls` associa um controle à ação por ID; a ficha salva qualquer altura finita maior que zero sem teto artificial e a projeção de combate aplica a altura ao ator invocado.
- O elemento racial escolhido é aplicado ao dano da esfera. Uma condição universal de disponibilidade evita mais de uma esfera ativa por Kitsune, mas permite invocá-la novamente se for derrotada. O painel de status de combate inclui atores com altura, mesmo sem status ou transformação.
- A mesma configuração por ação e a aplicação de `racial-element` a dano de invocações podem ser reutilizadas por outras raças e mods. A simulação segue o motor normal de combate, então a esfera, seus ataques e a altura são reproduzidos por expedições online e offline.

## Decisão executada — teleporte global por máscaras do Kitsune (07/12/2026)

- A ficha canônica define o nível 200, destinos marcados por máscaras, transporte de pessoas, quebra no uso em combate e indisponibilidade do destino por dois dias. Não define o preço nem um mapa persistente de localização do personagem.
- A Máscara de teleporte Kitsune é um item empilhável vendido por 100 Fragmentos na Loja de Fragmentos; esse preço inicial pode ser ajustado pelo registry. Marcar uma região na ficha consome uma máscara e adiciona a região ao conjunto de destinos ativos.
- Uma atividade regional pode usar a máscara mesmo quando a progressão normal ainda bloqueia a região. Ao concluir uma expedição com combate no destino marcado, a máscara quebra e o cooldown de 172.800.000 ms começa no horário de início do primeiro combate. As entidades controladas acompanham o jogador no ambiente de destino.
- A expedição oferece um fluxo jogável de teleporte global enquanto o jogo não tem uma posição persistente fora de atividades. A máscara permanece intacta em atividades regionais que não executam combate. O estado usa `extensions.racialTeleportMasks` e `extensions.racialTeleportMaskCooldowns`, com o mesmo cálculo em reconciliação offline.

## Decisão executada — maldição do nome verdadeiro do Kitsune (07/12/2026)

- A documentação diz que pais ou a Deusa da Lua definem o nome verdadeiro, mas não descreve como um personagem o aprende. A ficha oferece uma lista editável de nomes conhecidos para registrar descobertas feitas durante o jogo; isso representa conhecimento do personagem e também permite a mesma mecânica em conteúdo JSON futuro.
- A ação universal só pronuncia um nome quando o alvo declara `trueName` e o jogador o tem em `knownTrueNames`. Comparações removem espaços externos, normalizam Unicode em NFKC e ignoram capitalização; o texto salvo continua preservando a forma digitada.
- A aplicação transforma a facção do alvo em aliada e impede que escolha o mestre como alvo. O status é persistente durante a vida do mestre e é removido quando o mestre morre, restaurando a facção anterior. O efeito usa Potência e Duração padrão 1, sem teto artificial.
- `core:p4-kitsune-sora` em Apexia torna o fluxo alcançável em uma atividade oficial. O nome “Sora” aparece no nome visível do encontro; registrá-lo permite à ação automática capturar a Kitsune durante o combate. Essa apresentação é uma adaptação de conteúdo necessária para demonstrar descoberta sem criar uma nova regra de progressão.
- Nomes próprios e controle são dados/ações genéricos de combat actor, system e status; nenhuma comparação no núcleo depende do ID da raça. A identidade da Kitsune usa a chave de extensão declarada na raça, preservando saves antigos sem esses campos.

## Decisão executada — perfil corporal e altura do Anão (07/12/2026)

- A ficha canônica define altura máxima de 1,40 m, sem altura inicial ou limite inferior. O conteúdo declara 1,30 m como valor inicial configurável; o editor aceita qualquer altura finita positiva até o máximo, sem inventar mínimo.
- `racialMechanics.heightProfile` é um contrato genérico de conteúdo: valida a faixa, identifica a chave persistida e fornece rótulo e descrição à ficha. Essa estrutura pode ser reutilizada por raças e mods sem uma condição específica por ID racial no motor.
- O valor salvo vive em `character.extensions.dwarfHeightMeters`. Saves antigos sem o campo usam o padrão; valores não positivos ou não numéricos também retornam ao padrão; valores legados acima do máximo são normalizados a 1,40 m. O editor rejeita novas escolhas acima do máximo.
- `createCharacterCombatActor` projeta a altura selecionada no ator e no estado de combate, tornando o perfil visível durante a atividade. Não foram atribuídos bônus, penalidades, limites de tamanho nem efeitos de combate que a documentação não define.

## Decisão executada — Kernel Panic/Thermal Throttling do Warforged (07/12/2026)

- A ficha canônica dá um limiar exato de perda superior a 80% do HP máximo dentro de uma luta e uma duração de 12 horas. A simulação soma as perdas efetivas registradas em todos os eventos de dano daquela luta; a igualdade em 80% não ativa o desligamento.
- O prazo absoluto começa no fim da luta, usando o relógio do mundo. A expedição avança sem encontros durante a janela e retoma se ainda houver duração depois das 12 horas; o prazo é salvo na extensão declarada pela raça, bloqueia atividades novas e cancela uma sessão enfileirada que começaria durante a inatividade.
- Dano pesado e carga energética alta também aparecem como causas canônicas, mas não têm quantificação. A implementação não inventa limiares para eles; continuam explicitamente pendentes e poderão ser declarados no mesmo contrato genérico quando houver valores configuráveis.
- O contrato em `racialMechanics.combatShutdown` é reutilizável por raças e mods, e a ficha mostra rótulo, motivo, horário de retorno e tempo restante. O save adiciona somente um prazo absoluto opcional, preservando compatibilidade com personagens antigos.

## Decisão executada — INIMIGO MORRENDO do Darkin (07/12/2026)

- A ficha canônica renova Destruidor de Mundos em cada eliminação e aterroriza entidades em “10 m”, mas a grade de combate não define metros por unidade. O conteúdo configura alcance Manhattan de 10 unidades como valor inicial; o alcance continua em JSON.
- O evento reutilizável `combat.kill` dispara depois de uma morte causada por dano direto, reação, encadeamento ou status periódico. Regras desse evento aceitam renovação declarativa de status e áreas de efeitos; o Darkin exige que `racialForm` seja `world-destroyer`.
- Cada eliminação restaura a Duração para sete turnos. A área aplica Terror 5/1 a inimigos vivos no alcance. A renovação preserva a Duração no turno da eliminação, e a área segue o pipeline comum de imunidades e duplicidade de efeitos.
- A seleção da forma já existe na ficha e fica disponível no nível 1 porque a ficha não declara requisito. Potência 70/7, corpo/hospedeiro, limites da arma e efeitos anti-vida continuam sem implementação até uma adaptação específica preservar o texto canônico.
- `combat.kill`, `status_duration_refresh` e `area_effect` são operações/eventos declarativos sem condicionais de raça no motor. Outras raças e mods podem reutilizar o mesmo gatilho.

## Decisão executada — Material Dominante do Warforged (07/12/2026)

- O material inicial é uma preferência racial persistida no personagem, com Ferro como valor de compatibilidade para novos e antigos saves. A escolha só pode ser definida uma vez na ficha; mudar o projeto por manutenção ou reconstrução exige o fluxo de reparo que permanece pendente.
- Prata usa `base:cursed` como critério de alvo, aplica multiplicador de dano ×1,5 e, depois de causar dano, tenta aplicar Feridas Dolorosas 7/3 ao alvo. A operação universal mantém imunidades, prioridade e deduplicação.
- Ouro aplica ×1,25 aos ataques mágicos. Como “conjura mais rápido” não informa valor, a configuração inicial reduz o intervalo de ação mágica para ×0,9; o valor está em JSON e pode ser revisado sem alterar o motor.
- Ferro e Bronze não recebem propriedades quantitativas por ausência de regras canônicas. O perfil descreve os materiais sem prometer bônus inexistentes.
- `action.schedule` recebe a ação preparada no contexto de avaliação para que regras por tipo/canal possam ser declaradas e reutilizadas por outras raças, itens e mods. A regra de velocidade permanece sujeita aos mesmos eventos de agendamento offline e online.

## Decisão executada — Rigidez da Arma Inteligente (07/12/2026)

- A imunidade geral a debuffs teria bloqueado as três exceções de Rigidez. `core:fragile`, `core:rupture` e `core:fragmentation` são explicitamente permitidos e recebem Potência ×2 pelo mesmo contrato racial genérico de imunidade e multiplicador.
- A duração permanece a indicada pelo efeito aplicado. A ficha fala em Potência e debuff dobrados sem especificar a Duração; por isso a implementação não prolonga o estado.
- A regra é declarada em `racialMechanics`, passa pelo runtime universal de status e aplica-se igualmente às ações online e às sessões offline.

## Decisão executada — portador da Arma Inteligente no combate idle (07/12/2026)

- O jogo não tem um registry separado de NPCs aliados. Para tornar o vínculo alcançável no modo solo/offline, a preferência racial genérica consulta inimigos do bestiário marcados com `base:human`; os atores selecionados entram no grupo como aliados, preservando políticas e ações próprias. Futuros NPCs humanos podem ser adicionados pelo mesmo registry.
- A seleção é persistida no mesmo `controlledEntities` usado por outras entidades aliadas e pode ser trocada entre atividades. A escolha não muda em uma sessão já iniciada. Um portador derrotado é removido do roster, e o jogador pode limpar ou refazer a escolha na ficha.
- `racialMechanics.autonomousActions: false` impede que a arma receba ataque básico, técnicas energéticas, habilidades raciais ou ações de classe. Assim, atacar depende mecanicamente do portador; sem um portador selecionado, a Arma Inteligente permanece sem ação própria.
- O roster de uma expedição agora retém aliados controlados já existentes, além de aceitar invocações com transformação persistente; a implementação anterior recompunha o roster somente a partir de transformações e descartava aliados persistentes sem esse marcador. O campo opcional `racialCarrierPreferenceId` distingue portadores de outras entidades controladas.
- A preferência `optionsSource: enemy-registry` e `requiredTags` é reutilizável por outras raças/mods. A configuração racial e o schema declaram a fonte; o núcleo só transforma a definição selecionada em um aliado persistente, sem identificar a raça por ID.

## Decisão executada — Aprendizado Profundo da Arma Inteligente (07/12/2026)

- O texto canônico diz “mais de três falhas”; a adaptação considera quatro resultados consecutivos sem acerto: erro, evasão e defesa. Receber dano concede Carga, mas não altera a sequência de acertos. Um golpe acertado remove a sequência.
- Ação, propriedades do ataque e estado do ator determinam os gastos automáticos. Em HP ≤50%, o portador usa uma Carga para Proteção 1/1 se ainda não tiver Proteção; em ações ofensivas, usa duas Cargas para Aumento de Ataque 2/1; então usa uma Carga para Pressa 1/1 se ainda não tiver Pressa. A regra de quatro falhas suspende esses gastos ordinários até o próximo ataque acertar.
- Depois de quatro falhas, o primeiro ataque que supera erro, evasão e defesa consome toda a Carga acumulada e concede Aumento de Ataque 4/1 por unidade antes do cálculo de dano. Status sem duração adicional permanecem sujeitos à janela universal de turno; não recebem duração artificial.
- `actorTags` é uma extensão opcional e genérica das preferências raciais. O registry do portador recebe a tag da arma a partir dos dados raciais e o núcleo processa eventos universais, sem uma condição pelo ID `intelligent-weapon`.
- Carga e sequência de falhas usam `combatOnly:true`, então desaparecem ao encerrar a luta; saves antigos continuam válidos sem esses status opcionais. A reconciliação offline usa o mesmo motor de combate e as mesmas regras declarativas.
- `status_exchange` pode consumir potência parcial ou total, entregar recompensas a ator/alvo, respeitar imunidades e disparar reações de status aplicados. `status_remove` remove um estado por ID e, opcionalmente, origem. As operações são compartilhadas em eventos de ação, dano e resultado de ataque, preservando a migração gradual do efeito legado `damage.dealt`.

## Decisão executada — evento de combate `status.removed` (07/12/2026)

- Uma remoção bem-sucedida pela operação universal `status_remove` emite `status.removed` para a entidade que perdeu o status. O contexto inclui o efeito removido, a ação que causou a remoção e a entidade que removeu, para que as condições consultem essas informações sem lógica específica por raça.
- O evento reutiliza o executor de reações de status e o registry universal de tags. Remoções em ações, `combat.start`, `status.applied` e `environment.tick` convergem para a mesma operação. Reações podem aplicar operações já suportadas, incluindo `status_stack`; status aplicados por uma reação continuam emitindo `status.applied` normalmente.
- A expiração natural em combate também emite `status.removed`, sem atribuir um combatente como removedor; as condições recebem `cause: expired`. O evento de expiração é registrado junto com os efeitos reativos no log da luta.
- O consumo total por `status_exchange` emite o mesmo evento com `cause: consumed`; consumo parcial apenas reduz potência e não é uma remoção. Remoções por `status_remove`, `status_consume`, recuperação `status_dependency` e o custo final de `status_modify` também informam a causa, a operação e o gatilho. Outras limpezas implícitas e custos ainda requerem auditoria, portanto o suporte geral a `status.removed` permanece parcial.
- O custo final de `on_target_effect` emite `status.removed` após o efeito pago ser aplicado, com `cause: consumed` e `removalOperation: on_target_effect`, tanto em reações de ação/status quanto no gatilho de dano causado. O executor comum agrega as reações ao registro do evento; custo parcial reduz a Potência sem emitir remoção.
- Remoções declaradas diretamente em `CombatAction.removeEffects` ou `removeEffectCategories` emitem `status.removed` pelo mesmo executor, com `cause: removed` e operação própria para cada caminho. Reações e seus efeitos são agregados à entrada de combate.

- Custos totalmente pagos com status concedidos por `actionRules.grantsForProperties` e pela propriedade `consumeOnAttack` também emitem `status.removed`, com `cause: consumed` e identificadores de operação distintos (`action_granted_property` e `consumeOnAttack`). As reações e operações resultantes entram no log da ação, mantendo o contexto do ataque; referências a status removidos por uma reação encadeada são ignoradas para evitar consumo duplicado.

- A expiração natural por duração em turnos usa `status.removed` com `cause: expired` e `removalOperation: duration_expired`. A reatividade e os efeitos derivados ficam no mesmo registro de combate da expiração; o contexto também expõe o gatilho `turn_end` ao conteúdo declarativo.

- Custos totalmente pagos por `forced_evasion`, `area_effect` e falha automática de ação usam `status.removed` com `cause: consumed` e operações `forced_evasion`, `area_effect` e `action_failure`. A expiração reativa ao fim de turno e os custos acionados por `environment.tick` mantêm contexto declarativo mesmo sem uma ação de combate, usando uma ação de sistema identificada pelo efeito.

- Status limitados ao combate emitem `status.removed` ao limpar no fim da luta, com `removalOperation: combat_end` e a ação de sistema `system:combat-end`. Status `releaseWhenSourceDead` usam `cause: source_dead`, removem o vínculo e restauram a forma/facção antes de avaliar reações pelas tags restauradas do portador.
- Quando uma aplicação de maior Potência substitui status do mesmo ID, o motor já instala e transforma a nova instância antes de emitir `status.removed` para a antiga, com `cause: replaced` e `removalOperation: status_replacement`. A reação usa o executor compartilhado, a ação de sistema `system:status-replacement` e um registro próprio no log quando há efeitos ou regras executados; aplicações iguais ou mais fracas continuam preservando a instância ativa e não disparam remoção.

## Decisão executada — Coração da Besta do Dragão (07/12/2026)

- A ficha canônica determina que o Coração da Besta reduz a Duração dos debuffs, mas não informa a fração. O jogo usa `0,5` como valor configurável inicial, aplicado a controle, debuffs e dano periódico pelo multiplicador universal de categoria de status.
- O efeito reduz Duração sem alterar Potência. O arredondamento para baixo segue a regra universal da aplicação de status; por exemplo, Duração 5 resulta em 2.
- Forma Completa continua sendo uma transformação racial persistente que duplica atributos físicos quando selecionada. Motim no Céu foi implementado separadamente; os demais traços do Dragão continuam pendentes e não são marcados como concluídos na matriz.

## Decisão executada — Motim no Céu dracônico (07/12/2026)

- A restrição canônica de Dragões a pactos, bênçãos e benefícios de deuses, anjos e demônios reutiliza a tag universal `base:draconic`. A mesma regra declarativa também cobre Dragonborn, sem identificar a raça dentro do motor.
- Qualquer ator dracônico rejeita buffs recebidos diretamente de fontes marcadas `base:divine`, `base:celestial`, `base:profane` ou `base:demonic`, e suas ações com as propriedades `divine-vow` ou `profane-vow` são proibidas. Cooperação de aliados sem essas tags continua permitida.
- A distinção entre fonte direta e ajuda indireta depende das tags de origem declaradas pelo conteúdo; não se infere natureza divina a partir do nome da habilidade.

## Decisão executada — Escamas do Imperador (07/12/2026)

- Receber dano ativa `core:defense-increase` 3/1, no máximo uma vez a cada quatro turnos próprios. Como o texto canônico não limita a proteção à Forma Completa, a reação funciona em qualquer forma do Dragão.
- A tag de capacidade `base:imperial-scales` compartilha o cooldown universal do motor de eventos; outros conteúdos podem reutilizá-la sem identificar a raça Dragão no núcleo.

## Decisão executada — Coroa que Sangra (08/12/2026)

- A reação compara o dano final após os estágios de dano, estado e defesa do pipeline com 120% do HP máximo; o texto canônico não fixa o estágio de comparação. A fronteira é estrita: exatamente 120% não ativa, dano maior ativa.
- Um golpe qualificado aplica `core:protection` 7/1 e `core:bleeding` 10/4 por operações reutilizáveis da tag `base:bleeding-crown`. O Coração da Besta do próprio Dragão reduz a Duração do Sangramento para 2 pela regra racial universal de dano periódico.
- A adaptação mantém a escala de redução de dano já canônica em Proteção (10% por Potência), sem introduzir um novo efeito de status nem uma condição especial do Dragão no núcleo.

## Decisão executada — Lorde das Criaturas (08/12/2026)

- A categoria de adversários bestiais/monstruosos usa a tag extensível `base:beast`, já presente no bestiário. Conteúdos e mods podem participar da regra ao marcar essa tag, sem adicionar identificadores de raça ao motor.
- `on_combat_start_effect` agora aceita `targetTagsAny`; a reação dracônica aplica `core:attack-reduction` 2 a todos os inimigos bestiais. A ficha diz que o efeito dura pelo restante da luta, então o status fica `persistent` e `combatOnly`; o encerramento do combate o remove pelo mecanismo universal.
- O primeiro ataque bestial que acerta dispara `attack.hit` antes da aplicação de dano. A regra, limitada a uma ativação por combate, usa `forced_evasion` e aplica `core:terror` com Potência 0 e Duração 2 ao agressor. O motor trata Potência 0 como 1 para os cálculos pertinentes, preservando o formato canônico.
- `forced_evasion` agora pode declarar status para o atacante ou defensor interceptado. Cada status continua passando por imunidades, precedência, aplicação e reações universais. Erros, ataques já evadidos e bloqueados não consomem a reação porque não chegam ao gatilho `attack.hit`.

## Decisão executada — Tirano do Dragão (08/12/2026)

- “Mais de dois turnos sem acertar” significa três fins de turno próprios consecutivos sem acerto bem-sucedido de uma ação com dano. Qualquer acerto posterior zera a contagem de inatividade; erros, evasões, bloqueios e ações sem dano não contam como acerto.
- Ao encerrar a Forma Completa, atributos e máximos de HP/Tenacidade retornam aos valores anteriores à transformação. O HP e a Tenacidade atuais preservam suas proporções; arredondam para baixo, conforme a regra universal.
- A operação guarda um snapshot no ator de combate. Saves antigos sem snapshot usam os multiplicadores declarados na operação; atributos ausentes não são criados pelo caminho de fallback.
- A penalidade Confusão 2/1 passa pelo executor comum, respeitando imunidade, precedência de efeitos e reações de aplicação. O término da forma é local ao personagem e ao combate atual.

## Decisão executada — Sopro Elemental do Dragão (08/12/2026)

- A ficha canônica define Tributo 5, mas o modelo atual não possui um recurso Tributo. O custo foi adaptado para cinco unidades do status `core:charge`, consumidas pela propriedade universal `statusCost`. Acertos bem-sucedidos geram uma Carga para que Dragões Mana e sem Mana consigam pagar o custo no combate automático.
- A ficha não fixa o dano base; o valor inicial configurável é 50 de dano mágico. O elemento selecionado determina o elemento do dano. Ações Mana causam ×2 e avançam maestria da afinidade escolhida; as demais causam ×1,5 e não recebem progressão de Mana.
- A regra é declarada por `elementChoiceRequiresEnergyPath`, `elementChoiceLocksAfterSet` e `elementChoiceInstruction` em `racialMechanics`; o seletor e a interface seguem esses campos sem identificar a raça no núcleo. Em Mana, só afinidades possuídas podem ser escolhidas e remover uma afinidade limpa a seleção racial correspondente; nos demais caminhos, a escolha inicial é fixa.
- `masteryFromElementPath` e `energyPathMultipliers` generalizam progressão e modificadores energéticos por ação; `statusCost` faz débito parcial ou total de qualquer status, dispara os eventos de remoção pertinentes e respeita bloqueio de ações energéticas. O conteúdo não exige condicionais pelo ID da raça no motor.

## Decisão executada — Biblioteca Draconiana (08/12/2026)

- O sistema de Mana já desbloqueia automaticamente técnicas por afinidade, nível e maestria. Para tornar “pular o método de aprendizado” uma vantagem real sem remover requisitos independentes, a Biblioteca semanal ignora somente `requiredMastery`; afinidades selecionadas e nível continuam obrigatórios. Técnicas aprendidas continuam conhecidas mesmo quando o contador de uso semanal reinicia.
- Uma semana é identificada pelo início de segunda-feira em UTC, seguindo o calendário semanal já usado na economia. Isso torna uso e reconciliação determinísticos entre sessões offline.
- O registry declara `techniqueLibrary` com ID estável, caminho, fonte da afinidade, limite semanal e opção de bypass. O serviço não identifica `dragon`; o mesmo conteúdo pode declarar a operação em raças e mods.
- O save armazena IDs em `learnedEnergyTechniqueIds` e usos da semana em `racialTechniqueLibraryUses`. A progressão energética incorpora as técnicas aprendidas, disponibilizando suas ações no combate automático sem criar uma lista de combate separada.

## Decisão executada — forma parcial do Dragão (08/12/2026)

- A ficha canônica nomeia formas humanoide, parcial e completa, informa ×2 para a completa, mas não define multiplicador para a parcial. A forma humanoide foi declarada como padrão ×1, a Forma Completa conserva ×2 e a Forma Parcial recebe ×1,5 como valor intermediário inicial configurável.
- O campo universal `racialMechanics.defaultFormId` deixa formas-padrão explícitas em conteúdo oficial e de mods. Personagens legados sem `racialForm` resolvem a forma padrão declarada sem regravar ou migrar o save.
- A seleção de Forma Parcial altera os seis atributos físicos projetados no combate, incluindo os máximos de HP e Tenacidade. As Escamas do Imperador não dependem da forma, conforme a regra canônica já adaptada.

## Decisão executada — Iluminação nos Olhos do Kong (08/12/2026)

- A ficha diz que um ataque observado é memorizado e que rever a mesma ação concede Pressa 4/1 para reagir/desviar, sem definir retenção entre lutas. A memória é limitada ao combate atual; assim, a ação repetida concede Pressa antes da rolagem de acerto/evasão, enquanto outra expedição começa sem conhecimento presumido.
- O registro usa o ID estável da ação recebida. A operação universal `memorize_action` e a condição `includes_field` permitem a mesma regra em conteúdo oficial ou mod, sem guardar lógica de Kong no núcleo; Pressa usa o status universal e seus modificadores normais de Velocidade.
- A lista de IDs faz parte do estado do ator e é copiada ao pausar/retomar a simulação. Arena e expedições offline percorrem o mesmo evento `attack.incoming`; a tela racial descreve o gatilho e a recompensa.
- `attack.incoming` aceita apenas operações que o resolvedor executa nesse ponto: memória da ação e aplicação de status próprios (`on_self_effect`/`on_self_effects`). O registry valida o formato de lista, e o motor aplica cada payload válido pelo pipeline normal de imunidade, prioridade e substituição, ignorando entradas malformadas com segurança.

## Decisão executada — Tiara Dourada do Kong (08/12/2026)

- O gatilho é o evento universal `turn.end`. Uma ação selecionada com dano conta como tentativa mesmo que seja bloqueada, falhe ou erre; uma ação de suporte e um turno sem ação selecionável não contam como ataque. Assim, o comportamento não depende de uma condição de acerto.
- O motor passa a incluir a ação selecionada no contexto de encerramento. Quando nenhuma ação foi selecionada, usa um contexto sintético sem dano; o mesmo resolvedor universal executa reações declarativas para os demais conteúdos e mods.
- Após as mecânicas de status do fim do turno, a Tiara aplica Feridas Dolorosas 5/3 e Frágil 2/3 pelo pipeline comum. Imunidades, precedência, resistências e expiração continuam seguindo o catálogo universal de status. Os efeitos começam sua duração a partir do fim do turno em que foram aplicados.

## Decisão executada — Ira do Rei de Jade do Kong (08/12/2026)

- Como a ficha diz “ataque sagrado/profano” sem exigir acerto, a adaptação dispara em `action.used`, após custos e falhas da ação serem resolvidos e antes da rolagem de acerto. Uma ação sagrada/profana executada aplica Confusão 6/6 e Frágil 4/3 mesmo se errar; uma ação impedida ou que falha antes de `action.used` não aplica os status.
- Elemento `holy` ou `profane` identifica a propriedade elemental do ataque. Essa comparação em JSON pode ser reutilizada por qualquer raça, item, habilidade ou mod.
- A ficha cita Pele de Bronze ativa como exceção, sem definir obtenção, custo ou duração. A ficha do personagem oferece uma escolha persistente entre Ira do Rei de Jade (padrão, mantendo o comportamento anterior) e Pele de Bronze; uma ação de suporte automática gasta quatro Cargas e aplica `core:bronze-skin` por três turnos. O custo reutiliza o limiar canônico de quatro Cargas da Benção, e a duração inicial configurável acompanha a escala de três turnos da Frágil da própria Ira; ambos são adaptações de jogo, não valores atribuídos à fonte.
- A ação, o status e a preferência usam registries/condições universais; a exceção continua sendo consumida pela tag declarativa `race:kong-jade-wrath`, sem lógica específica de Kong no motor. Se a postura estiver em Pele de Bronze sem quatro Cargas, o marcador não é ativado e a Ira segue aplicável.
- “Buff externo” significa um status da categoria `buff` aplicado ao Kong por outro ator de combate (`source.id != target.id`). O status do próprio Kong conserva a duração. O multiplicador 0,5 usa o pipeline de status vigente, com arredondamento para baixo e duração mínima universal de um turno.
- Confusão e Frágil têm `interactionId` separados: o runtime limita aplicações por interação e descartaria uma das duas operações se compartilhassem o mesmo ID. Ambas continuam declaradas em uma única tag racial e passam pelo pipeline universal de imunidade, potência, duração e duplicatas.

## Decisão executada — Clones de Fio do Kong (08/12/2026)

- `CombatSummonSpec.inheritActor` é uma capacidade universal para summons que precisam herdar identidade ou atributos do invocador. Para os clones, nome, espécie, altura, massa e tags são copiados; atributos efetivos são multiplicados por 0,1 e arredondados para baixo. Velocidade mantém mínimo 1, exigido pelo escalonador de combate. A cópia conserva suas tags raciais, mas luta com um ataque básico gerado pelo summon.
- Clones têm 1 HP como representação do corpo frágil e usam a reação declarativa reutilizável `despawn_on_hit`. `damage.received` só é emitido após um ataque confirmado; assim, a cópia se dissipa mesmo com dano final zero, mas sobrevive a erro, evasão e bloqueio. A morte normal remove o clone da seleção de alvos e da luta.
- “Sem limite de clones” foi interpretado como ausência de limite cumulativo/per-combat. Como a ficha não define frequência e o jogo executa ações continuamente, a invocação recebe cooldown inicial configurável de 20.000 ms por ação. Esse cooldown controla apenas cadência e pode ser ajustado em JSON; não limita o número total.
- `CombatAction.cooldownMs` é universal e grava prazos em tempo mundial quando a simulação tem `worldTimeStartMs`, ou em tempo local no combate isolado. O prazo sobrevive à transição entre encontros, mantendo a mesma cadência nas expedições offline.
- `movement.swap` é uma operação universal de ação que troca as coordenadas de ator e alvo de forma atômica. A ação racial `Troca com Clone` filtra aliados pela tag `race:kong-hair-clone` e consome seis `core:charge` pelo mecanismo existente de custo de status.

## Passo das Nuvens de Kong — 08/12/2026

A ficha canônica descreve Nimbus como montaria voadora com velocidade quatro vezes maior que a de Kong, sem definir custo, duração, HP, dano ou recarga. O jogo não cria um combatente independente para Nimbus: a nova operação declarativa `mount` aplica `base:flying` ao cavaleiro e multiplica sua velocidade efetiva por quatro, o que reduz o intervalo de ação pela mesma proporção. Isso torna a velocidade de Nimbus relevante para o combate idle sem inventar ataque, HP ou custos para a montaria. A ação automática pode ser usada uma vez por combate; a montaria integra o estado de combate persistido nas sessões offline.

Como Nimbus não tem requisito de invocação descrito, Kong recebe a capacidade declarativa de travessia `flight` desde a seleção racial, permitindo rotas que pedem voo. A interface pós-combate mostra nome e velocidade da montaria. As operações de invocação e montaria publicam o evento universal `summon`, para que reações declarativas reutilizáveis também respondam a essas ações. A ficha não especifica duração, então a montaria permanece ativa até o fim daquele combate.

Validação local (08/12/2026): passaram 1.695 testes em 79 arquivos com 100% V8 (9.124 statements, 10.048 branches, 2.062 functions e 8.267 lines); typecheck, ESLint, Prettier, registry, changelog, build web/Capacitor, `assembleDebug` e `lintDebug` também passaram. APK debug de 15.750.875 bytes; SHA-256 `df31b384d14895fc41a5b52f97ec9c2b3c91117c0623d6e8d3c739cbb07a2b4c`. A execução GitHub e o artefato publicado serão adicionados após o push.

## Tédio do Mais Forte de Kong — 08/12/2026

A ficha canônica diz que Kong age por último e que o Elixir Dourado não funciona contra oponentes mais fracos em nível/atributos. O combate idle é ordenado por horário de evento; `combatOrder: "last"` decide empates no mesmo horário para preservar a cadência real de cada ator. Alvos são considerados inferiores quando estão abaixo de Kong em nível e em todos os seis atributos físicos efetivos. Igualar ou superar Kong em qualquer uma dessas comparações permite o Elixir. O conteúdo expressa essa regra com condições compostas OR (`requirementsAny`) e comparações genéricas de atributos/nível; o mesmo campo pode ser usado por outros conteúdos e mods.

O gate é aplicado antes da seleção de alvo e da cobrança de Carga. Ele suprime Pressa/Carga ao acertar, Proteção ao receber dano de um alvo inferior e a ação automática de Benção quando o oponente escolhido é inferior. A ordem, as comparações e a reação continuam na mesma simulação de combate usada por atividades e expedições offline; os campos são opcionais para saves existentes.

Validação local (08/12/2026): 1.700 testes em 79 arquivos; cobertura V8 100% — statements 9.128/9.128, branches 10.055/10.055, functions 2.066/2.066 e lines 8.271/8.271. Typecheck, ESLint, Prettier, registry/conteúdo, changelog, build web, APK debug e `lintDebug` com Gradle 8.14.3 passaram. APK de 15.751.713 bytes; SHA-256 `82963eadf0f4043408442c5b252c0bd395ca3e4af98024de7044007d40083c7a`. Os workflows e o APK remoto serão vinculados após o push.

## Elixir Dourado: idade biológica e doenças — 08/12/2026

- A idade biológica usa uma extensão versionável no próprio personagem, inicia em 18 anos e avança em anos completos por 365 dias do relógio real; `racialMechanics.biologicalAgeRateMultiplier` permite personalizar a taxa por raça/mod, e Kong declara zero para parar o envelhecimento. Como as fichas não definem penalidades por idade, o número é informativo e não altera atributos.
- Personagens novos são ancorados na criação. Para saves antigos, a reconciliação automática de leitura permanece pura; a âncora é adicionada na primeira ação transacional iniciada pela interface, evitando escrita redundante durante refresh. Depois da âncora, o valor persiste normalmente e o relógio real inclui o tempo offline.
- A imunidade de Kong cobre a categoria declarativa `disease`, aplicada pelo resolvedor comum de status junto da imunidade específica a `core:poison`. O mesmo campo categorial é reutilizável por qualquer raça, conteúdo oficial ou mod.
- A ficha racial exibe idade calculada e imunidades categóricas. Doença ainda precisa ser marcada por status como categoria `disease` na definição de conteúdo para que a imunidade a bloqueie.

Validação local (08/12/2026): 1.722 testes em 80 arquivos; cobertura V8 100% — statements 9.166/9.166, branches 10.100/10.100, functions 2.074/2.074 e lines 8.304/8.304 (86 arquivos cobertos, três vazios). Typecheck, ESLint, Prettier, registry, changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK debug local: 15.752.788 bytes; SHA-256 `ceb2ccb687ae88220fbefb8d381febf9cff06636cdea133f7cf4b6df4be7cfcf`. [CI](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/48030911427) e [Android](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/48030841938) passaram; [APK remoto](https://github.com/SatoshoiDaemon/eternity-realms/actions/runs/48030841938/artifacts/16153073630), 10.710.608 bytes compactados, digest `1424e36de53432a9e0c06b80e20b98064505e5aa27b8e95e7fb1160d94b3eaf5`, expira em 22/12/2026. A Fase 4.1 permanece em andamento.

## Custos Elementais em ambientes urbanos e fechados — 08/12/2026

A ficha canônica diz que ambientes urbanos e fechados dobram os custos do Elemental, sem restringir o efeito a um único recurso. O combate agora aplica o modificador declarativo `environment_modifier.resourceCostMultiplier` aos custos de recurso de ações e aos custos de status, como Carga. Cidades imperiais são ambientes urbanos; cavernas, cavernas vulcânicas e a hazard `enclosed-space` representam ambientes fechados. Cada regra ambiental ativa multiplica o custo de forma independente, então urbano e fechado juntos resultam em ×4. Custos de recurso e status fracionários arredondam para baixo, inclusive para zero; quando há saldo de status com Potência zero, o cálculo universal ainda o trata como uma unidade.

O cálculo é feito pelo motor compartilhado de combate. A tag `race:elemental-single-origin` declara as regras para `environment.tick`; não há verificação de raça nova no pipeline. O mesmo mecanismo aceita futuras tags, regras ambientais e conteúdos de mods. Custos de Mana, custos `statusCost`, propriedades `requires-charge-*` e custos declarados em efeitos de área/alvo usam a regra. A expedição offline testa Mana em uma atividade real e persiste o saldo após a reconciliação.

Validação local (08/12/2026): 1.736 testes em 80 arquivos; cobertura V8 100% — statements 9.182/9.182, branches 10.126/10.126, functions 2.078/2.078 e lines 8.322/8.322 (86 arquivos cobertos, três vazios). Typecheck, ESLint, Prettier, 52 testes de registry, changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK debug local: 15.754.825 bytes; SHA-256 `835eee5b327854c093e858e4fa2d8605599b4b7d51a3609812008558b4ecc0c3`. A Fase 4.1 continua em andamento.

## Mix Elemental do Elemental — 08/12/2026

- As sete afinidades usam ações declarativas próprias para iniciar e acumular `race:elemental-mix`. Cada ativação consome 12 Cargas e adiciona uma Potência, com máximo 7/1. O status universal entrega +10% de Força, Velocidade e dano mágico por Potência. A ação só está disponível enquanto o debuff da origem permanece no personagem.
- Mix concede imunidade somente ao debuff correspondente à origem escolhida. A remoção desse debuff também remove Mix; efeitos de outros elementos continuam funcionando normalmente. As sete imunidades e limpezas são regras declarativas nos eventos comuns de status.
- O custo canônico de manutenção é cobrado ao fim de cada turno próprio. A primeira cobrança ocorre no turno seguinte ao despertar, já que o combate executa a ação que ativa o Mix antes da etapa final do turno; ativações adicionais no mesmo combate pagam a manutenção no próprio turno. Essa cadência é configurada por `skipInitialTurnEnd` na operação reutilizável `status_stack`.
- Manutenção passa pelo mesmo multiplicador ambiental de custos de recursos e status. Custos fracionários arredondam para baixo; se o custo final for zero, não consome Carga nem remove o efeito. Sem Cargas suficientes para pagar um custo positivo, o Mix termina.
- Ficha racial lista ações automáticas e prioridades editáveis; o painel de combate apresenta potência, duração e descrição do status ativo. As ações e o estado rodam no mesmo motor de combates de expedição e sessão offline.

## Forma Verdadeira e voo do Elemental — 08/12/2026

- A transformação é uma forma racial selecionável e persistente, sem custo ou nível mínimo adicional porque a ficha não define esses requisitos. Ela troca o corpo físico por uma forma energética, adiciona a capacidade `flight` e libera a Escadaria das Nuvens em Caelum, atividade existente com gates de nível e região.
- Não foram atribuídos multiplicadores de atributo, defesa ou dano à forma: a ficha não quantifica essas propriedades. A altura da Forma Verdadeira é um perfil configurável e sem limite máximo; 1,7 m é apenas o valor inicial. A nova opção `heightProfile.formId` é genérica e deixa o perfil disponível somente durante a forma declarada; o valor salvo continua no personagem.
- O jogo não simula respiração ou sono como recursos, então esses requisitos biológicos não geram custos. A forma comunica na ficha a ausência dessas necessidades, enquanto energia continua sendo o único recurso biológico explicitado na fonte.
- Validação local após este checkpoint será registrada com suíte, cobertura, Android e APK após a execução integral.

Validação local da Forma Verdadeira (08/12/2026): 1.766 testes em 80 arquivos; V8 100% — statements 9.191/9.191, branches 10.142/10.142, functions 2.078/2.078 e lines 8.329/8.329 (86 arquivos cobertos, três vazios ignorados). Typecheck, ESLint, Prettier, 52 testes de registry, changelog, build web, `assembleDebug` e `lintDebug` passaram. APK debug de 15.758.818 bytes; SHA-256 `4a14a4c3d4c0db34d08d885c6306ed209bfc41cd72d0c9302f9dd722e03f5abf`.

Validação local da não agressão natural do Elemental (08/12/2026): suíte completa com 1.770 testes em 80 arquivos; V8 100% — statements 9.196/9.196, branches 10.148/10.148, functions 2.078/2.078 e lines 8.334/8.334 (86 arquivos cobertos, três vazios ignorados). Typecheck, ESLint, Prettier, 52 testes de registry, validação de changelog, build web, `assembleDebug` e `lintDebug` com Gradle 8.14.3 passaram. APK debug de 15.759.866 bytes; SHA-256 `09058072e6292cc37ff25fca555570fc86b53d681b20c81d8736e9be31e241a6`.

## Não agressão natural do Elemental — 08/12/2026

A ficha afirma que monstros não atacam Elementais naturalmente. As tags dos inimigos não tinham uma classificação completa; os 52 registros atuais agora declaram explicitamente `base:monster`, `base:beast` ou `base:human` (33, seis e 13 registros, respectivamente). Inimigos humanoides de nome/lore explícitos recebem `base:human`; demais entidades não humanas do bestiário recebem `base:monster`, enquanto bestas conservam `base:beast`.

A regra racial observa `targeting.check` e bloqueia ataques de `base:monster`/`base:beast` cuja fonte ainda não conste em `provokedBy` do alvo. Os eventos compartilhados `damage.received` e `status.incoming` de `base:monster` registram a fonte quando ela causa dano ou aplica com sucesso um status hostil (DoT, debuff ou controle) vindo do lado oposto, permitindo que o mesmo atacante retalie contra quem o provocou. Buffs e status rejeitados não provocam. `base:beast` já tinha esse comportamento e passa a participar do mesmo gate. Humanos continuam agressivos normalmente. A decisão reproduz o contrato de provocação que já operava para Fadas e mantém as condições nos registries, sem identificar IDs individuais no motor.

A integração usa o combate normal de atividades e expedições; o teste offline com a Sentinela Mineral confirma bloqueio antes da provocação e retaliação após o ataque Elemental. A ficha racial exibe o traço como característica mecânica. O impulso Elemental de proteger a natureza segue pendente porque a fonte não define ações ou gatilhos específicos e precisa de adaptação comportamental própria.

## Amigo da Natureza do Elemental — 08/12/2026

- A ficha diz que a proteção da natureza tem prioridade sobre os objetivos, mas não especifica uma classe universal de ameaça ecológica nem a ordem de seleção no combate idle. A adaptação declara alvos com `base:nature-threat` e dá a eles preferência automática no alvo de ataque do Elemental.
- Caçador de Dragões (`core:p4-vaeloria-3`) é o primeiro registro oficial com essa marca, porque a caça de seres dracônicos ligados à natureza cria um conflito concreto com o impulso do Elemental. O marcador pode ser usado por qualquer conteúdo e futuras raças ou mods, sem IDs individuais no motor.
- `targetTagPriority` é uma extensão universal de `targeting_modifier`: valida pelo menos uma tag, exige referências existentes e eleva qualquer alvo compatível acima dos alvos comuns. Alvos comuns continuam selecionáveis quando não existe ameaça elegível.
- A ficha racial mostra a preferência automática. Testes cobrem a seleção do inimigo oficial e a seleção normal de uma raça sem a regra.

Validação local do Amigo da Natureza (08/12/2026): 1.773 testes em 80 arquivos; cobertura V8 100% — statements 9.211/9.211, branches 10.168/10.168, functions 2.079/2.079 e lines 8.349/8.349 (86 arquivos cobertos, três vazios ignorados). Typecheck, ESLint, Prettier, 52 testes de registry, changelog, build web, `assembleDebug` e `lintDebug` passaram com Gradle 8.14.3. APK debug local de 15.760.520 bytes; SHA-256 `6ebe6406095f4e989b00bf75788233d687c8748f343a999f06b8d2b098825ccd`.

## Atribuição de Potência após consumo parcial — 08/12/2026

Os registries canônicos definem Potência, custos de status, efeitos vinculados a uma fonte e remoção das contribuições quando essa fonte morre, mas não especificam a ordem de gasto em consumo parcial genérico. A ordem agora é determinística e compatível com reconciliação offline: consumir primeiro `untrackedPotency`, depois as contribuições em ordem lexicográfica de ID. `status_exchange` prioriza a contribuição do usuário da regra quando ela existe e completa o gasto com as demais contribuições caso necessário.

Ajustes absolutos ou decaimentos sem uma fonte identificável reduzem essas contribuições pela mesma ordem; aumentos sem fonte explícita são guardados como não rastreados. Crescimento de status de ociosidade usa o `sourceActorId` já declarado pelo efeito. Assim, `potency` continua igual à soma das contribuições rastreadas e não rastreadas após custos, e modificadores por fonte e remoções após morte leem valores atuais.

Ao criar ou retomar um estado de combate, snapshots antigos têm os mapas reconciliados com a Potência salva: excesso é removido de Potência não rastreada e depois por ID; valores ausentes ou incompletos são preservados como não rastreados, e entradas sem valor são descartadas. A reconciliação é idempotente.

Consumos parciais alteram o status existente e não emitem `status.removed`; quando a Potência chega a zero, a remoção segue o executor universal e as reações recebem o status anterior ao consumo. A adaptação foi validada por testes de consumo por mecânica, troca de status por fonte, crescimento ocioso da Besta, `status_modify` e entrada legada com contribuição sem valor.

## Karatê dos Homens-Peixe do Tritão — 08/12/2026

- O combate automático usa duas ações declarativas para a técnica: o ataque base aplica Lentidão 12/4 e Confusão 12/4; se houver ao menos 6 Cargas, o Golpe de Maré tem prioridade, gasta 6 Cargas e aplica Frágil 6/4 e Lentidão 24/4. Ambas são ataques do elemento Água em qualquer caminho energético, pois a ficha exige elemento Água mas não afinidade de Mana. O dano-base é igual porque a ficha não especifica aumento de dano.
- O status global `core:slowness` declara limite de Potência 9. A ação racial mantém o valor original 12 ou 24 em seu registro, e o motor universal respeita o teto explícito do status na aplicação, resultando em Potência efetiva 9; nenhuma imunidade é ignorada.
- Tuba-tubarão concede Pressa 5/1 ao Tritão quando o ambiente da luta é `underwater`; essa condição é a adaptação disponível para combate durante a natação. Barganha concede Pressa 2/1 a todo aliado no início de qualquer luta, conforme a ficha.
- Os dois efeitos usam `combat.start`, ações, custo de status e registries universais. A lista automática de técnicas raciais e descrições já aparece na ficha do personagem. Os restantes traços Tritões continuam pendentes e não são considerados completos.

## Confusão acumulada em água doce do Tritão — 08/12/2026

- A ficha canônica diz que água doce acumula Confusão, sem declarar limite. A regra racial usa o evento reutilizável `turn.end` com `status_stack`, atribui a origem ao ator e acrescenta exatamente 1 Potência por turno. Não é criada uma operação específica para Tritões no núcleo.
- O catálogo de Confusão reduz sua Duração a cada turno. Para manter a pilha enquanto a exposição continua, a instância racial é persistente somente dentro do combate (`persistent` e `combatOnly`); o limpador universal a remove quando a luta termina. A Potência acumulada continua usando todas as operações de `core:confusion`, incluindo o dreno de recursos por Potência, e não recebe um limite racial artificial.
- Dross é descrita no lore como uma região atravessada por rios contaminados. A atividade oficial `core:p4-dross-quest-1` agora percorre um trecho explicitamente descrito como rio de água doce; conserva o tipo urbano e o risco Quimtec, enquanto expõe `environment.condition = freshwater` ao combate. A condição especial é uma adaptação jogável da travessia, não uma afirmação de que toda Dross seja água doce.
- Testes comportamentais verificam uma pilha por turno e a execução da regra na simulação da expedição oficial, pelo mesmo caminho usado nas sessões offline.

## Tuba-tubarão em combate submerso — 08/12/2026

- O texto canônico concede Pressa 5/1 ao nadar e +2 Potência de Pressa aos ataques na água, com uma ativação por luta; o escopo exato dessa ativação é ambíguo. No combate idle, a Pressa 5 fica ativa durante toda luta `underwater`; o primeiro ataque de Água que causa dano acrescenta +2 uma vez por combate. A regra não se ativa em ambientes não submersos nem em ataques sem elemento Água.
- A Pressa racial é marcada persistente e exclusiva do combate para representar o benefício enquanto o ator permanece nadando e para não decair no primeiro turno. O aumento reutiliza `status_stack` sobre `core:haste` e seu máximo canônico de Potência 20.
- `damage.dealt` agora recebe `environment` no contexto declarativo compartilhado. Isso permite que tags e mods condicionem reações de dano à situação ambiental sem ramificação especial para Tritões.
- `core:p4-riptide-dungeon-3` é uma incursão adaptada aos naufrágios submersos de Riptide, cuja geografia canônica registra naufrágios e caça aos doze mares; o texto da atividade e `environment.condition = underwater` deixam a condição alcançável no jogo.
- Testes comportamentais verificam Pressa inicial 5, aumento até 7 no primeiro acerto, ausência de acúmulo em ataques seguintes e a ativação na simulação da masmorra oficial.

## Peixe Fora d'Água do Tritão — 08/12/2026

- A ficha canônica dobra Potência e Duração de “debuffs de fogo” em desertos/ambientes áridos. O catálogo atual registra Queimadura (`core:burn`) como único status de fogo; até que outros status de fogo sejam registrados, a regra declarativa amplia somente Queimadura recebida. Ela atua sobre Potência e Duração na aplicação, preservando limites explícitos do status e o arredondamento universal.
- `status.incoming` agora recebe o ambiente atual no contexto comum de regras. O tag do Tritão aplica os multiplicadores universais `status_potency_multiplier` e `status_duration_multiplier` quando `environment.condition = desert` e `status.id = core:burn`; não há ramificação racial no pipeline.
- O ambiente temperado mantém a aplicação sem amplificação. Testes comportamentais verificam as duas condições através da ação de combate de um inimigo.
- As nove localidades canônicas atuais não descrevem deserto ou ambiente árido, e as atividades oficiais não declaram `condition = desert`. O traço está funcional no motor e na ficha; uma atividade oficial que torne essa condição alcançável permanece pendente, sem inventar geografia para habilitá-lo.

## Necessidade de Ritmo do Tritão — 08/12/2026

- A ficha dobra a Duração de Atordoamento ou de movimento debilitado por terceiros. A adaptação declara o multiplicador universal para Atordoamento, Congelamento, Lentidão, Paralisia, Terror e Hipotermia, todos status canônicos que impedem ações ou alteram velocidade. Enraizamento não recebe o multiplicador porque sua regra declara apenas Potência e não possui contador de Duração.
- A condição `source.id != target.id` limita a desvantagem a efeitos aplicados por outras entidades. Status autoinfligidos pelo próprio Tritão preservam Duração; multiplicadores de efeitos seguem os limites e arredondamento do pipeline universal.
- Como a ficha não define magnitude nem categorias concretas, a adaptação inicial trata `mountain` e `fortress` como terreno rígido e `rigid-style` como propriedade reutilizável de ação/dano. Ambos causam dano ×1,5 ao Tritão, usando a efetividade canônica de +50%; `mountain` já ocorre em expedições de Caelum, tornando a regra alcançável no conteúdo oficial. O identificador `rigid-style` também fica disponível a novos conteúdos e mods.
- Testes comportamentais cobrem cada status listado, Atordoamento autoinfligido, dano em terreno `mountain`, ataque `rigid-style` e o caso de controle sem vulnerabilidade.

## Facilidade linguística do Tritão — 08/12/2026

- `languageCapabilities` permite `understandsAll`/`speaksAll` com listas de exceção; Draconiano e Demoníaco ficam fora das capacidades do Tritão. A capacidade é genérica e pode ser declarada por conteúdo/mods.
- A partir do nível 100, o Tritão pode escolher uma única língua registrada que ainda não compreenda e fale. A escolha concede compreensão e fala, persiste na extensão `tritonAdditionalLanguage` e permanece fixa; não há regra canônica para trocar o aprendizado.
- O jogo ainda não tinha diálogos oficiais. Foram adicionados dois estudos em Caelum, um Draconiano e outro Demoníaco, para que as exceções e a escolha tenham consequência jogável. Nível, ciclo de cinco minutos, 45 XP e 4 Fragmentos são valores iniciais configuráveis.
- Testes cobrem exceções, desbloqueio por nível, escolha única, save, interface e bloqueio/liberação das atividades.

## Sequência de golpes do Karatê dos Homens-Peixe — 08/12/2026

- A ficha concede +1 Potência a Aumento de Ataque e Aumento de Defesa por acerto do Karatê dos Homens-Peixe, com teto explícito 99/99. O benefício usa o evento universal `attack.landed`, filtrado pela propriedade reutilizável `water-martial-art`.
- Dano real recebido remove os dois acúmulos por `damage.received`; ataques errados e golpes comuns não os aumentam. Um acerto mitigado até zero não conta como dano sofrido e preserva a sequência.
- A adaptação mantém cada buff por até 99 turnos, conforme o limite canônico, e deixa a regra de ataque acessível a conteúdo/mod que reutilize a propriedade. O combate executa ambos os eventos no pipeline padrão usado por expedições e sessões offline.
- Testes comportamentais verificam dois acertos consecutivos, teto de Potência 99, erro, ataque comum, remoção por dano e preservação sob mitigação total.

## Respiração subaquática do Tritão — 08/12/2026

- A infraestrutura já declarava capacidades de travessia para raças, formas e estágios energéticos e aplicava esses requisitos às atividades e sessões offline. A raça Tritão agora declara `underwater-breathing`; a masmorra submersa de Riptide exige essa capacidade.
- O Tritão satisfaz o requisito pela raça e pode iniciar a atividade; personagens sem a capacidade recebem o requisito legível. A ficha mostra o benefício em Mobilidade e travessia.
- O jogo não possui medidor de oxigênio ou regra canônica de sufocamento. Em vez de inventar um cronômetro ou dano, a capacidade habilita a atividade cujo ambiente exige respiração subaquática. A regra usa o gate universal de travessia e permanece extensível a futuras raças, formas e energias.
- Testes verificam a capacidade da raça, a tradução para interface, o bloqueio de personagens humanos e a entrada do Tritão pela fila de sessões offline.
- Registro correspondente no Notion: [Respiração subaquática do Tritão](https://app.notion.com/p/43040b2cc8878167b81fc178042d5930).

## Tuba-tubarão em ambientes de natação — 08/12/2026

- A ficha concede Pressa 5/1 “ao nadar” e +2 Potência de Pressa ao primeiro ataque na água que cause dano, uma vez por luta. O jogo representa água doce da travessia de Dross por `environment.condition = freshwater` e a incursão submersa de Riptide por `underwater`; ambos são ambientes aquáticos existentes e alcançáveis.
- Tuba-tubarão agora usa `anyConditions` para atuar nos dois ambientes, tanto em `combat.start` quanto em `damage.dealt`. A Pressa 5 persiste durante a luta, e apenas o primeiro ataque de Água que causa dano adiciona +2; `maxUsesPerCombat` continua aplicado pelo motor universal.
- Não foi criado um simulador de natação fora de combate. O benefício é executável nas atividades oficiais que põem o Tritão na água e entra na simulação comum online/offline; a ficha e os ambientes existentes comunicam a condição.
- Testes cobrem os dois ambientes no combate e a interação com a travessia oficial de Dross, incluindo o acerto de Água e a limpeza dos efeitos no encerramento da luta.
- Fonte canônica: [Sistemas originais do RP — Tritões](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289). Decisão registrada no Notion: [Tuba-tubarão durante natação em Dross e Riptide](https://app.notion.com/p/43040b2cc8878136b307db8a19483c4e).

## Sentidos imprecisos do Tritão em terra — 08/12/2026

- A ficha canônica diz que os sentidos do Tritão são imprecisos em terra, mas não especifica penalidade nem teste de percepção. O combate já representa percepção ofensiva por precisão do ataque, então a adaptação aplica uma redução configurável de 20 pontos percentuais à precisão em ambientes fora de `underwater` e `freshwater`.
- A intensidade usa o status racial declarativo `race:triton-imprecise-senses` (Potência 20, −1 ponto percentual por Potência) e o modificador universal `accuracy`. O status é persistente apenas até o fim do combate e não altera atributos, dano ou comportamento fora da luta.
- A precisão continua limitada pelo pipeline de acerto existente. Os ambientes aquáticos oficiais excluem a penalidade; qualquer novo ambiente pode usar as mesmas condições ou configurar o modificador no conteúdo racial.
- Um teste comportamental usa o mesmo ataque e seed no deserto e em água doce; o ataque erra em terra com precisão efetiva de 80% e acerta na água com precisão de 100%.
- A reconciliação offline de uma sessão em expedição urbana registra a aplicação do status racial pelo executor padrão do combate.
- Fonte canônica: [Sistemas originais do RP — Tritões](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289).
- Decisão correspondente no Notion: [Sentidos imprecisos do Tritão em terra](https://app.notion.com/p/43040b2cc88781cc9659e4f6c9094202).

## Ambientes elementais da Fada — 08/12/2026

- A ficha canônica diz que a Fada recebe Aumento de Ataque 3/1 em ambientes do elemento escolhido, mas não enumera os ambientes do mundo do jogo. O combate usa `CombatEnvironment.elements` como dado explícito e extensível; a regra racial compara essa lista com `actor.racialElement` em `environment.tick`.
- A configuração inicial associa a incursão `volcanic_cavern` ao Fogo, a masmorra submersa de Riptide à Água, as expedições montanhosas de Caelum ao Ar e as expedições de vale natural de Xochitlan à Terra. Esses mapeamentos são campos de conteúdo editáveis, não novas afirmações do lore; futuras áreas e mods podem declarar elementos diferentes ou múltiplos.
- Potência 3 do status universal `core:attack-increase` representa +30 no atributo ofensivo, e Duração 1 é renovada pelo tick ambiental antes das ações da Fada. A habilidade termina normalmente ao sair do combate; nenhum bônus permanente é salvo.
- `CombatEnvironment.elements` é validado pelo schema de expedições e clonado na criação e continuação do combate. Como as sessões offline executam o mesmo motor, a regra e o campo ambiental são persistidos nos registros da expedição.
- A ficha racial expõe o bônus. Testes cobrem todas as quatro escolhas, divergência de elemento, mudança de dano, ficha e uma expedição offline real.
- Fonte canônica: [Sistemas originais do RP — Fadas](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289).

## Necessidade de repouso do Boneco — 08/12/2026

- **Escopo:** executar a necessidade de descanso do Boneco na rotina offline, sem marcar a raça inteira como concluída.
- **Regra adaptada:** mais de quatro dias desde o último repouso habilitam o desgaste no próximo combate. Cada combate elegível reaplica `core:fragile` 1/1 e `core:attack-reduction` 5/1; a Potência aumenta por combate concluído e fica registrada em `Character.extensions.racialRestNeeds` até o repouso.
- **Leitura na ficha:** antes da primeira luta pós-prazo, mostrar o estágio que será aplicado no próximo combate; depois de cada luta, mostrar a Potência acumulada que será aplicada na seguinte. Isso evita descrever um efeito pendente como se já estivesse ativo fora de combate.
- **Recuperação:** `activity:doll-rest` é uma atividade declarativa exclusiva do Boneco. Sua duração canônica inicial configurável é três horas; só a conclusão com duração igual ou maior que o requisito zera a contagem. O seletor preenche 180 minutos ao escolher essa atividade.
- **Reconcile e saves:** saves sem histórico inicializam o relógio no primeiro reconcile para evitar desgaste retroativo. O prazo é estritamente maior que quatro dias. A contagem sobrevive a round-trip do save e é incrementada pelo número real de combates resolvidos numa sessão offline.
- **Arquitetura:** `racialMechanics.restNeed` declara IDs, prazo, atividade, recuperação e status. O registry valida atividade racial e efeitos registrados; o activity gate, o simulador de expedições e a ficha racial consomem os mesmos dados genéricos.
- **Fonte:** [Sistemas originais do RP — Bonecos](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289). A reconstrução corporal continua pendente.

## Transplante de coração do Boneco — 08/12/2026

- **Regra canônica:** após o nível 100, instalar um coração humano remove a desvantagem Sem Coração, mas o Boneco perde Ser Artificial.
- **Obtenção configurável:** o personagem desbloqueia a transformação no nível 101 e compra um Coração Humano por 100 Fragmentos na loja permanente. O custo e a disponibilidade são dados de conteúdo, pois o cânone não os especifica.
- **Escolha e persistência:** a ficha oferece uma única ação depois que o requisito de nível e o item estão disponíveis. Aplicar a transição consome uma unidade e salva `heart-transplant` em `Character.extensions.racialTransitions`; saves preservam a escolha e não há reversão.
- **Consequências mecânicas:** `mechanicOverrides` remove o bloqueio à regeneração e às seis atividades de treino físico. As interações de imunidade a Confusão/Charme e rejeição de buffs externos ficam desativadas; os recursos do corpo artificial para Titeleiro e Encanto Mágico continuam habilitados. A ficha marca Sem Coração e Ser Artificial como inativos.
- **Arquitetura e validação:** `racialMechanics.transitions` é um mecanismo declarativo reutilizável, validado contra itens, características e interações existentes. O ator recebe os modificadores efetivos, o gate de atividades habilita treino após a mudança e o estado segue pela reconciliação offline e save. O motor universal filtra interações pelo dono da tag, mantendo as condições de origem do efeito intactas.
- **Fonte:** [Sistemas originais do RP — Bonecos](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289). Reconstrução corporal continua pendente; Boneco permanece parcialmente implementado.

## Quebrado do Boneco — 08/12/2026

- **Regra canônica:** dano estritamente superior a 10% do HP máximo ou um ataque massivamente mais forte aplica Frágil 2/1 ao próprio Boneco pelo restante do combate.
- **Adaptação:** `damageRatio > 0.1` executa o limiar estrito. Como o motor não infere força narrativa, a propriedade universal reutilizável `mass-strength` representa ataques massivamente mais fortes e pode ser declarada por conteúdo ou mods.
- **Execução:** a reação `damage.received` aplica `core:fragile` ao Boneco, com Potência 2, persistência durante o combate e remoção no evento `combat_end`. `heavy` sozinho não ativa o gatilho.
- **Validação:** teste comportamental confirma que exatamente 10% não ativa Quebrado, que dano acima do limiar e `mass-strength` ativam Frágil 2/1 no Boneco. O atacante não recebe o estado como consequência desse traço.
- **Estado restante:** restauração de consciência pelo criador original e reconstrução de membros seguem pendentes; Boneco permanece parcial.
- **Fonte:** [Sistemas originais do RP — Bonecos](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289).

## Ações automáticas nos Talentos Humanos — 09/12/2026

- **Base canônica:** Humanos podem criar Talentos exclusivos nos marcos 1, 200, 500 e 700; Prodígios recebem um Talento adicional. A ficha não especifica tipos de ação, valores, alvos, custos energéticos ou cooldowns.
- **Adaptação executada:** cada Talento pode conceder ataque físico, magia ou cura automática. O jogador define valor, alvo (`enemy`, `lowest_enemy_hp`, `ally`, `lowest_ally_hp` ou `self`) e, opcionalmente, um status registrado com Potência/Duração configuráveis.
- **Cadência e custos:** a ação usa a cadência e precisão padrão do ator e participa da lista automática de ações. Nenhum custo de recurso ou cooldown é presumido porque a fonte não os define; disponibilidade continua restrita aos slots raciais desbloqueados.
- **Motor universal:** ações são projetadas como `CombatAction` com origem racial e entram no mesmo seletor de alvos, resolução de dano/cura, imunidades, prioridade de status e persistência do combate usados pelas demais ações.
- **Interface e saves:** a ficha usa `GameSelect` e controles próprios do jogo para tipo, alvo, status e valores. O save mantém o efeito; saves antigos continuam compatíveis.
- **Validação:** testes comportamentais verificam ataque automático no alvo escolhido, aplicação de Atordoamento, magia, cura, validação de status e round-trip do save.
- **Fonte canônica:** <https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289>.

## Restauração de consciência do Boneco — 08/12/2026

- **Regra canônica:** ao chegar a 0 HP, a consciência desliga e só o criador original pode restaurá-la.
- **Adaptação single-player:** o único controlador do save é tratado como o criador original do personagem. A restauração requer que esse controlador solicite e conclua `activity:doll-rest` por três horas; a ficha oferece um atalho para a atividade. Essa interpretação é específica do modelo single-player atual.
- **Execução universal e declarativa:** `racialMechanics.consciousnessShutdown` declara a chave persistente, atividade e duração. O registry valida raça e duração da atividade. `revival.attempt` aplica `revival_forbidden`, impedindo âncoras e outras ressurreições automáticas.
- **Integração offline:** ao morrer, o Boneco encerra a expedição, salva HP 0 e o estado de consciência. A gate deixa disponível somente a atividade de restauração. Repouso incompleto mantém o shutdown; três horas concluídas limpam o estado, restauram HP máximo e emitem `racial.consciousness.restored`. Saves antigos com `combatHp: 0` são tratados como desligados.
- **Validação:** testes cobrem morte com cargas de ressurreição e soul anchor, interrupção da expedição, acesso às atividades, restauração curta e completa, evento e round-trip do save.
- **Limite:** reconstrução de membros segue pendente; Boneco permanece parcialmente implementado.
- **Fonte:** [Sistemas originais do RP — Bonecos](https://app.notion.com/p/41240b2cc887814fa8f6e5c75c191289).

## Encerramento documental da Fase 4.1 — 09/12/2026

- **Decisão:** fechar este checkpoint como entrega de implementação e auditoria publicada, sem declarar a Fase 4.1 integralmente concluída. Os critérios originais de todos os status, raças, caminhos energéticos, Prodígios, integrações e obtenção continuam válidos.
- **Pendências:** permanecem atribuídas à Fase 4.1; não são transferidas automaticamente às Fases 4.2, 4.3 ou 4.4. O estado detalhado está em [`phase-4.1-closeout.md`](./phase-4.1-closeout.md) e por conteúdo na [matriz](./content-matrix.md) e no [inventário CSV](./content-inventory.csv).
- **Validação do checkpoint `ccf5f41`:** 1.884 testes em 83 arquivos; cobertura V8 100% — statements 9.634/9.634, branches 10.714/10.714, functions 2.172/2.172 e lines 8.731/8.731. Typecheck, ESLint, Prettier, registry, changelog, build web, APK debug Gradle 8.14.3 e `lintDebug` passaram.
- **Limite da evidência:** cobertura e builds verdes validam o código instrumentado e as configurações exercitadas; não provam que todo o conteúdo documentado esteja implementado ou integrado.
