<img width="1319" height="593" alt="Tela do Meet App!" src="https://github.com/user-attachments/assets/1c73d93a-eadc-425d-86ca-3b81f5b7fc3a" />

# 🎥 Meet App!

**Videochamada no navegador, a dois ou em grupo, com servidores próprios e criptografia de ponta a ponta.**

O convidado abre o link, digita o nome e entra: sem instalar nada e sem criar conta. Quem conduz a
reunião apresenta a tela, risca por cima dela, grava em MP4 no próprio computador e controla
microfones, mensagens e entrada.

O projeto inteiro roda em planos gratuitos: Vercel, Turso e duas máquinas Always Free da Oracle Cloud.

🔗 **No ar:** [meet2026.vercel.app](https://meet2026.vercel.app) · 📦 **Versões:** [Releases](https://github.com/aryribeiro/meet-app/releases) · 🔐 **Privacidade:** [em linguagem simples](https://meet2026.vercel.app/privacidade)

> No site acima, só o administrador cria reuniões. O código é aberto: para criar as suas, siga
> [Instale o seu](#instale-o-seu).

## Sumário

- [Os dois modos](#os-dois-modos)
- [Como usar](#como-usar): [administrador](#para-o-administrador) · [convidado](#para-o-convidado) · [atalhos](#atalhos-de-teclado)
- [Tudo o que ele faz](#tudo-o-que-ele-faz)
- [Como funciona por dentro](#como-funciona-por-dentro)
- [As duas máquinas gratuitas da Oracle](#as-duas-máquinas-gratuitas-da-oracle)
- [Instale o seu](#instale-o-seu)
- [Segurança e privacidade](#segurança-e-privacidade)
- [Limites conhecidos](#limites-conhecidos)
- [Testes](#testes)
- [Estrutura do código](#estrutura-do-código)
- [Licença e autor](#licença-e-autor)

## Os dois modos

O administrador escolhe o modo ao criar a reunião.

| | 👥 Conversa a dois | 📣 Evento / Reunião / Aula |
|---|---|---|
| Pessoas | 2 | até 10, com 1 ou 2 administradores |
| Caminho da imagem e do som | direto entre os dois aparelhos; se a rede impedir, por um retransmissor próprio | pelo servidor de mídia próprio |
| Criptografia de ponta a ponta | sim, com código de segurança de 6 dígitos | sim, com a chave dentro do link |
| Câmera | até 1080p a 30 quadros por segundo | administrador em 720p, convidado em 360p |
| Tela apresentada | até 1080p, pelos dois lados | até 1080p para os convidados, só pelo administrador |
| Gravação, marcador, legendas, foto do grupo, cronômetro | não | sim |
| Reunião marcada para outro dia | não | sim |
| Mensagens e arquivos | sim | sim |

## Como usar

### Para o administrador

1. Abra o site e clique em **Painel do administrador**.
2. Entre com a senha. No primeiro acesso, o painel exige a troca da senha inicial.
3. Clique em **Nova reunião** e escolha **Conversa a dois** ou **Evento / Reunião / Aula**.
4. Se quiser, defina uma senha para a sala (mínimo de 4 caracteres).
5. Clique em **Criar reunião**. Aparecem dois links:
   - **o do administrador**, com o botão **Entrar**. No modo grupo, ele serve para dois administradores;
   - **o dos convidados**, para copiar e enviar **inteiro**. A chave que abre a reunião está no fim do link: cortado, ele não funciona.
6. Confira a câmera e o microfone, digite seu nome e entre.

Cada link vale para uma reunião. Ele vence se ninguém entrar em 1 hora, e a reunião dura no máximo 24 horas.

<details>
<summary><b>Como marcar uma reunião para outro dia</b></summary>

1. No painel, escolha **Evento / Reunião / Aula** e depois **Marcar dia e hora**.
2. Escolha a data e a hora, até um ano à frente, e clique em **Marcar reunião**.
3. Em **Reuniões marcadas**, copie o link dos convidados e envie.
4. No dia, clique em **Iniciar como admin**. A reunião começa quando você entra.

Quem abre o convite antes vê a data, a hora e o link para repassar, sem botão de entrar. Quando você inicia, a página avisa
sozinha e o botão **Entrar** aparece. Quando você encerra, o link deixa de valer e a reunião sai do banco.

Os links ficam guardados só no navegador em que você marcou, porque a chave da reunião não passa pelo servidor. Para iniciar por
outro aparelho, copie antes o seu link de admin. Se ninguém iniciar, o convite vence 24 horas depois da hora marcada.

</details>

<details>
<summary><b>Como apresentar a tela, com som</b></summary>

1. Clique em 🖥️ e escolha a aba, a janela ou a tela inteira.
2. Para enviar o som, use Chrome ou Edge no computador e marque a opção de compartilhar áudio nessa mesma janela do navegador.
3. No modo grupo, sua câmera vira um círculo no canto da tela apresentada.
4. Para parar, clique em ⏹️ ou use o botão do próprio navegador.

</details>

<details>
<summary><b>Como gravar a reunião</b></summary>

1. No modo grupo, use Chrome ou Edge no computador.
2. Clique em **● Gravar** e escolha onde salvar o arquivo.
3. Todos os participantes recebem um aviso na tela.
4. Clique em **■ Parar** para concluir. O arquivo já está no seu computador.

Reserve espaço em disco: com muito movimento, são até 7,3 GB por hora em 1080p e 11 GB por hora em 1440p.
Com a imagem parada, o arquivo fica bem menor.

</details>

<details>
<summary><b>Como controlar a sala no modo grupo</b></summary>

| Botão | O que faz |
|---|---|
| Mutar todos / Liberar microfones | fecha ou libera o microfone de todos os convidados |
| Mutar / Liberar, na miniatura | faz o mesmo com uma pessoa só |
| Travar chat / Liberar chat | os convidados leem, mas não escrevem |
| Trancar a entrada / Abrir a entrada | ninguém novo entra; quem já estava pode voltar |
| Tirar da reunião, na miniatura | remove a pessoa |
| 📸 | tira a foto do grupo, com contagem de 3 segundos |
| **C** | liga e zera o cronômetro, que só você vê |
| 🔊 | silencia o que **você** ouve, sem afetar a gravação |
| 📞 | encerra a reunião para todos |

</details>

### Para o convidado

1. Abra o link recebido, no computador ou no celular. Se a reunião estiver marcada para outro dia, a página mostra a data e a hora, e o botão **Entrar** aparece quando o administrador iniciar.
2. Permita o uso da câmera e do microfone.
3. Digite seu nome. A foto é opcional e aparece quando sua câmera para.
4. Se a sala tiver senha, digite-a e clique em **Entrar na reunião**.

No modo grupo, você entra com o microfone desligado:

- o botão do **microfone** abre sua voz, se o administrador não tiver mutado os convidados;
- **✋** levanta a mão e mostra o seu lugar na fila;
- **💬** abre as mensagens. Para falar com o administrador, marque **@admin** com o botão ao lado do campo; sem a marca, a mensagem vai só para os outros convidados;
- **⛶** deixa a apresentação em tela cheia, também no celular.

### Atalhos de teclado

| Atalho | O que faz |
|---|---|
| `Enter` / `Shift+Enter` | envia a mensagem / quebra a linha |
| `Ctrl+V` | cola um print ou arquivo na mensagem; com o marcador aberto, cola a imagem na tela |
| `Esc` | sai da tela cheia |
| `Alt+M` | abre e fecha o marcador (administrador) |
| `Ctrl+Z` / `Ctrl+Y` | desfaz / refaz no marcador |
| `P` `T` `E` `V` | pincel, texto, borracha, mover |
| `R` `C` `L` `A` | retângulo, círculo, linha, seta |
| `Del` | apaga a marcação selecionada |

## Tudo o que ele faz

### Nos dois modos

- **Entrada simples:** link ou código da sala, senha opcional, prévia da câmera, escolha dos aparelhos e foto de perfil.
- **Troca de câmera e microfone** no meio da reunião, pela engrenagem ⚙️, sem sair da sala.
- **Mensagens e arquivos** pelo 📎 ou com `Ctrl+V`, até 20 MB: imagens, PDF, documentos, áudio, vídeo e compactados. Cada mensagem tem até 2.000 caracteres.
- **Apresentação de tela com som** e **tela cheia** no computador e no celular.
- **Prévia sem espelho:** você se vê como os outros o veem. Quem prefere o espelho liga a opção.
- **Resolução real na tela:** o número mostrado é medido no vídeo que está passando.

### Só na conversa a dois

- **Ligação direta** entre os dois aparelhos, sem servidor de mídia no meio.
- **Código de segurança** de 6 dígitos: se os dois leem o mesmo número em voz alta, ninguém está interceptando a chamada.
- **Qualidade que se adapta sozinha:** 1080p → 720p → 360p → só voz → voz básica. A voz é a última a ceder, e a imagem volta quando a rede melhora.
- **Privacidade extra:** uma opção na entrada esconde seu endereço de internet do outro participante.
- **Diagnóstico claro:** se a rede bloquear a chamada, o app explica e oferece nova tentativa.

### Só no modo grupo

<details open>
<summary><b>🖥️ Apresentação e palco</b></summary>

- Tela enviada em até 1080p, com até 30 quadros por segundo. A taxa se ajusta ao número de pessoas assistindo e à internet de quem apresenta.
- Se 1080p em movimento não couber na internet, a tela vai a 720p por um tempo e volta sozinha.
- Quem apresenta vê a própria tela em até 1440p.
- A câmera do administrador aparece num círculo no canto da apresentação, igual para todos e na gravação.
- No celular deitado, o palco ocupa toda a altura e os botões ficam ao lado.

</details>

<details>
<summary><b>✏️ Marcador de tela</b></summary>

- O administrador desenha por cima da apresentação ou da própria câmera, e todos veem no mesmo lugar.
- Pincel, marca-texto, borracha, texto, linha, seta, retângulo, círculo, formas cheias, ponteiro laser e imagem (PNG, JPG ou WebP).
- Cor e espessura à escolha; desfazer, refazer, mover, duplicar, trazer para a frente e limpar tudo.
- Quem chega depois também vê, e as marcações entram na gravação.
- Fechar o marcador apaga tudo, para todos.

</details>

<details>
<summary><b>⏺️ Gravação no computador do administrador</b></summary>

- MP4 a 30 quadros por segundo no Chrome e no Edge. No Firefox, o arquivo sai em WebM e com menos quadros; o app avisa antes.
- 1080p ou, em monitor maior que isso, 1440p.
- Entram a tela apresentada, a câmera do administrador, as marcações, a voz de todos e, como legenda, as mensagens dele e as marcadas com @admin.
- A câmera dos convidados não entra. A exceção é a foto pequena ao lado da mensagem de quem escreveu ao @admin.
- O arquivo é consolidado a cada 5 minutos, para que uma queda não leve a gravação inteira.
- Nenhuma cópia vai para servidor.

</details>

<details>
<summary><b>💬 Mensagens, @admin e legendas</b></summary>

- O painel de mensagens é translúcido e fica por cima do palco, sem encolher a imagem. Para quem apresenta, ele vira uma coluna lateral.
- O administrador recebe só o que os convidados marcam com **@admin**, para não se distrair com conversa paralela.
- Com o painel escondido, as mensagens passam como legenda, com o nome e a foto de quem escreveu, por 10 a 25 segundos, conforme o tamanho do texto. Quando chegam várias seguidas, cada uma fica pelo menos 6 segundos.
- O administrador pode travar o chat. A trava é conferida também por quem recebe: burlar a própria página não adianta.

</details>

<details>
<summary><b>🛡️ Controle da sala</b></summary>

- Mutar todos ou uma pessoa, travar o chat, trancar a entrada e remover participantes.
- As regras de microfone, tela e entrada valem no servidor. Recarregar a página não desfaz a decisão do administrador.
- Fila das mãos levantadas: cada miniatura mostra o número da vez, e o total fica no canto do palco. Quem abaixa a mão sai, e os outros avançam sozinhos.
- O rótulo "Admin:" é escrito pelo app e retirado do nome de quem tentar digitá-lo.
- Foto do grupo: cada aparelho fotografa a própria câmera e envia a imagem cifrada ao administrador, que recebe um JPG único.
- Cronômetro que só o administrador vê.

</details>

<details>
<summary><b>🔄 Quedas de internet e de energia</b></summary>

- **Caiu a internet:** a página continua na reunião e tenta voltar sozinha. As mensagens, as travas e o estado do microfone voltam como estavam.
- **Caiu a energia:** ao abrir o painel no mesmo navegador, a última reunião aparece com o botão **Entrar**, se ainda estiver aberta.
- **Muita gente caindo junto:** cada aparelho espera um tempo crescente e sorteado antes de tentar de novo, para não sobrecarregar o servidor.
- A apresentação e a gravação precisam de um novo clique. O que já foi gravado fica salvo.

</details>

## Como funciona por dentro

<img alt="Caminho da chamada: na conversa a dois, a ligação é direta ou passa pela meet-relay; no modo grupo, passa pela meet-relay-2. Vercel e Turso cuidam das páginas e da entrada." src=".github/como-funciona.svg" />

| Peça | Papel | O que passa por ela |
|---|---|---|
| **Vercel** | entrega as páginas, cria as salas e autoriza a entrada | nenhuma imagem, som, mensagem ou arquivo |
| **Turso** (libSQL) | guarda as salas ativas e os recados para os dois aparelhos se encontrarem | nenhuma imagem, som, mensagem ou arquivo |
| **Oracle Cloud** | retransmite a mídia quando não há caminho direto e sustenta o modo grupo | mídia já cifrada, que ela não consegue abrir |
| **Seu navegador** | captura, cifra, decifra, desenha e grava | tudo |

Por isso, durante a reunião, a qualidade depende da internet dos participantes, do computador de quem
apresenta e, no modo grupo, da máquina da Oracle. A Vercel pesa na abertura da página e na entrada.

**Tecnologias:** Next.js 15 · React 19 · TypeScript · Tailwind CSS 4 · WebRTC · LiveKit · coturn · Caddy · Turso

## As duas máquinas gratuitas da Oracle

As duas são do mesmo modelo gratuito e ficam em São Paulo. A diferença está no trabalho de cada uma.

| | `meet-relay` | `meet-relay-2` |
|---|---|---|
| **Papel** | retransmissor principal | servidor do modo grupo e retransmissor reserva |
| **Programas** | coturn | coturn, LiveKit e Caddy |
| **Conversa a dois** | leva a mídia quando não há caminho direto | faz o mesmo: o navegador recebe as duas e usa a que responder |
| **Modo grupo** | ponte para quem está em rede que só libera a porta 443 | recebe e distribui câmera, voz, tela e mensagens |
| **Portas do retransmissor** | 3478 e 443 (UDP e TCP), 49160 a 50159 (UDP) | as mesmas |
| **Portas do grupo** | nenhuma em uso | 8443 (entrada), 7882 (UDP) e 7881 (TCP) para a mídia, 80 (certificado) |
| **Certificado** | não usa | Let's Encrypt para o próprio IP, renovado sozinho |
| **Tarefa extra** | pede à Oracle, de tempos em tempos, a máquina gratuita maior | nenhuma |
| **Se ela parar** | as chamadas a dois usam a reserva; no grupo, só a ponte da porta 443 deixa de funcionar | o modo grupo para; a conversa a dois continua |

**O que elas têm em comum**

| Item | Valor |
|---|---|
| Modelo | `VM.Standard.E2.1.Micro` (Always Free) |
| Processador e memória | 1 OCPU e 1 GB |
| Internet de saída | cerca de 50 Mbps, medidos |
| Sistema | Ubuntu 24.04, com correções de segurança automáticas |
| Endereço | IP fixo reservado |

**Por que 10 pessoas?** O limite vem da internet da `meet-relay-2`. No teste de carga, 8 convidados e 2
administradores tiveram 0,01% de perda; com 12 convidados, a imagem já piorava. O servidor recusa a 11ª
pessoa para não estragar a reunião de quem já entrou.

**O que a reserva não cobre:** as duas máquinas estão na mesma região e, hoje, no mesmo grupo de
equipamentos físicos. Uma falha grande em São Paulo pode atingir as duas.

**Próximo passo:** a máquina ARM gratuita, com 2 OCPU e 12 GB. A configuração já prevê até 45 pessoas nela,
número ainda não testado. Falta a Oracle ter vaga, e o roteiro `pedir-a1.sh` segue pedindo.

## Instale o seu

Você precisa de contas gratuitas no [GitHub](https://github.com), na [Vercel](https://vercel.com), no
[Turso](https://turso.tech) e, para os servidores de mídia, na [Oracle Cloud](https://www.oracle.com/cloud/free/).
No computador: Node.js 24, Git e a CLI do Turso.

| Etapas concluídas | O que já funciona |
|---|---|
| 1 a 3 | conversa a dois entre redes que aceitam ligação direta |
| 1 a 4 | conversa a dois também em 4G, 5G e redes restritas |
| 1 a 5 | tudo, com o modo grupo |

### 1. Banco de dados e teste local

Faça um fork deste repositório e troque `<seu-usuario>` nos comandos:

```bash
git clone https://github.com/<seu-usuario>/meet-app.git
cd meet-app
npm install

turso db create meet-app
turso db show meet-app --url
turso db tokens create meet-app
```

Crie o arquivo `.env` na raiz com os dois valores que o Turso mostrou:

```ini
TURSO_DATABASE_URL=libsql://<seu-banco>.turso.io
TURSO_AUTH_TOKEN=<token>
```

Rode `npm run dev` e abra `http://localhost:3000`. As tabelas são criadas no primeiro acesso.

### 2. Publicação na Vercel

1. Na Vercel, importe o seu fork.
2. Cadastre `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` nas variáveis de ambiente do projeto.
3. Publique. A partir daí, cada push na `main` gera uma versão nova.

### 3. Troca da senha do painel

Abra `/painel` **logo depois de publicar** e entre com a senha inicial, `admin123`. Ela é pública: até você
trocá-la, qualquer pessoa pode entrar no painel antes de você. O app não cria reuniões enquanto a senha
inicial estiver valendo.

### 4. Retransmissor na Oracle

Precisa da [OCI CLI](https://docs.oracle.com/iaas/Content/API/SDKDocs/cliinstall.htm), do `jq` e de um
terminal Bash (no Windows, o Git Bash).

```bash
oci setup bootstrap                                   # uma vez: login pelo navegador

bash infra/oracle/criar.sh                            # rede, portas, máquina e IP fixo
bash infra/oracle/instalar-coturn.sh                  # retransmissor principal

bash infra/oracle/criar.sh meet-relay-2               # segunda máquina
bash infra/oracle/instalar-coturn.sh meet-relay-2     # retransmissor reserva
```

Os roteiros podem rodar de novo sem duplicar nada. Eles guardam, na pasta `~/.oci` do seu computador:

| Arquivo | Conteúdo |
|---|---|
| `meet-relay.ip` e `meet-relay-2.ip` | o IP de cada máquina |
| `meet-relay.secret` | o segredo dos retransmissores, igual nas duas |

Cadastre na Vercel, com os endereços das duas máquinas em `TURN_URL`, separados por vírgula e sem espaços:

```ini
TURN_URL=turn:<ip1>:3478,turn:<ip1>:3478?transport=tcp,turn:<ip1>:443,turn:<ip1>:443?transport=tcp,turn:<ip2>:3478,turn:<ip2>:443?transport=tcp
TURN_SECRET=<conteúdo de meet-relay.secret>
```

Depois, publique de novo: variável nova só vale a partir da próxima publicação.

### 5. Servidor do modo grupo

1. Em `infra/oracle/instalar-livekit.sh`, procure `/api/turma/aviso` e **troque `meet2026.vercel.app` pelo
   endereço do seu site**. Sem isso, os avisos de entrada do seu servidor vão para o site errado, e as
   remoções e travas deixam de ser conferidas quando alguém entra.
2. Instale:

   ```bash
   bash infra/oracle/instalar-livekit.sh meet-relay-2
   ```

3. Cadastre na Vercel:

   ```ini
   LIVEKIT_URL=wss://<ip2>:8443
   LIVEKIT_SECRET=<conteúdo de ~/.oci/meet-livekit.secret>
   ```

4. Publique de novo.

### 6. Conferência

```bash
npx playwright install chromium                               # uma vez
BASE_URL=https://<seu-site>.vercel.app npm run smoke:prod     # páginas, API e banco
APP=https://<seu-site>.vercel.app node scripts/turn-check.mjs # cada caminho do retransmissor
```

Depois, faça uma chamada de verdade entre o computador e um celular no 4G ou 5G.

### Todas as variáveis

| Variável | Obrigatória | Para quê |
|---|---|---|
| `TURSO_DATABASE_URL` | sim | endereço do banco |
| `TURSO_AUTH_TOKEN` | sim | acesso ao banco |
| `TURN_URL` | não | endereços dos retransmissores, separados por vírgula |
| `TURN_SECRET` | com coturn próprio | assina acessos temporários, que vencem em 24 horas |
| `TURN_USERNAME` e `TURN_CREDENTIAL` | só com outro provedor | usuário e senha fixos, no lugar de `TURN_SECRET` |
| `LIVEKIT_URL` e `LIVEKIT_SECRET` | não | ligam o modo grupo; sem elas, o app oferece só a conversa a dois |

<details>
<summary><b>Manutenção e problemas comuns</b></summary>

| Situação | O que fazer |
|---|---|
| O SSH parou de responder | seu IP mudou, e a porta 22 só aceita o seu: rode `criar.sh` de novo para liberar o atual |
| A Oracle diz que não há vaga | `bash infra/oracle/pedir-a1.sh` deixa a `meet-relay` pedindo as máquinas que faltam; `estado` mostra o andamento e `encerrar` para |
| A máquina sumiu | a Oracle pode recolher máquinas gratuitas com pouco uso por 7 dias: rode os roteiros de novo e confira se o IP mudou |
| A chamada não conecta numa empresa | a porta 443 atende o retransmissor, mas uma rede que inspeciona o tráfego e só aceita HTTPS verdadeiro ainda pode bloquear |
| Quer medir a capacidade | `bash infra/oracle/carga-turma.sh <servidor> <origem da carga> 4 8 12`, com as máquinas sem reunião |

</details>

## Segurança e privacidade

**O que fica protegido**

- Voz, imagem, tela, mensagens e arquivos são cifrados no aparelho de quem envia e só abrem no de quem recebe.
- No grupo, a chave fica depois do `#` do link, parte que o navegador não envia ao servidor.
- A reunião não deixa mensagens nem arquivos guardados em servidor.
- As senhas são guardadas embaralhadas (PBKDF2). Depois de 5 erros no painel, é preciso esperar 15 minutos.
- O retransmissor recusa redes internas e só atende quem está numa sala.
- O app não usa ferramentas de rastreamento nem cookies de propaganda.

**O que você precisa saber**

- **O link é a chave.** No grupo, quem tem o link inteiro consegue entrar. Para reforçar, use senha e tranque a entrada.
- O servidor vê horários, duração e endereços de internet. No grupo, vê também o nome digitado e o estado do microfone e da mão.
- Na conversa a dois, cada lado pode ver o endereço de internet do outro, a menos que a privacidade extra esteja ligada.
- O código de 6 dígitos existe só na conversa a dois.
- Um convidado removido pode tentar voltar por outro navegador. Trancar a entrada impede isso.

A versão completa está em [/privacidade](https://meet2026.vercel.app/privacidade).

## Limites conhecidos

- O modo grupo recebe até **10 pessoas**, contando os administradores.
- Celular e tablet enviam a câmera em até 720p e podem receber 1080p.
- Apresentar a tela depende do navegador, e os de celular em geral não permitem.
- O som da tela apresentada funciona no Chrome e no Edge do computador.
- Apresentar e gravar ao mesmo tempo exige do computador. Com o processador perto de 100%, a imagem pode travar nos primeiros segundos.
- No iPhone, a tela cheia não gira sozinha: é preciso virar o aparelho.

## Testes

Os testes de chamada abrem navegadores de verdade e conferem o que chega do outro lado: pixels, som, resolução e
arquivos. Os de gravação e de marcador precisam do [ffmpeg](https://ffmpeg.org).

**Sem banco nem navegador**

| Comando | O que confere |
|---|---|
| `npm run typecheck` | tipos do TypeScript |
| `npm run test:ladder` | subida e descida da qualidade na conversa a dois |
| `npm run test:turma` | regras do modo grupo |
| `npm run test:chat` | validação de mensagens e arquivos |
| `npm run test:marks` | marcador de tela |
| `npm run test:video` e `npm run test:yuv` | geometria do vídeo e montagem da gravação |
| `npm run test:mp4` | índice do MP4 gravado (precisa do ffmpeg) |

**Com o app rodando e o `.env` preenchido**

| Comando | O que confere |
|---|---|
| `npm run test:api` | rotas, senhas, vagas e expiração |
| `npm run test:handshake` | dois participantes se encontrando pelas rotas reais |
| `npm run test:e2e` | conversa a dois completa; com `RELAY=1`, só pelo retransmissor |
| `node scripts/e2e-turma.mjs` | modo grupo: entrada, permissões, mudo, remoção e tela |
| `npm run smoke:prod` | o site publicado, no endereço de `BASE_URL` |

`npm run test:seed` confere uma instalação nova num banco descartável. Rode `npm run build` antes.

<details>
<summary><b>Todos os roteiros de <code>scripts/</code></b></summary>

Por padrão, os testes de chamada usam `http://localhost:3000`. Para outro endereço, defina `BASE_URL`.

| Roteiro | O que confere |
|---|---|
| `e2e-1080.mjs` | 1080p medido entre computadores e com celular |
| `e2e-ciclo.mjs` | começo, espera e fim da conversa a dois |
| `e2e-insiste.mjs` | novas tentativas quando o servidor falha |
| `e2e-marcada.mjs` | reunião marcada, do painel ao fim (exige banco descartável) |
| `e2e-painel.mjs` | painel do administrador |
| `e2e-turma-arquivos.mjs` | arquivos e `Ctrl+V` |
| `e2e-turma-camera.mjs` | ligar, desligar e trocar a câmera |
| `e2e-turma-celular.mjs` | celular em pé, deitado e em tela cheia |
| `e2e-turma-chat.mjs` | posição das mensagens sobre o palco |
| `e2e-turma-cronometro.mjs` | cronômetro e posição dos avisos |
| `e2e-turma-fila.mjs` | fila das mãos levantadas e botões que não mudam de tamanho |
| `e2e-turma-foto.mjs` | foto de perfil |
| `e2e-turma-legendas.mjs` | mensagens como legenda, ao vivo e na gravação |
| `e2e-turma-marca.mjs` | marcação @admin |
| `e2e-turma-marcador.mjs` | marcador de tela |
| `e2e-turma-midia.mjs` | entrada trancada, mãos, foto do grupo e gravação |
| `e2e-turma-trava.mjs` | trava do chat |
| `e2e-turma-volta.mjs` | quedas de internet e de energia |
| `turma-grava-tela.mjs` | gravação de tela real |
| `turma-grava-escondida.mjs` | gravação com o administrador em outra aba |
| `turma-grava-firefox.mjs` | gravação no Firefox |
| `turma-lotacao.mjs` | recusa da 11ª pessoa |
| `turn-check.mjs` | cada caminho do retransmissor |
| `relay-drop.mjs` | queda do retransmissor no meio da chamada |
| `screen-bench.mjs` | qualidade da tela por codec |
| `qa-shots.mjs` | capturas de tela para revisão visual |

</details>

## Estrutura do código

```text
src/
├── app/            páginas (início, sala, painel, privacidade) e rotas da API
├── components/     telas: CallScreen (a dois), TurmaScreen (grupo), PreCall, Marker, ChatPanel
└── lib/
    ├── client/     chamada, gravação, sinalização, arquivos e código de segurança
    ├── server/     banco, senhas e autorização do modo grupo
    └── shared/     regras puras, testáveis sem navegador
infra/oracle/       roteiros das máquinas da Oracle
scripts/            testes com navegador e medições
tests/              testes de regras, de API e do site publicado
```

No código, "turma" é o nome interno do modo grupo.

## Licença e autor

Código aberto sob a licença [MIT](LICENSE). Você pode usar, adaptar e publicar a sua versão, mantendo o aviso de
autoria. O modelo de citação está em [NOTICE.md](NOTICE.md).

Criado por **Ary Ribeiro** · [LinkedIn](https://www.linkedin.com/in/aryribeiro) · [GitHub](https://github.com/aryribeiro)
