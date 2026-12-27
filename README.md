<img width="1319" height="593" alt="meetapp" src="https://github.com/user-attachments/assets/1c73d93a-eadc-425d-86ca-3b81f5b7fc3a" />

# 🎥 Meet App!

**Conversa Privada a Dois** — chamadas de vídeo e voz entre **duas pessoas**, com
privacidade real: a mídia vai ponta a ponta (WebRTC P2P, SRTP/DTLS) e **nunca passa
pelo servidor**. A sinalização é uma caixa de correio efêmera no Turso (libSQL)
consultada por polling HTTP — sem WebSocket, sem serviços de sinalização de
terceiros, custo zero (Vercel Hobby + Turso free + relay próprio na Oracle Cloud Always Free).

Produção: **https://meet2026.vercel.app** · Versão atual: **v1.16.0** (histórico em
[Releases](https://github.com/aryribeiro/meet-app/releases)).

Validado em campo pelo autor: PC cabeado (fibra com CGNAT) ↔ celular 5G via relay,
720p estável nos dois lados; chat, arquivos, apresentação de tela e tela cheia
testados entre PC e celular (setembro/2026).

Este é um web app de uso pessoal: o código é aberto para quem quiser implantar a
**própria** instância na própria conta (Vercel + Turso + um TURN).

## Funcionalidades

### A chamada

- **Salas 1:1 efêmeras** — criadas só pelo operador no painel `/painel`; link do
  anfitrião com token no fragmento (`#k=`, fora de logs) + link limpo do convidado;
  senha de sala opcional (PBKDF2); vaga única atômica (3º participante rejeitado);
  o convite vale 1 hora sem ninguém entrar; depois que o convidado entra, a sala só
  termina quando alguém encerra ou fecha a página (teto de 24 h); aí o link morre e o convidado volta à página inicial.
- **Código de segurança (SAS)** — 6 dígitos derivados dos fingerprints DTLS
  (ordem canônica), lidos em voz alta pelos dois lados: prova de que nem o
  operador do serviço consegue interceptar a chamada.
- **Perfil pré-reunião** — nome + foto opcional; trafegam **só pelo DataChannel**
  (nunca sobem ao servidor). A foto é o fallback do vídeo.
- **Controles independentes** — mute do próprio mic, mute do som recebido,
  câmera on/off, encerrar. Ao encerrar (ou quando a sala expira ou a conexão
  falha), câmera e microfone **desligam na hora**, nos dois lados.
- **Seleção de câmera e microfone** — na pré-chamada e durante a reunião (painel
  ⚙️), com troca a quente via `replaceTrack` sem derrubar a chamada.
- **Sua imagem do jeito que o outro vê** — a prévia local não é espelhada por
  padrão (textos e logos saem certos na gravação de tela). Quem preferir se ver
  como num espelho liga "Espelhar minha imagem" na pré-chamada ou no ⚙️; a
  escolha fica lembrada no navegador. O vídeo enviado **nunca** é espelhado.

### O palco

- **Palco 50/50 (estilo estúdio)** — dois tiles 16:9 do mesmo tamanho, lado a
  lado, centralizados sob o título (largura máxima 1280 px), sem esticar o vídeo
  para a janela inteira: cada quadro é exibido perto do tamanho em que foi
  capturado, o que gravações precisam. No celular em pé os tiles empilham.
  Quadro em pé (celular na vertical) aparece inteiro, com barras laterais,
  nunca cortado.
- **Apresentar a tela** — botão 🖥️ (onde o navegador oferece captura de tela):
  a tela aparece grande para o outro lado e as duas câmeras encolhem para uma
  fileira embaixo, como no Google Meet; parar (pelo botão ou pelo próprio
  navegador) devolve o palco 50/50. A tela nunca perde resolução na escada de
  qualidade, só bitrate. **Com som:** no Chrome e no Edge do computador,
  marque a opção de compartilhar áudio ao escolher a aba, a janela ou a tela;
  o quadro de quem apresenta diz se está indo com ou sem som.
- **Tela cheia** — botão ⛶: só o palco, cobrindo a janela inteira, em PC,
  Android e iPhone (é um modo do próprio app; onde o navegador permite, entra
  também na tela cheia nativa). Com apresentação, a tela fica grande em cima e
  as câmeras embaixo. Chat e arquivos ficam de fora até sair por ESC, pelo X ou
  pelo navegador. Microfone, câmera e encerrar seguem à mão, sobrepostos: no PC
  somem após 3 s parados; no celular ficam escondidos até um toque no palco.

### Modo grupo (evento, reunião ou aula)

- **Outro modo no mesmo app**: admin (ou dois, com o mesmo link) e convidados. A conversa a
  dois não mudou e não passa por aqui.
- **Servidor de mídia próprio**: [LiveKit](https://livekit.io) na Oracle Cloud Always Free, com
  certificado do Let's Encrypt para o número IP (não precisa de domínio).
- **Ponta a ponta**: voz, imagem, tela e mensagens são cifradas no navegador com a chave que
  está no link, depois do `#`. O servidor repassa sem conseguir abrir; com a chave errada
  chegam dados e nenhum quadro.
- **Miniaturas nítidas**: cada câmera sai em duas ou três definições, e o servidor manda a do
  tamanho em que a imagem aparece. Miniatura fora da tela não é enviada.
- **Mutar um convidado**: botão sempre à vista no canto da miniatura. Cala só quem faz ruído; a pessoa
  é avisada e continua podendo levantar a mão.
- **Regras no servidor, não na tela**: "Mutar todos", liberar um convidado e tirar da reunião valem
  mesmo que o convidado mexa no navegador. Convidado entra calado e não apresenta tela. Recarregar a
  página não desfaz a decisão do admin; trocar de navegador ou usar janela anônima, sim,
  porque o link da reunião é aberto. Ninguém se passa por admin: "Admin:" é escrito pelo
  app, e some do nome de quem tentar digitá-lo.
- **Trancar a entrada**: ninguém novo entra, nem quem foi tirado e tenta por outro navegador.
  Quem já entrou de verdade pode voltar; pedir a entrada e guardá-la não reserva vaga.
- **Celular deitado**: o admin (ou a tela que ele apresenta) ocupa a altura toda, com os botões ao
  lado e os convidados abaixo, rolando.
- **Webcam na apresentação**: quem apresenta aparece num círculo dentro da tela, no canto inferior direito,
  igual para todos e na gravação. O círculo mostra o centro da câmera.
- **Tela apresentada**: quem apresenta vê a própria tela no tamanho real, até 1440p; aos convidados
  vai até 1080p. Com até 3 pessoas assistindo, até 8 Mbps a 30 quadros por segundo, na frente da
  câmera. Se a internet de quem apresenta não levar 1080p em movimento, vai a 720p e volta quando a tela para
  ou sobra folga. Com mais gente, a internet do servidor é repartida, até 1,5 Mbps a 15 quadros com a sala cheia.
- **Caixa de som do admin** (🔊): silencia o que ele ouve da reunião, só no aparelho dele. A gravação continua
  com as vozes dos convidados.
- **Cronômetro do admin** (C, ao lado da engrenagem): conta o tempo no topo, ou no canto da tela cheia. Só o admin vê;
  continua depois de uma queda ou de recarregar a página. Outro clique para e zera.
- **Tela cheia para todos** (⛶): a apresentação ou a câmera do admin inteira, sem cortes; ao toque
  aparecem microfone, saída e, para o convidado, a mão; para o admin, o Gravar. No Android o celular vira sozinho; no iPhone, quem
  vira é a pessoa.
- **Mensagens por cima do palco**: painel translúcido no rodapé, também em tela cheia, sem encolher
  a imagem nem cobrir a webcam. Para quem apresenta, vira coluna à direita. No celular em pé, abaixo do palco.
- **@admin**: o admin só recebe dos convidados as mensagens e os arquivos marcados com @admin (há um botão ao
  lado do campo). Sem a marca, são enviados só aos outros convidados, e quem escreveu é avisado. O que o admin escreve vai para todos.
- **Mensagens como legendas**: com o painel escondido, o que os convidados escrevem ao @admin passa no rodapé do
  admin com o nome e uma foto de quem escreveu, tirada da câmera dele na hora do envio, e some sozinho (5 a 15 segundos, conforme o tamanho;
  até 2 por vez, as outras esperam). A letra e a foto crescem com o palco, para ler de longe; no vídeo gravado cabem 3. O convidado vê assim só o que o admin escreve. Clicar abre o painel para responder.
- **Travar o chat**: um botão do admin fecha as mensagens e os arquivos dos convidados, e o mesmo botão
  libera. Todos continuam lendo, e o admin continua escrevendo. Quem mexer no próprio navegador para
  escrever mesmo assim não aparece para ninguém: quem recebe descarta.
- **Arquivos nas mensagens**: 📎 ou Ctrl+V, até 20 MB, para todos que estão na reunião. Vão cifrados;
  o servidor só repassa, no ritmo que não atrapalha a imagem. Os mais antigos são soltos depois de 200 MB.
- **Mãos levantadas**: o total aparece no canto do palco, abaixo da definição da imagem.
- **Ligar, desligar e trocar a câmera no grupo**: cada um controla a sua, ao lado do microfone. Desligada, a luz apaga e no lugar
  fica a foto de perfil ou a inicial do nome, também na gravação; depois de uma queda, continua desligada. A engrenagem troca câmera,
  microfone e saída de som (esta, só onde o navegador deixa escolher) sem sair da reunião.
- **Marcador de tela do admin** (☰, antes do microfone, ou Alt+M): pincel, marca-texto, borracha, texto, formas, seta, laser e
  imagem, por cima da apresentação ou da câmera dele. Ctrl+Z desfaz, Ctrl+Y refaz e Ctrl+V cola uma imagem (png, jpg ou webp).
  Todos veem no mesmo lugar, quem chega depois também, e entra na gravação. Fechar apaga tudo, para todos. Convidado não desenha.
- **Foto de perfil no grupo**: escolhida antes de entrar, aparece quando a câmera da pessoa some ou a imagem
  congela por 3 segundos, e sai quando o vídeo volta. Vai cifrada aos participantes, também a quem chega depois;
  fica só no navegador de quem escolheu, por 30 dias, até trocar ou remover.
- **Queda de internet**: a tela fica na reunião e tenta voltar sozinha, com espera crescente e sorteada
  entre as tentativas, enquanto a reunião estiver aberta. Mensagens, arquivos, travas e o microfone voltam como estavam;
  apresentação e gravação precisam de um novo clique (o que já foi gravado fica salvo). Vale para o admin e para os convidados.
- **Queda de energia**: ao abrir o painel no mesmo navegador, a última reunião criada aparece com o botão
  Entrar, se ainda estiver aberta (até 24 h). O link fica guardado só nesse navegador, porque a chave não existe no servidor.
- **Servidor ocupado ou fora por instantes**: entrar, criar, travar, trancar, tirar alguém e encerrar tentam até
  3 vezes, com espera que dobra e é sorteada (`src/lib/shared/backoff.ts`), para que muita gente caindo junta não volte
  a bater no servidor no mesmo instante. A primeira ligação com o servidor de mídia tenta até 4 vezes. Recusa de verdade (senha errada, sala encerrada) volta na hora.
- **Foto do grupo**: contagem de 3 segundos; cada aparelho fotografa a própria câmera em 720p e
  manda a foto cifrada ao admin, que recebe um JPG de até 5120 px de largura.
- **Gravação no computador do admin**: em MP4, a 30 quadros por segundo, no Chrome ou no Edge. Em monitor maior
  que 1080p o arquivo sai em 1440p, com a tela apresentada ponto por ponto, sem encolher; em monitor de 1080p, sai em 1080p. No Firefox sai em WebM e com menos quadros; o app avisa antes. Só o admin aparece: o que ele compartilha (guia, janela ou tela inteira) ocupa tudo, com a câmera dele num círculo no canto inferior
  direito; sem apresentação, a câmera ocupa tudo. As vozes de todos entram, e as mensagens (dos convidados ao @admin e do admin) escritas depois do aviso passam como legenda, com o nome e a foto do convidado na hora do envio; fora isso, a imagem dos convidados não entra. Vai direto para o arquivo escolhido e é consolidada a cada 5 minutos; continua com o
  admin em outra janela. Até 7,3 GB por hora em 1080p e 11 GB em 1440p, com muito movimento; bem menos com imagem parada. O arquivo sai com o índice completo: o player mostra a duração e deixa avançar.
  Todos veem o aviso por 10 segundos, e um "gravando" discreto continua no topo. Nada vai para servidor.
- **Capacidade medida** (`infra/oracle/carga-turma.sh`): na máquina gratuita pequena, 8 convidados
  e 2 admins com perda de 0,01%. O limite é a internet dela (50 Mbps); o servidor recusa a
  11ª pessoa. Grupos maiores dependem da máquina gratuita maior (ARM).

Para ligar: `infra/oracle/instalar-livekit.sh <servidor>` e, na Vercel, `LIVEKIT_URL` e
`LIVEKIT_SECRET`. Sem elas, o app só oferece a conversa a dois.

### Qualidade que se adapta e diz a verdade

- **Escada de qualidade por lado (automática)** — cada participante
  adapta só o que **envia**, pela perda que o outro reporta, pela largura de
  banda estimada (só quando o encoder declara limitação de rede) e pela
  limitação de processador do aparelho: 1080p → 720p → SD (360p) → só voz HD com
  foto/inicial no lugar do vídeo → voz básica (16 kbps). Desce rápido (3
  amostras de 2 s), sobe devagar e um degrau por vez (5 amostras; dobra até 4×
  se ficar pisca-pisca); perda severa (> 20%) pula direto para "só voz"; latência
  alta sozinha, normal em relay, nunca pula. A voz é a última coisa a ceder. A
  escada decide a resolução e o navegador sacrifica quadros por segundo, não
  nitidez (`degradationPreference: maintain-resolution`).
- **Full HD (1080p) no computador** — a chamada começa em 720p e, com ~10 s de
  rede boa, o computador com câmera 1080p experimenta 1080p a 30 quadros (até 3 Mbps
  de envio). Se a rede não segurar, volta para 720p e tenta de novo em 30 s, com
  espera que dobra até 16 min; se for o processador, fica em 720p até o fim.
  Celular e tablet enviam 720p e recebem 1080p.
- **Badges honestos** — o tile local mostra a resolução que o encoder está
  mandando **de fato** e por que está limitado ("· rede", "· aparelho"); o tile
  remoto mostra a resolução que está **chegando**, lida do próprio vídeo, pelo
  menor lado do quadro (celular em pé 720×1280 é 720p, não "1280p").
- **Fallback de foto nos dois sentidos** — câmera desligada (ou rede degradada) →
  o outro lado vê a foto ou a inicial do nome; religou/melhorou → o vídeo volta
  sozinho (histerese).
- **Diagnóstico honesto de rede** — se CGNAT/VPN/firewall bloqueia a conexão e
  não há saída, tela clara com "Tentar de novo" (com reentrada do convidado na
  própria vaga) em vez de "reconectando" eterno. Faixas de aviso em linguagem
  leiga quando a escada desce.
- **Modo relay-only opcional** — "esconder meu endereço do outro participante"
  (aparece quando TURN está configurado).

### Mensagens e arquivos (P2P, efêmeros)

- **Mensagens de texto entre os dois** — painel abaixo do palco e dos controles,
  pelo mesmo canal direto ponta a ponta (nunca passa pelo servidor; a lista morre
  com a aba). Só texto: o que o outro lado manda é validado (forma, teto de 2000
  caracteres, caracteres de controle e invisíveis removidos) e mostrado como
  texto puro, sem HTML e sem links clicáveis; cada mensagem tem "copiar". Enter
  envia, Shift+Enter quebra linha. "Não enviada" quando o canal estava fechado.
  Botão 💬 esconde/mostra com contador de não lidas.
- **Colar com Ctrl+V** (nos dois modos) — print ou arquivo copiado espera acima do
  campo e só sai com Enter ou Enviar; o ✕ desiste. Texto continua sendo texto.
- **Arquivos dentro das mensagens** — 📎 envia pelo mesmo canal direto (P2P,
  nada no servidor, nada guardado), um arquivo por vez, com progresso real por
  bytes nos dois lados. Aceita imagens, PDF, documentos de escritório, áudio,
  vídeo e compactados até 20 MB; tudo o mais é recusado nos dois lados (com aviso
  no remetente, em silêncio no receptor). O tipo é decidido pela extensão do nome
  já sanitizado, nunca pelo tipo declarado. O arquivo só é baixado, nunca aberto
  inline. Quando a chamada passa por relay, o botão avisa que arquivos pesam na
  cota.

## Arquitetura (camadas)

- `src/lib/server/` — Turso (cliente singleton), PBKDF2 via Web Crypto, limpeza
  lazy (por amostragem no caminho quente). Sem cron, sem estado em memória.
- `src/app/api/` — criar sala (operador), entrar (senha + vaga atômica + token de
  sala), sinalização protegida por token (GET de polling = **1 batch** ao banco),
  encerrar, ICE servers (TURN via env, multi-URL; a credencial só sai para quem
  tem token de sala).
- `src/lib/client/`
  - `signaling.ts` — polling ~1 s que **dorme** pós-conexão; backoff exponencial
    (1s→8s) com jitter em falha; espera longa só espaça para 3 s, nunca desiste;
    a proposta de conexão sai sempre antes dos endereços dela; quem renegocia
    (tela, câmera tardia) acorda o polling do outro lado por mensagem no canal
    direto e os dois voltam a dormir 3 s depois de a negociação estabilizar;
  - `useWebRTCCall.ts` — perfect negotiation (glare), ICE restart, watchdog de
    conexão (75 s), troca de dispositivos a quente, apresentação de tela (track
    extra num fluxo próprio, anunciado por mensagem `screen` antes do track),
    chat e arquivos, desligamento dos tracks em qualquer fim de chamada;
  - `channels.ts` — protocolo tipado/versionado do DataChannel (`{v, type,
    payload}`) com registro de handlers, guarda de cabeçalho por propósito e
    transferência de blobs em chunks com backpressure, serializada (um blob por
    vez); tipos desconhecidos são ignorados (compatibilidade entre versões);
  - `media.ts` — captura (1080p no computador, 720p no celular), perfis de envio por degrau (`setParameters`:
    escala e teto de bitrate, sem renegociar; perfil próprio para a tela) e
    monitor via `getStats()` a cada 2 s (perda, RTT, banda estimada, razão de
    limitação do encoder, resolução enviada, relay em uso);
  - `mirror.tsx` — preferência "espelhar minha imagem" (só a prévia local);
  - `sas.ts` — derivação do código de segurança.
- `src/lib/shared/` (puro, testável em Node)
  - `constants.ts` — todos os limiares, definidos antes do código;
  - `ladder.ts` — a escada de qualidade (degrada: perda > 8% ou RTT > 400 ms ×3;
    severa: perda > 20% pula para só voz; recupera: perda < 2% e RTT < 350 ms ×5,
    um degrau por vez; anti pisca-pisca adaptativo);
  - `chat.ts` — modelo e validação do webchat e dos arquivos (texto, nome,
    allowlist por extensão, teto);
  - `video.ts` — geometria do quadro (menor lado = "720p"; retrato).
- `src/components/` — `CallScreen` (palco, modo apresentação, tela cheia,
  controles), `ChatPanel`, `PreCall`, `DevicePicker`, `Avatar`, `JoinByCode`.
- `src/app/` — home, `/sala/[id]`, `/painel` (operador), `/privacidade`.

## Rodar localmente

```bash
npm install
# .env na raiz:
# TURSO_DATABASE_URL=libsql://<seu-banco>.turso.io
# TURSO_AUTH_TOKEN=<token>
# TURN_URL=turn:...,turn:...        (opcional; vírgula separa múltiplas URLs)
# TURN_SECRET=...                   (coturn próprio: o app gera credenciais temporárias)
# TURN_USERNAME= e TURN_CREDENTIAL= (só se usar um provedor com usuário e senha fixos)
npm run dev
```

Banco (uma vez): `turso db create meet-app` + `turso db tokens create meet-app`.
O schema é criado na primeira requisição. Senha inicial do painel: `admin123` —
enquanto ela não for trocada, o servidor **não cria salas**. Troque logo após o
primeiro deploy: até lá, quem chegar antes consegue entrar no painel.

## Testes

| Comando | O que prova |
|---|---|
| `npm run typecheck` | TypeScript estrito sem erros |
| `npm run test:api` | Rotas contra o Turso real: senha, vaga atômica, expiração, limpeza |
| `npm run test:seed` | Instalação nova em banco local descartável (rode `npm run build` antes): senha inicial não cria sala; limite de login, inclusive em rajada |
| `npm run test:handshake` | Dois peers simulados trocando offer/answer pelas rotas reais |
| `npm run test:ladder` | Escada de qualidade em Node puro: 52 checks (Full HD experimentado e devolvido, descida, subida um a um, salto severo, RTT de relay, largura de banda com gate do encoder, CPU do aparelho, anti pisca-pisca adaptativo) |
| `npm run test:chat` | Webchat e arquivos em Node puro: 38 checks (HTML vira texto, controle/bidi removidos por code point, teto de 2000, payload inválido descartado, nome de arquivo sanitizado, allowlist por extensão, teto de 20 MB) |
| `npm run test:mp4` | Índice do MP4 gravado, em Node puro com o ffmpeg: 11 checks (mesmos quadros e mesmo som, um a um; duração; salvamento parcial; arquivo estranho fica como está). `ARQUIVO=video.mp4` confere uma gravação real |
| `npm run test:video` | Geometria em Node puro: 10 checks (720×1280 é 720p; guia de 1920×902 é 1080p; retrato detectado) |
| `npm run test:e2e` | **Chamada real** (2 browsers, mídia fake): 56 checks — SAS igual nos dois lados, pixels de vídeo fluindo, fallback de foto por cor, troca de dispositivo, mutes, cada degrau da escada forçado e provado no encoder, na resolução que chega no outro lado (720p → 360p) e no badge, webchat (ida, volta, URL sem link, HTML hostil vira texto, 5000→2000), arquivos (bytes iguais por sha-256, exe recusado nos dois lados, nome hostil sanitizado, guarda do receptor), apresentação de tela (pixels chegam nos dois sentidos, som chega e toca, palco muda e volta, polling dorme de novo), celular em pé (rótulo 360p e quadro inteiro), tela cheia (cobre a janela, X e ESC devolvem, apresentação em cima, controles escondidos no celular), espelho (só na prévia, nunca no remoto), encerramento com câmera e microfone desligados |
| `node scripts/e2e-ciclo.mjs` | Começo e fim: espera longa não cai, convidado atrasado conecta, encerrou = convidado na página inicial sem voltar à chamada |
| `node scripts/e2e-turma.mjs` | **Aula real** (professora e 3 alunos): 38 checks — quem entra como quê, definição que chega, chave errada não abre nada, mutar todos e liberar um, aluno forçando microfone e tela por fora da página é recusado, quem foi mutado ou tirado não escapa recarregando, tela em 1080p, mensagens, encerramento |
| `CANAL=chrome JANELA=1 node scripts/e2e-turma-midia.mjs` | **Entrada, mãos, foto e gravação**: 43 checks, conferindo os arquivos com o ffmpeg |
| `npm run test:marks` | Marcador, em Node puro: 26 checks — o que vai pela rede, o que se recusa, geometria |
| `node scripts/e2e-turma-marcador.mjs` | **Marcador de tela**: 34 checks — mesmo lugar em telas diferentes, quem chega depois, colar, gravação, queda, fechar apaga, convidado não desenha (precisa do ffmpeg) |
| `node scripts/e2e-turma-cronometro.mjs` | **Cronômetro do admin e posições**: 27 checks — só ele vê, topo, tela cheia, recarregar, parar; aviso de gravação e marcador no lugar em 7 tamanhos de janela; botão "Parar" da gravação |
| `npm run test:yuv` | Colagem do círculo e das legendas sobre o quadro da gravação, em Node puro: 9 checks |
| `node scripts/turma-grava-tela.mjs` | **Gravação com tela de verdade**: 3 checks — linhas e quadros do arquivo, ritmo do convidado com e sem gravação (`MONITOR=1` para a tela inteira, `JANELA=1600,1000` para janela menor) |
| `node scripts/turma-grava-escondida.mjs` | **Gravação com o professor em outra aba**: quadros, som e imagem parada no trecho escondido |
| `node scripts/e2e-turma-celular.mjs` | **Celular do convidado e tela cheia**: 24 checks — em pé, deitado, com apresentação e em tela cheia, o admin é sempre a maior imagem |
| `node scripts/e2e-painel.mjs` | **Painel**: 6 checks — Entrar abre a sala em outra aba, o ícone copia o link |
| `JANELA=1 node scripts/turma-grava-firefox.mjs` | **Gravação no Firefox**: 3 checks — avisa que não chega a 30 quadros, respeita quem desiste, salva em 1080p |
| `node scripts/e2e-turma-arquivos.mjs` | **Arquivos no grupo**: 19 checks — Ctrl+V de verdade, bytes iguais, recusas, imagem fluindo durante o envio |
| `node scripts/e2e-turma-chat.mjs` | **Mensagens por cima do palco**: 16 checks — posição medida em computador, celular e tela cheia |
| `node scripts/e2e-turma-legendas.mjs` | **Mensagens como legendas**: 26 checks — quem vê, por quanto tempo, com que foto, onde ficam, e se saem no vídeo gravado (confere os quadros com o ffmpeg) |
| `CANAL=chrome node scripts/e2e-turma-volta.mjs` | **Queda e volta**: 28 checks — admin e convidado 55 s sem internet, reunião encerrada durante a queda, navegador fechado de repente e link aberto sem internet |
| `node scripts/e2e-insiste.mjs` | **Novas tentativas**: 13 checks — falhas simuladas na entrada, no servidor de mídia, nas travas, ao encerrar, na conversa a dois e no painel; quantas vezes tenta, quanto espera e quando para |
| `node scripts/e2e-turma-foto.mjs` | **Foto de perfil no grupo**: 19 checks — câmera desligada e congelada, quem chega depois, volta do vídeo, 30 dias, troca, remoção, foto falsa |
| `node scripts/e2e-turma-marca.mjs` | **Marcar @admin**: 14 checks — o que chega e o que não chega ao admin, botão, arquivo, celular |
| `node scripts/e2e-turma-trava.mjs` | **Travar o chat**: 13 checks — mensagem e arquivo forçados por fora da página, quem chega depois, foto do grupo, liberar |
| `node scripts/turma-lotacao.mjs` | **Turma cheia**: 3 checks — entram 10, a 11ª recebe aviso claro e ninguém cai |
| `node scripts/e2e-1080.mjs` | **Full HD medido**: computador ↔ computador e computador ↔ celular; com `RELAY=1`, também estreita a internet para 900 kbps e confere a volta para 720p. `CAMERA=x.mjpeg` usa vídeo real |
| `STRESS=N npm run test:e2e` | O mesmo + N ciclos completos da escada nos dois lados ao mesmo tempo, vídeo vivo ao fim de cada ciclo |
| `RELAY=1 npm run test:e2e` | O mesmo, com **relay-only forçado** — prova o caminho TURN de ponta a ponta |
| `npm run qa:shots` | Capturas para QA visual: home, espera, conectado (desktop e celular), foto/inicial, badges da escada, chat com arquivo, apresentação, tela cheia |
| `node scripts/turn-check.mjs` | Cada caminho do relay, com tráfego de verdade: conecta, tempo de ida e volta, perda e vazão |
| `node scripts/relay-drop.mjs` | Derruba o relay próprio no meio de uma chamada e mede a volta pela reserva; `VOLTA=25` religa e não gasta a cota dela |
| `node scripts/screen-bench.mjs` | Apresentação de tela pelo relay: quadros que chegam, atraso, consumo e nitidez, por codec |
| `npm run smoke:prod` | Smoke na URL de produção após o deploy |

Os testes de chamada criam salas direto no banco — não dependem da senha do
operador (que deixa de ser `admin123` no primeiro uso). Os `.ts` puros de
`src/lib/shared/` rodam no Node sem build (hook de resolução em `tests/_ts-hooks.mjs`).

### Ganchos de QA (`window.__meetQA`)

Durante uma chamada, a página expõe ganchos que os testes usam e que servem para
diagnosticar em campo pelo console do navegador: `forceTier(0–3 | null)`,
`getTier()`, `getReport()` (resolução enviada, razão de limitação, banda estimada,
perda, RTT, relay em uso), `getCapture()` (o que a câmera entrega),
`getEncodings()`, `shareTestScreen(cor)`, `useCanvasCamera(w, h, cor)`,
`sendRawFile(nome, bytes)`, `isPolling()`, `getLocalTrackStates()`. Todos agem só
no próprio lado — o mesmo que o usuário já pode fazer pela interface.

## Deploy (Vercel)

1. Projeto Vercel ligado a este repositório (branch `main`) — `vercel.json` força
   o framework Next.js.
2. Env vars no projeto: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` e as `TURN_*`.
3. `git push` (ou `npx vercel --prod`) → depois `npm run smoke:prod`.

## Limites e proteções

- Cada sala é para **2 pessoas**; a terceira é recusada.
- Login do painel: após 5 erros, o endereço espera 15 minutos.
- A credencial do servidor de retransmissão só é entregue a quem está numa sala e vence em 24 horas.
- A chave da sala nunca vai no endereço das consultas ao servidor.

## TURN (necessário para 4G/5G/CGNAT e VPN)

Sem TURN, chamadas entre redes sem caminho direto **não conectam** — o app
detecta e explica. O relay só transporta tráfego **cifrado**: a criptografia
ponta a ponta e o SAS continuam valendo.

**Em uso: coturn próprio na Oracle Cloud** (São Paulo, máquina do nível Always
Free; até 10 TB de saída por mês). Dois roteiros criam tudo do zero e podem rodar
de novo sem duplicar nada:

```bash
oci setup bootstrap                     # uma vez: login no navegador
bash infra/oracle/criar.sh              # rede, portas, máquina e IP fixo
bash infra/oracle/instalar-coturn.sh    # coturn, firewall e atualizações automáticas
```

O segundo gera o segredo em `~/.oci/meet-relay.secret` (fora do repositório). No app:

```
TURN_URL=turn:<ip>:3478,turn:<ip>:3478?transport=tcp,turn:<ip>:443,turn:<ip>:443?transport=tcp
TURN_SECRET=<conteúdo do arquivo>
```

O app nunca entrega o segredo: assina com ele um usuário que vence em 24 horas.
O relay recusa redes internas e o serviço de metadados da nuvem.

- **Servidor reserva:** o nível gratuito dá duas máquinas pequenas. Rode os dois
  roteiros com `meet-relay-2` no fim (`criar.sh meet-relay-2` e depois
  `instalar-coturn.sh meet-relay-2`) e acrescente os endereços dela em `TURN_URL`; o
  segredo é o mesmo. O navegador recebe os dois e usa o que estiver vivo. As duas ficam
  na mesma região: se São Paulo inteira cair, só as chamadas com caminho direto seguem.
- **Sem vaga na Oracle:** `bash infra/oracle/pedir-a1.sh` deixa o servidor pedindo as
  máquinas gratuitas que faltam, a reserva e a ARM (2 OCPU, 12 GB), até sair vaga; `estado` mostra como está, `encerrar` para.
- **Ociosidade:** a Oracle pode recolher máquinas gratuitas paradas por 7 dias.
  Se acontecer, rode os dois roteiros de novo e confira se o IP mudou; chamadas
  com caminho direto continuam funcionando sem o relay.
- **Sem TLS:** a porta 443 atende TURN comum. Uma rede que inspeciona o tráfego e
  só aceita HTTPS verdadeiro ainda pode bloquear.
- **Outro provedor:** `TURN_URL`, `TURN_USERNAME` e `TURN_CREDENTIAL`, sem `TURN_SECRET`.

Valide antes de publicar, direto no servidor, e depois pelo site:

```bash
TURN_URL=... TURN_SECRET_FILE=~/.oci/meet-relay.secret node scripts/turn-check.mjs
APP=https://meet2026.vercel.app node scripts/turn-check.mjs
```

## Privacidade honesta

O conteúdo (áudio/vídeo/foto/nome/mensagens/arquivos) é ponta a ponta e
verificável pelo código de segurança lido em voz alta. O servidor vê apenas
metadados de sinalização (horário, duração aproximada, IPs) — nunca o conteúdo;
um relay TURN vê apenas pacotes cifrados. Sem relay-only ativo, cada participante
vê o IP do outro. Nada é persistido: mensagens e arquivos morrem com a aba.
Versão em linguagem leiga: [/privacidade](https://meet2026.vercel.app/privacidade).

## Histórico e ideias anotadas

O roadmap de 04/09/2026 foi entregue por completo: chat de texto (v1.6.0),
apresentação de tela (v1.7.0), arquivos nas mensagens (v1.8.0), tela cheia e
cartão na home (v1.9.0), prévia sem espelho (v1.9.2). Os pontos de extensão
continuam prontos: novos recursos entram como handlers do canal direto, tracks
por propósito e painéis novos, sem retrabalho na sinalização.
