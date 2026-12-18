# 🐍 StartLive — Cobrinha interativa para live do TikTok

Jogo da cobrinha em tela vertical **9:16** controlado pelo **chat da live**: os espectadores votam a direção
pelos comentários e influenciam o jogo com presentes, seguidores e likes. Feito para usar como **fonte de navegador**
no **OBS** ou no **TikTok LIVE Studio**.

```
 TikTok LIVE ──► Worker (Node) ──WebSocket──► Overlay (Next.js, canvas)  ──► OBS / LIVE Studio
                    ▲  filtros antispam,          ▲ roda o jogo e desenha
                    │  parser de comandos         │
   Painel (Next.js) ┘  conectar, configurar, simular eventos
```

* **Custo no teste: R$ 0** — tudo em memória, configurações em arquivo local/localStorage, sem banco de dados.
* **Em produção:** front na Vercel (grátis) + worker no Railway (Hobby, ~US$ 5/mês).
* Conexão com o TikTok **só pelo @ da conta**. Nunca é pedida senha, cookie ou sessão.

---

## Estrutura

```
packages/shared/      tipos do protocolo, configurações, parser de comandos, antispam e MOTOR DO JOGO (+ testes)
apps/worker/          worker Node: servidor WebSocket, autenticação por token, filtros
  src/tiktok/         connector.ts → ÚNICO arquivo que usa a biblioteca não-oficial do TikTok
apps/web/             Next.js (TypeScript)
  src/app/page.tsx        painel de controle + simulador + pré-visualização
  src/app/overlay/        página limpa para o OBS (canvas 1080×1920)
  src/game/               renderizador do canvas, sons (WebAudio), sessão (feed/alertas/partículas)
railway.json          configuração de deploy do worker
```

## Como rodar localmente

Requisitos: **Node 20+** (testado no 22).

```bash
npm install
npm run dev
```

Isso sobe, juntos, o **worker** (porta 8787) e o **front** (porta 3000). Na primeira execução o worker imprime algo assim:

```
 Token de admin (cole no painel):
   Qk3...
 Painel pronto para abrir (local):
   http://localhost:3000/?admin=Qk3...
```

Abra esse link: o token é salvo no seu navegador e some da barra de endereço. O painel deve mostrar
**Worker: conectado**. (O token fica em `apps/worker/data/secret.json`, ignorado pelo git.)

## Testar com o simulador (sem estar ao vivo)

1. Com o painel conectado ao worker, veja a **Pré-visualização** da overlay ao lado.
2. Use o **Simulador de eventos**: comentários cima/baixo/esquerda/direita, um botão para cada presente da tabela,
   novo seguidor, rajada de likes, comentário aleatório, compartilhamento e um “enxame de 8 votos”.
3. Cada clique usa um nome de usuário falso e passa pelos **mesmos filtros** de uma live real (antispam, parser).
   O quadro **Eventos recebidos** mostra o que o worker aceitou e o que ignorou.

Dica: para ver só o visual, sem worker, abra `http://localhost:3000/overlay?demo=1` (eventos falsos locais).

## Gerar o link da overlay

No painel, seção **2 · Link da overlay**, clique em **Copiar**. O link tem este formato:

```
https://SEU-FRONT/overlay?ws=<URL do worker>&token=<token da overlay>
```

* O **token da overlay é derivado do ADMIN_TOKEN** (HMAC). Ele só permite *assistir* o jogo; **não** permite
  conectar/desconectar, mudar configurações nem simular eventos. Sem o token certo o worker recusa a conexão.
* Para invalidar um link vazado: troque o `ADMIN_TOKEN` do worker (e gere o link de novo).

## Colar no OBS

1. **Fontes → + → Navegador** (Browser Source).
2. **URL:** cole o link da overlay. **Largura 1080 · Altura 1920** (vertical 9:16).
3. Deixe **FPS em 30** (ou 60 se o PC aguentar). Em geral desmarque “Desligar fonte quando não estiver visível”
   para o jogo continuar rodando fora de cena.
4. Se você transmite pelo OBS para o TikTok, configure o canvas do OBS em vertical (Configurações → Vídeo,
   por exemplo 1080×1920) e posicione a fonte ocupando o quadro.
5. O áudio sai pela própria fonte de navegador (marque “Controlar áudio via OBS” se quiser mixar). Dá para
   desligar os sons no painel.

## Colar no TikTok LIVE Studio

1. Crie/abra uma cena em **orientação vertical (retrato)**.
2. Adicione uma fonte do tipo **página da web / navegador (link)** e cole o link da overlay.
3. Ajuste a fonte para preencher a cena. Os nomes exatos dos menus variam conforme a versão do LIVE Studio.

> Eu não consegui testar o TikTok LIVE Studio nem uma live real neste ambiente. A overlay é uma página web
> comum, então qualquer fonte de navegador que execute JavaScript/canvas deve funcionar — valide em uma live
> de teste antes de divulgar.

---

## Regras do jogo

