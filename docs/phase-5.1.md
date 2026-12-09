# Fase 5.1 — fundação audiovisual e identidade

Esta fase consolida a infraestrutura audiovisual, as correções de áudio, as otimizações de desempenho e a identidade **Sigilo das Rotas**. Não altera regras ou sistemas de gameplay.

## Base audiovisual

- `src/visual/` contém a gramática de sprites, a geração de cenas com seeds reproduzíveis, os componentes visuais compartilhados e os renderizadores Canvas 2D/PixiJS. PixiJS é carregado sob demanda; Canvas 2D é o fallback.
- `content/core/visuals.json` e `content/core/audio-cues.json` declaram receitas visuais e motivos sonoros. `src/content/visual-schema.ts` valida esses registros, e `ContentPackSchema` aceita overrides opcionais pelos mesmos registries usados por conteúdo oficial e mods.
- Tone.js sintetiza música e efeitos localmente. As preferências guardam habilitação e volume independentes; a reprodução começa após um gesto do jogador e acompanha suspensão e retomada do app.
- O Ateliê audiovisual permanente em Configurações permite explorar biomas, luz, seeds, parâmetros, famílias de assets, renderização e motivos sonoros sem depender de rede.

## Desempenho

`src/performance/runtime-metrics.ts` centraliza eventos de diagnóstico, desativados por padrão e ligados por uma preferência local de perfil. A inicialização reutiliza o catálogo oficial quando não há mods ativos, e os painéis de Combate são carregados em segundo plano depois da restauração de um personagem. O viewport mantém o renderer Pixi entre atualizações, pausa o ticker quando apropriado e descarta seus recursos ao desmontar.

Na medição registrada em um AVD x86_64 com Android 16/API 36 e tela 720×1600, a abertura inicial de Combate caiu de aproximadamente 335–375 ms para 17,6–18,3 ms quando o prefetch terminou antes da navegação. O catálogo oficial, que era carregado quatro vezes em uma amostra instrumentada da versão anterior, foi carregado uma vez.

O cold start com personagem não mostrou ganho conclusivo: a mediana até a interface utilizável foi 2.196 ms na baseline e 2.262 ms na versão final. O diorama indicou 61 FPS pelo próprio painel do Ateliê; em uma captura de 12 segundos, `gfxinfo` registrou p95 de 23 ms e 1,40% de jank. A captura de baseline teve duração e carga diferentes, então não permite concluir melhora ou regressão comparável. O fallback Canvas 2D também foi exercitado.

O AVD validou instalação limpa, navegação, preferências, áudio após gesto, suspensão/retomada e funcionamento sem conectividade. Os testes de áudio observaram o contexto WebAudio ativo e suspenso nos estados esperados. Validação de desempenho e áudio em aparelho físico continua pendente.

## Identidade e arquivos de reprodução

O **Sigilo das Rotas** é o símbolo oficial, aplicado ao cabeçalho e à tela inicial, aos favicons e manifest web, e aos ícones adaptativos, ícones por densidade e splash screens Android. Os assets web usados em execução estão em `public/brand/`; os assets Android ficam em `android/app/src/main/res/`.

`npm run dev` e `npm run build` geram `public/realms/crest.svg` e `public/licenses/third-party.html`. O build de produção também copia os binários WebAssembly necessários das dependências travadas no `package-lock.json`. Esses outputs ficam ignorados pelo Git; os scripts geradores, fontes, lockfile, dados de conteúdo, vetores web e assets Android necessários à reprodução permanecem versionados.
