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

## Lacunas preservadas

- Combinações de Mana com resultados conflitantes (Água + Terra e Luz + Fogo) são mantidas como técnicas separadas. Com as afinidades e a maestria exigidas, todas as interpretações registradas ficam disponíveis; assim o jogador pode usar cada uma sem declarar um nome como canônico.
- Quando a ficha canônica omite duração, custo ou requisito de obtenção, o valor configurável fica identificado como adaptação. Não se usam lacunas documentais para marcar uma característica completa.

## Limites universais de status

Potência e Duração não recebem teto genérico de jogo. O motor preserva qualquer inteiro seguro informado e aplica `maxPotency` ou `maxDuration` somente quando a definição daquele efeito declara o limite. O uso do maior inteiro seguro é uma salvaguarda de representação do runtime, não um mecanismo de balanceamento. A auditoria removeu os antigos limites presumidos de 99 de Potência/Duração, mantendo os limites explicitados por cada ficha canônica.

## Absorção de energia por reação

O Dragonborn pode absorver um ataque recebido quando ele é mágico, possui a propriedade `energy` e seu dano modificado antes da defesa é menor que o `energyPower` do Dragonborn. O dano é zerado antes da mitigação e da aplicação em HP/Tenacidade; o valor absorvido é restaurado no recurso indicado por `energyPath` (Mana ou Aura) e o personagem recebe Benção 7/1. A mesma regra é reutilizável por qualquer tag declarativa, incluindo mods. Como o combate idle mede turnos pelo ciclo de ação da entidade, o intervalo canônico de três turnos foi adaptado para três ações do Dragonborn; ataques mais fortes que seu poder energético atravessam a regra normalmente.