| Item | Como funciona |
|---|---|
| Movimento | A cobra anda sozinha na grade, em ritmo constante (configurável: 2–14 passos/s, padrão 8). |
| Comandos | `cima` `baixo` `esquerda` `direita`, setas `↑ ↓ ← →` (e emojis ⬆️⬇️⬅️➡️) e `w a s d`. Sem diferenciar maiúsculas nem acentos. O comentário **inteiro** precisa ser o comando (“vai pra cima” não conta). |
| Votação | Os comandos numa janela (padrão **1 s**) são contados; a direção mais votada vence no próximo passo. **Cada pessoa vale 1 voto por janela** (o último vale), então um troll sozinho não controla o jogo. Empate: vence quem chegou primeiro ao total. |
| Inverter | A cobra **nunca** inverte 180° de uma vez. |
| Piloto automático | Padrão **Total**: a cobra joga o tempo todo e **segue a maçã pelo caminho mais curto** (nada de ficar rodando pela borda). Antes de cada trajeto ela simula o percurso e só vai se, depois de comer, ainda conseguir alcançar a própria cauda (não se encurrala); senão ganha tempo com uma jogada segura. Bombas são tratadas como parede. O chat manda na direção sempre que a jogada é segura; se o voto levaria à morte, a IA desvia. Em simulações (24 partidas) **nunca morreu**, enchendo ~90–99% do tabuleiro; zerar 100% acontece em parte das partidas (a reta final é difícil para o caminho mais curto). Modos: *Total*, *Anti-batida* e *Desligado*. |
| Zerar o jogo | Encher o tabuleiro inteiro mostra “🏆 ZEROU O JOGO!” e reinicia sozinho. Velocidade maior = rodada mais rápida. |
| Maçã | +1 bloco e +1 ponto. **Maçã dourada** (a cada 100 likes): +5 pontos. |
| Game over | Bater na parede ou no corpo encerra a rodada, mostra a pontuação, **espera 5 s e reinicia sozinho**. Toda rodada começa com uma contagem “Prepare-se” de 3 s (votos já valem). |
| Presentes | Tabela no painel (arte oficial). O efeito vale pelas **moedas** do presente, por unidade (combo ×3 = ×3): 1 → 1 🍎 · 5 → 5 🍎 · 10 → 10 🍎 · 20 → 20 🍎 · 30 → 40 🍎 · 99 → 10 💣 · 199 → 25 💣 · 300 → 50 💣 · 500 → 50 🍎 + 50 💣 · 1000 → 100 🍎 + 25 💣 · 29.999 (Leão) → live encerrada. Sem valor = 1 🍎. O que não cabe no tabuleiro entra numa fila. Edite em `packages/shared/src/gifts.ts`. |
| Bombas | Aparecem longe da cabeça, somem em 15 s e matam como a parede (vida/escudo salvam). Máx. 18% do tabuleiro. Maçãs extras: máx. 12%. |
| Novo seguidor | Alerta de boas-vindas + **+1 vida extra** (máx. 3). Vida/escudo salvam de uma batida e viram a cobra para um lado livre. |
| Leão | Para o jogo e mostra “LIVE ENCERRADA” com o nome de quem mandou. **Não encerra a live do TikTok de verdade** (impossível por aqui). Use **🔄 Reiniciar jogo** no painel para voltar. |
| Ranking | Top 5 da sessão: +1 por comando vencedor e pontos por presente (1 por maçã/bomba, até 200; Leão 200). |
| Placar | Pontos, tamanho, recorde da sessão e tempo da rodada. |

> **Estado:** o jogo roda dentro da overlay. Recarregar a fonte no OBS zera recorde e ranking da sessão
> (as configurações permanecem). É uma escolha de simplicidade do MVP.

## Editor da tela (estilo Canva)

No painel, clique em **🎨 Editar a tela**. Arraste e puxe os cantos para mover/redimensionar qualquer elemento (título, cartões, vidas, tabuleiro, presentes, ranking, eventos, alerta). No painel ao lado: mostrar/esconder, cores, transparência, borda, cantos, tamanho da letra, textos e colunas dos presentes. Dá para **adicionar textos, imagens (por link https) e caixas**, mudar a imagem de fundo e usar modelos prontos. A mudança vai para a live na hora e fica salva.

## Dicas de desempenho e OBS

- A overlay é leve: o que não muda fica em cache e a resolução se ajusta sozinha ao aparelho.
- No OBS: fonte **Navegador**, largura 1080 e altura 1920 (ou 720×1280 para PC fraco), FPS 30.
- Parâmetros opcionais no link: `&fps=20` (limite de quadros) e `&q=0.6` (resolução fixa de 0,3 a 1).

## Configurações (painel)

Piloto automático · velocidade · tamanho do tabuleiro (pequeno 12×14, médio 14×18, grande 18×22) · tempo de votação · sons ·
efeitos de presente (desligado = presentes só geram alerta e ranking). Ficam salvas no `localStorage` do navegador do painel e no
`data/settings.json` do worker; o painel reenvia ao worker sempre que conecta.

---

## Integração com o TikTok (leia!)

* Biblioteca: [`tiktok-live-connector`](https://www.npmjs.com/package/tiktok-live-connector) **v2.6.0** (verifiquei a
  documentação atual). O nome continua o mesmo, mas a API mudou em relação a versões antigas: agora é
  `TikTokLiveConnection` + `WebcastEvent`, e os eventos seguem o protocolo v3.
