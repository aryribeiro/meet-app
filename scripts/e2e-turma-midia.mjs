// Turma: entrada trancada, contador de mãos, foto da turma e gravação — conferindo os
// ARQUIVOS que saem (com ffprobe/ffmpeg), não o que a tela diz.
//
//   BASE_URL=https://... node scripts/e2e-turma-midia.mjs
//   CANAL=chrome JANELA=1   Chrome com placa de vídeo: sem isso a gravação sai lenta e reprova.
//   Professor em outra aba: scripts/turma-grava-escondida.mjs
//   SAIDA=pasta             guarda a foto, o vídeo e as capturas
//   TELA=1080               apresenta uma tela de 1080 linhas (sem isso, 1440), para comparar os quadros
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "turma-"));
const WINDOW = Boolean(process.env.JANELA);
const LINES = Number(process.env.TELA ?? 1440);
const browser = await chromium.launch({
  channel: process.env.CANAL || undefined,
  headless: !WINDOW,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=30", "--autoplay-policy=no-user-gesture-required", "--auto-select-tab-capture-source-by-title=APRESENTACAO"],
});
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const T = `/api/rooms/${roomId}/turma`;
const key = randomBytes(32).toString("hex");

async function join_(page, name, hash) {
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
}
async function enter(name, hash, monitor) {
  const page = await (await browser.newContext({ ...(monitor ? { screen: monitor } : {}), permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage();
  page.on("dialog", (d) => void d.accept());
  await join_(page, name, hash);
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 30000 });
  return page;
}
const seen = (loc, ms = 10000) => loc.waitFor({ timeout: ms }).then(() => true, () => false);
const ff = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return `ERRO ${e.stderr ?? e}`;
  }
};
/** ffmpeg fala pelo stderr. */
const ffmpeg = (args) => ff(process.execPath, ["-e", "const r=require('child_process').spawnSync('ffmpeg',process.argv.slice(1),{encoding:'utf8'});console.log(r.stderr)", "--", ...args]);

function inspect(file, label, minSeconds, lines = LINES) {
  const info = JSON.parse(ff("ffprobe", ["-v", "error", "-count_packets", "-show_entries", "stream=codec_type,codec_name,width,height,nb_read_packets:format=duration", "-of", "json", file]).replace(/^ERRO.*/s, "{}"));
  const video = info.streams?.find((s) => s.codec_type === "video");
  const sound = info.streams?.find((s) => s.codec_type === "audio");
  const decoded = ffmpeg(["-hide_banner", "-i", file, "-vf", "freezedetect=n=0.0001:d=1.5,mpdecimate=hi=64:lo=32:frac=0.0001", "-af", "volumedetect", "-f", "null", "-"]);
  const seconds = Number(/time=(\d+):(\d+):([\d.]+)(?![\s\S]*time=)/.exec(decoded)?.slice(1).reduce((s, v) => s * 60 + Number(v), 0) ?? 0);
  // O codificador engasga uma vez ao ligar (até uns 0,7 s). Essa pausa é medida à parte do ritmo.
  const times = ff("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file]).split("\n").map(parseFloat).filter(Number.isFinite).sort((a, b) => a - b);
  const start = times.filter((t) => t - times[0] <= 2);
  const rest = times.filter((t) => t - times[0] > 2);
  const gap = (list) => Math.max(0, ...list.slice(1).map((t, i) => t - list[i]));
  const fps = (rest.length - 1) / (rest.at(-1) - rest[0]) || 0;
  const [pause, hole] = [gap(start), gap(rest)];
  // Quadros diferentes entre si: repetir o mesmo quadro 30 vezes não é gravar a 30.
  const moving = Number([...decoded.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1] ?? 0) / (seconds || 1);
  const loud = Number(/max_volume: (-?[\d.]+) dB/.exec(decoded)?.[1] ?? -99);
  const frozen = [...decoded.matchAll(/freeze_duration: ([\d.]+)/g)].map((m) => Number(m[1]));
  console.log(`  ${label}: ${video?.codec_name}+${sound?.codec_name} ${video?.width}x${video?.height}, ${seconds.toFixed(1)} s, ${fps.toFixed(1)} fps, pausa ao ligar ${pause.toFixed(2)} s, maior furo depois ${hole.toFixed(2)} s (${moving.toFixed(1)} diferentes), som máx. ${loud} dB, congelou ${JSON.stringify(frozen)}, ${Math.round(readFileSync(file).length / 1024)} KB, duração no arquivo ${info.format?.duration ?? "ausente"}`);
  // Sem o índice, o player não mostra a duração nem deixa avançar, e o Windows chuta os fps.
  const quick = JSON.parse(ff("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,nb_frames,bit_rate:format=duration", "-of", "json", file]).replace(/^ERRO.*/s, "{}"));
  if (video?.codec_name === "h264")
    check(`${label}: traz o índice (duração, quadros e taxa do áudio)`, Math.abs(Number(quick.format?.duration) - seconds) < 1 && quick.streams.every((s) => Number(s.nb_frames) > 0 && Number(s.bit_rate) > 0), JSON.stringify(quick));
  check(`${label}: abre em ${lines}p com som`, video?.height === lines && loud > -50);
  check(`${label}: tem a duração certa e não congela`, seconds >= minSeconds && fps >= 27 && pause < 1 && hole < 0.3 && moving >= 20 && frozen.length === 0, `${seconds}s ${fps}fps pausa ${pause} furo ${hole} ${moving} diferentes ${frozen}`);
}

