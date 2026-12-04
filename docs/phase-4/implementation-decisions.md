# Decisões de implementação da Fase 4.1

Este registro documenta adaptações necessárias ao jogo idle quando a regra original não especifica o comportamento do motor. Os valores canônicos permanecem na ficha de origem; adaptações não devem ser tratadas como regras originais do RP.

## Combate e status

- **Conversão de Penetração de Resistência:** cada ponto de Penetração de Resistência transfere 10 pontos do dano que seria absorvido pela Tenacidade para o HP e reduz a mitigação declarada em 1 ponto da escala do motor. Isso converte os pontos de Resistência do RP (10 Tenacidade por ponto) sem adicionar um atributo ou limite artificial.
- **Empate na aplicação de status:** o status já aplicado permanece quando uma aplicação duplicada tem Potência igual ou menor. Se a Potência for maior, a nova instância substitui a anterior. Em aplicações empatadas originadas por fontes diferentes, prevalece a ordem canônica Itens > Habilidades > Classes > Raças.
- **Status contínuos:** efeitos persistentes mantêm Duração zero; os demais valores de Potência e Duração omitidos ou zero valem 1. Frações resultantes são arredondadas para baixo. Um tick marcado para coincidir com a expiração ocorre antes da remoção.
- **Dano verdadeiro:** ele ignora status defensivos, imunidades e modificadores de dano recebido, Tenacidade, mitigação e redução universal, conforme o pipeline universal. Não consome escudos defensivos de status.
- **Restrições de uso declarativas:** usos por combate, usos por alvo, dependência de outro gatilho e intervalo em turnos são controlados pelo registry de tags/ações. Esse contrato evita estado especial por habilidade e preserva IDs estáveis para conteúdo de mods.

## Adaptações raciais e energéticas

- **Marcos da Warforged:** a cada 200 níveis, até o marco configurável de nível 1000, o jogador seleciona um atributo físico. Cada escolha adiciona 25% ao multiplicador racial daquele atributo, com resultados de combate arredondados para baixo pelo pipeline já existente. A escolha fica no save do personagem e pode ser reavaliada pela interface; 1000 e 25% são valores iniciais configuráveis porque a progressão precisa de números utilizáveis no RPG.
- **Proteção integrada da Warforged:** a cada 100 níveis até 500, o personagem recebe +1 Potência permanente de Proteção. Um marco declarativo agrega a Potência em um único status persistente, preservando o mesmo interpretador de efeitos e evitando contadores de buff que expirem no combate.
- **Sete corações demoníacos:** o gatilho avalia o HP anterior ao dano e exige valor estritamente acima de 50% do máximo. Uma carga evita a morte, deixa o Demônio com 1 HP, zera Tenacidade e aplica Escudo 10/1 e Proteção 4/1 para a continuação do combate. O escudo não desfaz o dano que já consumiu o coração.
- **Arma pesada do Anão e do Gigante:** a propriedade `heavy` é concedida à arma equipada por configuração racial. O motor dispara os efeitos de arma pesada somente em acertos com essa propriedade, mantendo a mesma regra disponível para itens e conteúdo de mod.
- **Karatê dos Homens-Peixe:** o elemento Água precisa estar entre as afinidades Mana seladas ou ser o elemento racial selecionado. Terreno árido e água doce são condições ambientais declaradas; a duração de sessão idle dessas condições depende do contexto fornecido pela atividade.
- **Restrição Celestial:** a redução de 80% aplica multiplicador 0,2 à Potência e à Duração de status aplicados diretamente por ações marcadas como Mana/Aura. Dano de ações energéticas não é reduzido por essa regra.
- **Aura e Prodígios:** reino, benefícios e requisitos sem cadência idle definida são calculados a partir de Chi/feitos e de requisitos declarados no JSON. O nível 100 para Restrição Celestial e o nível 20 para reivindicar Prodígio são requisitos iniciais configuráveis desta adaptação.
- **Kekkijutsu do Oni:** cada acerto concede uma Carga por `core:charge`; ao alcançar quatro, a prioridade automática usa a técnica e consome as quatro cargas para aplicar Sangramento 15/1 e Feridas Dolorosas 5/3. O custo e os estados vêm da ficha canônica; a adaptação apenas define a geração por acerto e a ativação automática para o combate idle.
- **Disponibilidade de ações declarativa:** uma ação pode listar condições com os mesmos comparadores usados por prioridades de combate. O motor avalia essas condições contra o ator, alvo, ação e estado observado; elas determinam se a ação pode ser selecionada. Karatê dos Homens-Peixe requer Água entre as afinidades ativas. Essa regra implementa o requisito canônico e estabelece uma operação comum para conteúdo oficial e mods.
- **Carga do Elemental em combate idle:** ações energizadas acertadas acrescentam duas Potências a `core:charge` e preservam a bateria por 99 turnos, até seu consumo. Isso implementa a geração canônica de Carga 2 e permite que acertos de ações diferentes se acumulem entre ciclos; quatro unidades liberam automaticamente o efeito correspondente ao elemento único escolhido. As sete condições e efeitos são conteúdo de raça; Mix Elemental, Corpo Elementar, Explosão Elemental e custos por ambiente seguem pendentes.
- **Carga e Impulso Selvagem do Feral:** cada acerto físico gera uma unidade de `core:charge`, que permanece por até 99 turnos; a ficha dá o custo de quatro Cargas, mas não define fonte de geração. Ao alcançar quatro, o combate usa automaticamente Pressa 4/1 e Aumento de Ataque 4/1. Enquanto esses status estiverem ativos, acertos físicos renovam a Duração sem aumentar sua Potência. Lado Animal e suas escolhas autorais ainda exigem uma configuração persistente do personagem e continuam pendentes.
- **Cadência de acertos declarativa:** regras de `damage.dealt` podem declarar `everyHits` para executar um efeito somente a cada N acertos que atendem às condições. O contador é independente por regra e entidade, avança apenas em acertos resolvidos e reinicia ao criar o ator do próximo combate. Isso executa o bônus canônico de Pressa 1/1 e Proteção 1/1 do Feral a cada cinco acertos físicos; Pressa de Potência menor não substitui a Pressa 4 ativa, conforme a regra universal de duplicação.
- **Renovação de Duração por evento:** tags podem declarar `status_duration_refresh` em eventos de combate para reiniciar a Duração restante de um status nomeado sem recalcular sua Potência. O contador só aumenta até o valor declarado, respeita o limite próprio do efeito e aplica-se apenas quando o status está ativo. A operação fica disponível ao conteúdo oficial e a mods.
- **Forma Pequena da Fada:** o modificador canônico de 20% é aplicado diretamente às barras máximas de HP e Tenacidade, mantendo os atributos físicos base. A transformação e Pressa permanecem durante todo o combate e os dois desvios são consumidos pelo contador de garantia. Ao selecionar uma forma que reduz HP, HP salvo acima do novo máximo é limitado ao máximo da forma para o ator de combate.
- **Forma Completa do Dragão:** o multiplicador canônico de 2× é aplicado aos seis atributos físicos quando essa forma é escolhida. A transformação é persistente durante o combate, pois a duração original não foi especificada; o jogador pode removê-la pela seleção de forma na ficha.
- **Chakra do Kitsune:** cada acerto válido gera uma unidade de `core:charge`; quatro unidades liberam Fogo-fátuo, uma ação mágica automática que aplica Queimadura 4/3. O dano inicial de 35 é configurável e serve como adaptação porque a ficha não especifica valor nem custo. O motor de consumo de Carga e o evento `damage.dealt` são compartilhados com outras raças e conteúdo de mods.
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