* **Ela é não-oficial** (engenharia reversa). Pode quebrar quando o TikTok mudar algo, e usar pode ir contra os
  termos do TikTok. Por isso **todo o código dela está isolado em `apps/worker/src/tiktok/connector.ts`**; se quebrar,
  só esse arquivo precisa mudar (o resto só conhece a interface `LiveSource`).
* ⚠️ **Dependência de terceiro:** a assinatura da conexão passa pelo servidor da **[Euler Stream](https://www.eulerstream.com/)**.
  Há limites gratuitos da comunidade (podem dar erro de limite em horários de pico). Uma chave de API (`EULER_API_KEY`)
  aumenta os limites e **pode ser paga**. **O MVP não usa chave nenhuma** e não exige. Se for ficar limitado, decida você
  se vale pagar.
* Eventos usados: comentários, presentes, likes, novos seguidores e compartilhamentos. Presentes em sequência (combo)
  são contados uma vez, quando a sequência termina.
* **Reconexão automática** com espera progressiva (3 s, 6 s, 12 s… até 60 s); o painel mostra o erro e a contagem.
  “Usuário não está ao vivo” também tenta de novo sozinho.
* **Antispam** (no worker): máx. 2 comentários/s por usuário e comentários idênticos em rajada são ignorados;
  além disso cada usuário só vale 1 voto por janela de votação.
* **Privacidade:** só o nome de usuário exibido é lido, em memória, e nunca gravado em disco. Nada de senha, cookie, avatar ou ID.

---

## Publicar

### Front-end na Vercel (grátis)

1. Importe o repositório na Vercel.
2. **Root Directory:** `apps/web` (deixe marcado “Include source files outside of the Root Directory”, o padrão,
   para o pacote `packages/shared` ser instalado).
3. Variável (opcional): `NEXT_PUBLIC_WORKER_URL=wss://SEU-WORKER.up.railway.app`.
4. Deploy. A URL gerada é o endereço do seu painel e da overlay.

### Worker no Railway (Hobby, ~US$ 5/mês)

1. Crie um projeto no Railway a partir do mesmo repositório (raiz). O arquivo `railway.json` já define build
   (`npm run build:worker`), start (`npm run start:worker`) e healthcheck (`/health`).
2. Em **Variables**, defina:
   * `ADMIN_TOKEN` — valor longo e aleatório (obrigatório em produção);
   * `ALLOWED_ORIGINS` — a URL da Vercel, ex.: `https://seu-app.vercel.app`;
   * (`PORT` é definido pelo Railway; `EULER_API_KEY` é opcional.)
3. Em **Settings → Networking**, gere um domínio público. Use-o no painel como `wss://…up.railway.app`
   (o painel também converte `https://` em `wss://`).
4. Abra o painel da Vercel, informe a URL do worker e o `ADMIN_TOKEN`, e copie o link da overlay.

> Páginas `https://` só conseguem abrir WebSocket **`wss://`**. Em produção use sempre `wss://`.
> Não consegui fazer deploys reais neste ambiente: siga os passos acima e, se algo divergir da interface atual
> da Vercel/Railway, vale conferir a documentação deles.

## Variáveis de ambiente

| Variável | Onde | Obrigatória | Descrição |
|---|---|---|---|
| `ADMIN_TOKEN` | worker | produção: sim | Segredo do painel; dele deriva o token da overlay. Mín. 12 caracteres. Local: gerado em `data/secret.json` se vazio. |
| `PORT` | worker | não | Porta (padrão 8787; Railway define). |
| `ALLOWED_ORIGINS` | worker | recomendado | Origens (vírgula) autorizadas a abrir WebSocket. |
| `DATA_DIR` | worker | não | Pasta de `settings.json`/`secret.json` (padrão `./data`). |
| `EULER_API_KEY` | worker | não | Chave opcional da Euler Stream (pode ser paga). |
| `SHOW_TOKENS` | worker | não | `1` imprime tokens nos logs (só para debug). |
| `NEXT_PUBLIC_WORKER_URL` | web | não | URL padrão do worker no painel. |

---

## Testes e build

```bash
npm test          # vitest: motor do jogo, comandos, antispam, pipeline e servidor WebSocket
npm run typecheck # tsc em todos os pacotes
npm run build     # worker (tsup) + web (next build)
```

Os testes cobrem: **votação**, **proibição de inverter direção**, **crescimento ao comer**, **game over**,
**reinício automático** (e mais: contagem inicial, escudo/vidas, likes → maçã dourada, ranking, parser de
comandos, antispam, tokens da overlay e o caminho simulador → worker → overlay por WebSocket).

## Limitações conhecidas do MVP

* Sem persistência de recorde/ranking (memória da overlay).
* Uma única live por worker.
* A conexão real com o TikTok depende de uma biblioteca não-oficial e do servidor de assinatura de terceiro.
* Sons sintetizados (sem arquivos de áudio) — simples de trocar em `apps/web/src/game/sfx.ts`.