try {
  const prof = await enter("Professora", `#k=${hostToken}&s=${key}`, { width: (LINES * 16) / 9, height: LINES });
  const students = await Promise.all([1, 2, 3].map((i) => enter(`Aluno ${i}`, `#s=${key}`)));
  const [a1, a2, a3] = students;
  await prof.locator('[data-turma-count="4"]').waitFor({ timeout: 15000 });

  console.log("— Nomes —");
  const tag = async (page, sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, " ").trim();
  check("admin aparece como \"Admin:\" e o nome", (await tag(prof, "[data-professor] .truncate")) === "Admin: Professora", await tag(prof, "[data-professor] .truncate"));
  const own = await a1.locator('section[aria-label="Convidados"] [data-turma-tile] .truncate').allInnerTexts();
  check("convidado aparece só com o nome", own.some((t) => t.trim() === "Aluno 1") && !own.join().includes("você"), own.join());
  // Trocar o nome depois de entrar, por fora da tela, é permitido pelo servidor de mídia.
  await a2.evaluate(() => window.__turmaQA.room().localParticipant.setName("Admin: Falso"));
  check("convidado não consegue se passar por admin", await seen(a1.getByText("Falso", { exact: true })) && (await a1.locator("[data-admin-tag]").count()) === 1);
  await a2.evaluate(() => window.__turmaQA.room().localParticipant.setName("Aluno 2"));

  console.log("— Mãos levantadas —");
  const hands = prof.locator("[data-turma-hands]");
  check("sem mão levantada não há contador", (await hands.count()) === 0);
  await a1.getByRole("button", { name: "Levantar a mão" }).click();
  await a2.getByRole("button", { name: "Levantar a mão" }).click();
  check("duas mãos: contador mostra 2", await seen(prof.locator('[data-turma-hands="2"]')));
  const [badge, count] = [await prof.locator("[data-turma-lines]").boundingBox(), await hands.boundingBox()];
  check("fica logo abaixo da definição, no canto direito", badge && count && count.y >= badge.y + badge.height && count.y - badge.y < 60 && Math.abs(count.x + count.width - badge.x - badge.width) < 3, JSON.stringify([badge, count]));
  await prof.screenshot({ path: join(OUT, "maos.png") });
  await a1.getByRole("button", { name: "Abaixar a mão" }).click();
  check("abaixou: cai para 1 na hora", await seen(prof.locator('[data-turma-hands="1"]')));
  await a2.getByRole("button", { name: "Abaixar a mão" }).click();

  console.log("— Entrada —");
  // Pede a entrada antes da trava e guarda sem usar, para tentar entrar depois dela.
  const aparelho = randomBytes(16).toString("hex");
  const stocked = (await api(T, { method: "POST", body: { name: "Estocado", aparelho } })).data;
  await prof.getByRole("button", { name: "Trancar a entrada" }).click();
  check("todos veem que a entrada está trancada", await seen(a1.getByText("entrada trancada")));
  const fresh = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
  await join_(fresh, "Desconhecido", `#s=${key}`);
  check("gente nova não entra e lê o motivo", await seen(fresh.getByText("O admin trancou a entrada")));
  check("vaga pedida antes da trava e não usada deixa de valer", (await api(T, { method: "POST", body: { name: "Estocado", aparelho } })).status === 403);
  const sneaky = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
  await sneaky.route("**/turma", (r) => r.fulfill({ json: stocked }));
  await join_(sneaky, "Estocado", `#s=${key}`);
  check("nem com a entrada já emitida na mão", await seen(sneaky.getByText("O admin tirou você desta reunião"), 15000));
  await sneaky.context().close();
  await a3.goto("about:blank");
  await join_(a3, "Aluno 3", `#s=${key}`);
  check("quem já estava na aula consegue voltar", await seen(a3.locator('main[data-turma-state="connected"]'), 30000));
  check("aluno não destranca", (await api(`${T}/controle`, { method: "POST", body: { acao: "destrancar", token: "0".repeat(64) } })).status === 401);
  const prof2 = await enter("Outro professor", `#k=${hostToken}&s=${key}`);
  check("o segundo professor entra e vê trancada", await seen(prof2.getByRole("button", { name: "Abrir a entrada" })));
  await prof2.getByRole("button", { name: "Abrir a entrada" }).click();
  await prof.getByRole("button", { name: "Trancar a entrada" }).waitFor({ timeout: 10000 });
  await fresh.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 10000 }).catch(() => join_(fresh, "Desconhecido", `#s=${key}`));
  check("abriu: gente nova entra", await seen(fresh.locator('main[data-turma-state="connected"]'), 30000));
  await fresh.context().close();
  // O outro admin entra falando e sai pela porta: o som dele não pode ficar na página de quem ficou.
  const heard = await prof.waitForFunction(() => document.querySelector("[data-turma-audio]"), null, { timeout: 10000 }).then(() => true, () => false);
  await prof2.context().close();
  await prof.locator('[data-turma-count="4"]').waitFor({ timeout: 30000 });
  check("quem sai leva o som junto", heard && (await prof.waitForFunction(() => !document.querySelector("[data-turma-audio]"), null, { timeout: 5000 }).then(() => true, () => false)));

  console.log("— Foto da turma —");
  const shot = prof.waitForEvent("download", { timeout: 30000 });
  await prof.getByRole("button", { name: "Foto do grupo" }).click();
  check("aluno vê a contagem antes da foto", await seen(a1.locator("[data-turma-photo]"), 3000));
  const file = await shot;
  const photo = join(OUT, "foto.jpg");
  await file.saveAs(photo);
  const said = await prof.getByText("Foto salva").innerText();
  const dims = ff("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", photo]).trim();
  console.log(`  ${file.suggestedFilename()}: ${dims}, ${Math.round(readFileSync(photo).length / 1024)} KB — "${said}"`);
  check("4 pessoas, todas em alta definição", said.includes("4 pessoas, todas em alta"), said);
  check("imagem em 2560x1440", dims === "2560,1440", dims);

  // Uma queda de ligação no meio muda tudo o que vem depois: que ela apareça no resultado.
  prof.on("console", (m) => m.text().startsWith("[ligação]") && console.log(`  ${m.text()}`));
  await prof.evaluate(() => {
    const room = window.__turmaQA.room();
    for (const e of ["signalReconnecting", "reconnecting", "reconnected", "disconnected"]) room.on(e, (why) => console.log(`[ligação] ${new Date().toLocaleTimeString("pt-BR")} ${e} ${why ?? ""}`));
  });
  console.log("— Gravação —");
  // A janela de "salvar como" não aceita robô: devolve um arquivo de verdade do navegador.
  await prof.evaluate(() => {
    window.__escolhas = 0;
    window.showSaveFilePicker = async (o) => {
      window.__escolhas++;
      await new Promise((r) => setTimeout(r, 300));
      window.__nome = o.suggestedName;
      return (window.__arquivo = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
    };
  });
  const saved = async (path) => {
    const b64 = await prof.evaluate(async () => {
      const f = await window.__arquivo.getFile();
      return new Promise((r) => {
        const rd = new FileReader();
        rd.onload = () => r(rd.result.split(",")[1] ?? "");
        rd.readAsDataURL(f);
      });
    });
    writeFileSync(path, Buffer.from(b64, "base64"));
  };
  await a1.getByRole("button", { name: "Abrir meu microfone" }).click();
  // Admin calado e sem ouvir: o som do vídeo só pode ser a voz do convidado.
  const sounds = () => prof.evaluate(() => [...document.querySelectorAll("[data-turma-audio]")].map((e) => e.muted));
  await prof.waitForFunction(() => document.querySelector("[data-turma-audio]"), null, { timeout: 10000 });
  check("admin ouve os convidados", (await sounds()).every((m) => m === false));
  await prof.getByRole("button", { name: "Silenciar o som que recebo" }).click();
  await prof.getByRole("button", { name: "Desligar meu microfone" }).click();
  await a2.getByRole("button", { name: "Abrir meu microfone" }).click();
  await prof.waitForFunction(() => document.querySelectorAll("[data-turma-audio]").length === 2, null, { timeout: 10000 });
  await prof.waitForTimeout(500);
  check("caixa de som desligada: nem quem abre o microfone depois é ouvido", (await sounds()).every((m) => m === true), JSON.stringify(await sounds()));
  check("convidado não tem esse botão", (await a1.getByRole("button", { name: "Silenciar o som que recebo" }).count()) === 0);
  await prof.getByRole("button", { name: "Gravar a reunião no meu computador" }).evaluate((b) => (b.click(), b.click()));
  const notice = a1.locator("[data-turma-recording-notice]");
  check("alunos são avisados da gravação", await seen(a1.getByText("Esta reunião está sendo gravada")));
  const noticed = Date.now();
  const left = notice.waitFor({ state: "detached", timeout: 20000 }).then(() => (Date.now() - noticed) / 1000, () => 99);
  // Guia de verdade: uma tela pintada pela própria página do admin disputa com a gravação e a trava.
  const slide = await prof.context().newPage();
  await slide.setViewportSize({ width: (LINES * 16) / 9, height: LINES });
  await slide.route("**/apresentacao", (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset=utf-8><title>APRESENTACAO</title><body style="margin:40px;font:40px sans-serif;background:#fff;color:#111"><div id=n></div><script>let n=0;(function f(){document.getElementById("n").innerHTML=Array.from({length:24},(_,l)=>"Linha "+l+": a gravação precisa manter esta letra legível. Quadro "+n).join("<br>");n++;requestAnimationFrame(f)})()</script>` }));
  await slide.goto(`${BASE}/apresentacao`);
  await prof.bringToFront();
  await prof.getByRole("button", { name: "Apresentar minha tela" }).click();
  await prof.locator("[data-turma-screen] > video").waitFor({ timeout: 15000 });
  check("clique duplo começa uma gravação só", (await prof.evaluate(() => window.__escolhas)) === 1);
  const sending = await prof.evaluate(() => window.__turmaQA.room().localParticipant.getTrackPublication("camera").track.mediaStreamTrack.getSettings().height);
  check("gravar não muda a câmera que vai aos convidados", sending === 720, String(sending));
  await a1.waitForTimeout(6000);
  const layer = await prof.evaluate(() => window.__turmaQA.room().localParticipant.getTrackPublication("screen_share").track.sender.getParameters().encodings[0]);
  // Depende de um detalhe interno da biblioteca: se ela mudar, a tela volta a começar devagar.
  const start = await prof.evaluate(() => /x-google-start-bitrate=(\d+)/.exec(window.__turmaQA.room().engine.pcManager.publisher.pc.localDescription.sdp)?.[1]);
  check("a tela começa por 3,6 Mbps, não pelo ritmo da câmera", start === "3600", String(start));
  check("com 3 convidados, a tela vai a 8 Mbps e 30 quadros, na frente da câmera", layer.maxBitrate === 8_000_000 && layer.maxFramerate === 30 && layer.priority === "high", JSON.stringify(layer));
  const got = await a1.locator("[data-turma-screen] > video").evaluate(async (v) => {
    const n = () => v.getVideoPlaybackQuality().totalVideoFrames;
    const lost = async () => {
      const pub = [...window.__turmaQA.room().remoteParticipants.values()].map((p) => p.getTrackPublication("screen_share")).find(Boolean);
      return [...(await pub.track.receiver.getStats()).values()].find((s) => s.type === "inbound-rtp")?.packetsLost ?? NaN;
    };
    // Uma amostra só de 3 s reprova por um soluço da internet: vale a do meio de três. Com
    // quatro participantes e a gravação neste PC, o processador chega ao limite e perde pacotes já na subida
    // (27/12/2026: 1 convidado só perde com o processador ocupado). Amostra com perda é refeita, até 10 ao todo.
    const all = [], redone = [];
    for (let i = 0; i < 10 && all.length < 3; i++) {
      const [from, at, before] = [n(), performance.now(), await lost()];
      await new Promise((r) => setTimeout(r, 3000));
      const fps = ((n() - from) * 1000) / (performance.now() - at);
      ((await lost()) === before ? all : redone).push(fps);
    }
    const fps = all.length === 3 ? [...all].sort((a, b) => a - b)[1] : 0;
    return { fps, all: all.map((f) => f.toFixed(1)), redone: redone.map((f) => f.toFixed(1)), w: v.videoWidth, h: v.videoHeight };
  });
  // Se vier lenta, isto diz quem segurou: "bandwidth" = estimativa de internet; "cpu" = o computador.
  const why = await prof.evaluate(async () => {
    const all = [...(await window.__turmaQA.room().localParticipant.getTrackPublication("screen_share").track.sender.getStats()).values()];
    const out = all.find((s) => s.type === "outbound-rtp");
    const pair = all.find((s) => s.type === "candidate-pair" && s.availableOutgoingBitrate);
    return `limite ${out.qualityLimitationReason}, envia ${out.framesPerSecond ?? 0} fps em ${out.frameHeight}p, internet estimada ${((pair?.availableOutgoingBitrate ?? 0) / 1e6).toFixed(1)} Mbps, codifica em ${((1000 * out.totalEncodeTime) / out.framesEncoded).toFixed(0)} ms`;
  });
  console.log(`  tela na saída: ${why}`);
  console.log(`  tela no convidado: ${got.w}x${got.h}, ${got.fps.toFixed(1)} fps (${got.all.join(", ")})${got.redone.length ? `, refeitas por perda de pacotes: ${got.redone.join(", ")}` : ""}`);
  const mine = await prof.locator("[data-turma-screen] > video").evaluate((v) => v.videoHeight);
  check(`quem apresenta vê a tela em ${LINES}p, sem encolher`, mine === LINES, String(mine));
  check("o convidado recebe a tela com movimento fluido, em 1080p ou, se não couber, em 720p", [1080, 720].includes(got.h) && got.fps > 24, JSON.stringify(got));
  const gone = await left;
  check("o aviso sai sozinho em poucos segundos", gone > 5 && gone < 13, `${gone.toFixed(1)} s`);
  check("e fica só o sinal discreto no topo", (await a1.locator("[data-turma-recording]").count()) === 1);
  // Salvamento parcial: adianta o relógio para vencer o prazo de 5 minutos.
  await prof.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 6 * 60_000;
    // A gravação entrega um pedaço a cada 2 s, às vezes 4: a janela precisa pegar um deles.
    setTimeout(() => (Date.now = now), 4500);
  });
  await a1.waitForTimeout(7000);
  const partial = join(OUT, "parcial.bin");
  await saved(partial);
  check("no meio da aula já há vídeo salvo no disco", readFileSync(partial).length > 100_000, `${readFileSync(partial).length} bytes`);
  inspect(partial, "Se o computador desligasse agora", 6);
  await a1.waitForTimeout(9000);
  await prof.screenshot({ path: join(OUT, "gravando.png") });
  await prof.getByRole("button", { name: "Parar de gravar" }).click();
  await prof.getByText("Gravação salva").waitFor({ timeout: 15000 });
  check("o aviso some para os alunos", await a1.locator("[data-turma-recording]").waitFor({ state: "detached", timeout: 8000 }).then(() => true, () => false));
  const name = await prof.evaluate(() => window.__nome);
  const video = join(OUT, name);
  await saved(video);
  inspect(video, `Gravação (${name})`, 20);
  for (const [t, n] of [["0.3", "camera"], ["12", "tela"]]) ffmpeg(["-y", "-ss", t, "-i", video, "-frames:v", "1", join(OUT, `quadro-${n}.png`)]);

  // Navegador sem "salvar como" (Firefox, Safari): sai como download, ao encerrar a aula.
  await prof.evaluate(() => delete window.showSaveFilePicker && (window.showSaveFilePicker = undefined));
  await prof.getByRole("button", { name: "Gravar a reunião no meu computador" }).click();
  await a1.getByText("Esta reunião está sendo gravada").waitFor({ timeout: 10000 });
  await a1.waitForTimeout(6000);
  const dl = prof.waitForEvent("download", { timeout: 20000 });
  await prof.getByRole("button", { name: "Encerrar a reunião" }).click();
  const last = join(OUT, "encerrada.bin");
  await (await dl).saveAs(last);
  inspect(last, "Encerrar a reunião gravando", 4, 1080);
  check("e a aula encerra", await seen(a1.getByText("Reunião encerrada")));
  console.log("  arquivos em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Turma: entrada, mãos, foto e gravação");
