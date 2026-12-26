// Modo turma de verdade: professor e alunos em navegadores, mídia pelo LiveKit próprio.
// Prova o que chega (não o que a tela diz) e tenta furar as regras como um aluno faria.
//
//   BASE_URL=https://... node scripts/e2e-turma.mjs     ALUNOS=3 (padrão)
//   FOTO=prefixo  salva a tela do professor e a do aluno
import { createHash, randomBytes } from "node:crypto";
import { AccessToken } from "livekit-server-sdk";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const ALUNOS = Number(process.env.ALUNOS ?? 3);
const browser = await chromium.launch({
  channel: process.env.CANAL || undefined,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=20", "--autoplay-policy=no-user-gesture-required"],
});
await api("/api/rooms/acorda"); // o app cria as tabelas na primeira visita
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");

async function enter(name, hash, prepare) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } })).newPage();
  await prepare?.(page);
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 30000 });
  // No teste local o servidor de mídia avisa o site publicado, não este PC: o roteiro avisa por ele.
  if (process.env.LIVEKIT_SECRET && BASE.includes("localhost")) {
    const me = await page.evaluate(() => {
      const p = window.__turmaQA.room().localParticipant;
      return { identity: p.identity, sources: p.permissions?.canPublishSources ?? [] };
    });
    await notify(me);
  }
  return page;
}

/** Entra de novo pelo mesmo navegador. Devolve a página, já depois do botão. */
async function reload(page, name) {
  await page.goto("about:blank");
  await page.goto(`${BASE}/sala/${roomId}#s=${key}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
}

/** O aviso de entrada que o servidor de mídia manda, assinado como ele assina. */
async function notify({ identity, sources }, secret = process.env.LIVEKIT_SECRET) {
  const body = JSON.stringify({ event: "participant_joined", room: { name: roomId }, participant: { identity, permission: { canPublishSources: sources } } });
  const at = new AccessToken("meetapp", secret, { ttl: "1m" });
  at.sha256 = createHash("sha256").update(body).digest("base64");
  const res = await fetch(`${BASE}/api/turma/aviso`, { method: "POST", headers: { authorization: await at.toJwt() }, body });
  return res.status;
}

/** O que chega de cada pessoa em 3 s: quadros abertos, linhas e som. */
const received = (page) =>
  page.evaluate(async () => {
    const room = window.__turmaQA.room();
    const read = async () => {
      const out = {};
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) {
          if (!pub.track?.receiver) continue;
          for (const s of (await pub.track.receiver.getStats()).values()) {
            if (s.type === "inbound-rtp") {
              out[`${p.name}/${pub.source}`] = { frames: s.framesDecoded ?? 0, lines: s.frameHeight ?? 0, bytes: s.bytesReceived, energy: s.totalAudioEnergy ?? 0 };
            }
          }
        }
      }
      return out;
    };
    const a = await read();
    await new Promise((r) => setTimeout(r, 3000));
    const b = await read();
    return Object.fromEntries(
      Object.entries(b).map(([k, v]) => [k, {
        fps: Math.round((v.frames - (a[k]?.frames ?? 0)) / 3),
        lines: v.lines,
        kbps: Math.round(((v.bytes - (a[k]?.bytes ?? 0)) * 8) / 3000),
        sound: v.energy > (a[k]?.energy ?? 0),
      }]),
    );
  });
/** Camadas que a câmera está mandando. */
const sentBy = (page) =>
  page.evaluate(async () => {
    const pub = window.__turmaQA.room().localParticipant.getTrackPublication("camera");
    const all = [...(await pub.track.sender.getStats()).values()].filter((s) => s.type === "outbound-rtp");
    return all.map((s) => ({ rid: s.rid, lines: s.frameHeight, fps: s.framesPerSecond, active: s.active, alvo: s.targetBitrate, limite: s.qualityLimitationReason }));
  });
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
};
/** Tenta publicar por fora da tela, como faria um aluno mexendo no navegador. */
const force = (page, source) =>
  page.evaluate(async (src) => {
    const room = window.__turmaQA.room();
    const canvas = document.createElement("canvas");
    canvas.getContext("2d");
    const track = src === "microphone" ? new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0] : canvas.captureStream(5).getVideoTracks()[0];
    return Promise.race([
      room.localParticipant.publishTrack(track, { source: src }).then(() => "entrou", () => "recusado"),
      new Promise((r) => setTimeout(() => r("recusado (sem resposta)"), 12000)),
    ]);
  }, source);
const micOf = (page, name) =>
  page.evaluate((n) => [...window.__turmaQA.room().remoteParticipants.values()].some((p) => p.name === n && p.isMicrophoneEnabled), name);

try {
  console.log("— Portas —");
  const T = `/api/rooms/${roomId}/turma`;
  check("a sala se apresenta como turma", (await api(`/api/rooms/${roomId}`)).data?.turma === true);
  check("ninguém entra nela como conversa a dois", (await api(`/api/rooms/${roomId}/join`, { method: "POST", body: {} })).status === 409);
  check("token errado não vira professor", (await api(T, { method: "POST", body: { name: "X", token: "0".repeat(64) } })).status === 401);
  check("sem token de professor não há moderação", (await api(`${T}/controle`, { method: "POST", body: { acao: "travar" } })).status === 401);
  const duo = await createRoomViaDb();
  check("conversa a dois não abre como turma", (await api(`/api/rooms/${duo.roomId}/turma`, { method: "POST", body: { name: "X" } })).status === 404);
  await api(`/api/rooms/${duo.roomId}/end`, { method: "POST", body: { token: duo.hostToken } });
  const locked = await createRoomViaDb("segredo1", { turma: true });
  const withPass = (password) => api(`/api/rooms/${locked.roomId}/turma`, { method: "POST", body: { name: "X", password, aparelho: "0".repeat(32) } });
  check("turma com senha: errada não entra, certa entra", (await withPass("errada")).status === 401 && (await withPass("segredo1")).status === 200);
  await api(`/api/rooms/${locked.roomId}/end`, { method: "POST", body: { token: locked.hostToken } });

  check("aviso com assinatura falsa é recusado", (await notify({ identity: "aluno-x", sources: [] }, "0".repeat(64))) === 401);

  console.log("— Aula —");
  const prof = await enter("Professora", `#k=${hostToken}&s=${key}`);
  const students = [];
  for (let i = 1; i <= ALUNOS; i++) students.push(await enter(`Aluno ${i}`, `#s=${key}`));
  const [a1, a2] = students;
  await prof.locator(`[data-turma-count="${ALUNOS + 1}"]`).waitFor({ timeout: 15000 });
  check(`professora vê ${ALUNOS} alunos`, true);
  // A camada de 720p só sai quando alguém a pede, e sobe conforme a rede mostra folga.
  const t0 = Date.now();
  let atA1;
  const hd = await until(async () => {
    atA1 = await received(a1);
    return atA1["Professora/camera"]?.lines === 720 && atA1["Professora/camera"].fps >= 12;
  }, 30000);
  console.log(`  no aluno 1 após ${Math.round((Date.now() - t0) / 1000)} s:`, JSON.stringify(atA1));
  if (!hd) console.log("  a professora envia:", JSON.stringify(await sentBy(prof)));
  check("aluno recebe a professora em 720p, com voz", hd && atA1["Professora/microphone"]?.sound);
  const atProf = await received(prof);
  const thumbs = Object.entries(atProf).filter(([k]) => /^Aluno.*camera/.test(k));
  check("miniaturas chegam na camada pequena (180p)", thumbs.length === ALUNOS && thumbs.every(([, v]) => v.lines === 180 && v.fps >= 8), JSON.stringify(atProf));
  check("alunos entram calados", !Object.keys(atProf).some((k) => /^Aluno.*microphone/.test(k)));

  console.log("— Chave —");
  const spy = await enter("Intruso", `#s=${randomBytes(32).toString("hex")}`);
  await spy.waitForTimeout(4000);
  const atSpy = await received(spy);
  console.log("  no intruso:", JSON.stringify(atSpy));
  check("com a chave errada chegam dados, mas nenhum quadro abre", (atSpy["Professora/camera"]?.kbps ?? 0) > 20 && Object.values(atSpy).every((v) => v.fps <= 0 && !v.sound), JSON.stringify(atSpy));
  await prof.getByRole("button", { name: "Tirar Intruso da reunião" }).click({ force: true });
  check("professora tira da aula", await spy.getByText("O admin tirou você desta reunião").waitFor({ timeout: 10000 }).then(() => true, () => false));
  await reload(spy, "Outro nome");
  check("quem foi tirado não volta recarregando a página", await spy.getByText("O admin tirou você desta reunião").waitFor({ timeout: 10000 }).then(() => true, () => false));

  console.log("— Microfones —");
  await a1.getByRole("button", { name: "Abrir meu microfone" }).click();
  check("aluno abre o microfone e a professora ouve", await until(async () => (await received(prof))["Aluno 1/microphone"]?.sound));
  await prof.getByRole("button", { name: "Mutar todos" }).click();
  check("mutar todos corta quem falava", await until(async () => !(await micOf(prof, "Aluno 1"))));
  await a1.locator("[data-turma-locked]").waitFor({ timeout: 10000 });
  check("o botão do aluno fica travado", await until(() => a1.getByRole("button", { name: "O admin desligou os microfones" }).isDisabled()));
  const forcedMic = await force(a1, "microphone");
  await prof.waitForTimeout(1500);
  check(`aluno força o microfone por fora da tela: ${forcedMic}`, !(await micOf(prof, "Aluno 1")) && forcedMic !== "entrou");
  // Voz com rótulo de câmera, para furar a trava.
  const disguised = await a1.evaluate(async () => {
    const room = window.__turmaQA.room();
    const ctx = new AudioContext();
    const out = ctx.createMediaStreamDestination();
    const tone = ctx.createOscillator();
    tone.connect(out);
    tone.start();
    return Promise.race([
      room.localParticipant.publishTrack(out.stream.getAudioTracks()[0], { source: "camera", name: "disfarce" }).then(() => "entrou", () => "recusado"),
      new Promise((r) => setTimeout(() => r("sem resposta"), 10000)),
    ]);
  });
  await prof.waitForTimeout(3000);
  const playing = await prof.evaluate(() => {
    const p = [...window.__turmaQA.room().remoteParticipants.values()].find((x) => x.name === "Aluno 1");
    const fake = [...p.trackPublications.values()].filter((t) => t.kind === "audio" && t.source !== "microphone");
    return { publicadas: fake.length, tocando: fake.filter((t) => t.track).length };
  });
  check(`voz disfarçada de câmera não chega a ninguém (${disguised}, ${playing.publicadas} publicada)`, playing.tocando === 0 && (disguised !== "entrou" || playing.publicadas > 0), JSON.stringify(playing));
  await a1.evaluate(async () => {
    const me = window.__turmaQA.room().localParticipant;
    for (const p of me.trackPublications.values()) if (p.trackName === "disfarce" && p.track) await me.unpublishTrack(p.track);
  });
  await a2.getByRole("button", { name: "Levantar a mão" }).click();
  await prof.locator('section[aria-label="Convidados"] [data-turma-tile]', { hasText: "✋" }).waitFor({ timeout: 8000 });
  const first = await prof.locator('section[aria-label="Convidados"] [data-turma-tile]').first().innerText();
  check("mão levantada aparece primeiro para a professora", first.includes("Aluno 2"), first);
  await prof.getByRole("button", { name: "Liberar o microfone de Aluno 2" }).click({ force: true });
  await a2.locator('button[aria-label="Abrir meu microfone"]:enabled').click({ timeout: 10000 });
  check("só o aluno liberado fala", (await until(() => micOf(prof, "Aluno 2"))) && !(await micOf(prof, "Aluno 1")));
  const late = await enter("Atrasado", `#s=${key}`);
  check("quem chega depois também entra travado", await late.getByRole("button", { name: "O admin desligou os microfones" }).isDisabled());
  await late.getByRole("button", { name: "Sair da reunião" }).click();
  await prof.getByRole("button", { name: "Liberar microfones" }).click();
  await a1.locator('button[aria-label="Abrir meu microfone"]:enabled').click({ timeout: 10000 });
  check("liberou: o aluno volta a falar", await until(async () => (await received(prof))["Aluno 1/microphone"]?.sound));

  const mute = prof.getByRole("button", { name: "Mutar Aluno 2" });
  await prof.mouse.move(5, 5);
  check("o Mutar da miniatura fica à vista, sem passar o mouse", (await mute.innerText()) === "Mutar" && (await mute.evaluate((b) => getComputedStyle(b.parentElement).opacity)) === "1");
  if (process.env.FOTO) await prof.screenshot({ path: `${process.env.FOTO}-mutar.png` });
  await mute.click();
  check("cala só quem faz ruído; o outro segue falando", (await until(async () => !(await micOf(prof, "Aluno 2")))) && (await received(prof))["Aluno 1/microphone"]?.sound);
  check("e a pessoa é avisada", await a2.getByText("O admin desligou o seu microfone.").waitFor({ timeout: 8000 }).then(() => true, () => false));
  if (process.env.FOTO) await prof.screenshot({ path: `${process.env.FOTO}-liberar.png` });
  await reload(a2, "Aluno 2");
  await a2.locator('main[data-turma-state="connected"]').waitFor({ timeout: 30000 });
  check("quem teve o microfone cortado continua sem ele ao recarregar", await a2.getByRole("button", { name: "O admin desligou o seu microfone" }).isDisabled());
  check("recarregar não duplica o aluno", await prof.locator(`[data-turma-count="${ALUNOS + 1}"]`).waitFor({ timeout: 15000 }).then(() => true, () => false));
  // Pega a entrada com o microfone livre, espera o professor travar e só então entra com ela.
  let release;
  const lockedNow = new Promise((r) => (release = r));
  let got;
  const issued = new Promise((r) => (got = r));
  const oldPass = enter("Entrada antiga", `#s=${key}`, (page) =>
    page.route("**/turma", async (route) => {
      const res = await route.fetch();
      got();
      await lockedNow;
      await route.fulfill({ response: res });
    }),
  );
  await issued;
  await prof.getByRole("button", { name: "Mutar todos" }).click();
  await prof.getByRole("button", { name: "Liberar microfones" }).waitFor({ timeout: 10000 });
  release();
  const stale = await oldPass;
  check("entrada emitida antes da trava perde o microfone", await until(() => stale.evaluate(() => !window.__turmaQA.room().localParticipant.permissions.canPublishSources.includes(2)), 10000));
  await stale.getByRole("button", { name: "Sair da reunião" }).click();
  await prof.getByRole("button", { name: "Liberar microfones" }).click();

  console.log("— Tela, mensagens e fim —");
  const forcedScreen = await force(a1, "screen_share");
  check(`aluno força a apresentação de tela: ${forcedScreen}`, forcedScreen !== "entrou" && (await prof.locator("[data-turma-screen]").count()) === 0);
  await prof.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1920;
    c.height = 1080;
    const x = c.getContext("2d");
    let n = 0;
    setInterval(() => {
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 1920, 1080);
      x.fillStyle = "#111";
      x.font = "28px sans-serif";
      for (let l = 0; l < 34; l++) x.fillText(`Linha ${l + (n >> 4)} da aula: letras pequenas precisam continuar legíveis para a turma inteira.`, 40, 40 + l * 31);
      n++;
    }, 66);
    return window.__turmaQA.startScreen(c.captureStream(15));
  });
  await a1.locator("[data-turma-screen] > video").waitFor({ timeout: 15000 });
  // O primeiro quadro em 1080p é pesado para o limite de 1,5 Mbps: a tela engasga e depois firma.
  const t1 = Date.now();
  let screen;
  const steady = await until(async () => {
    screen = (await received(a1))["Professora/screen_share"];
    return screen?.lines === 1080 && screen.fps >= 12;
  }, 15000);
  check(`tela firma em 1080p em ${Math.round((Date.now() - t1) / 1000)} s (${screen?.fps} fps, ${screen?.kbps} kbps)`, steady, JSON.stringify(screen));
  await a1.getByRole("button", { name: "Mostrar mensagens" }).click();
  await a1.getByLabel("Sua mensagem").fill("Boa tarde, turma!");
  await a1.getByRole("button", { name: "Enviar", exact: true }).click();
  await a2.getByRole("button", { name: "Mostrar mensagens" }).click();
  check("mensagem chega com o nome de quem escreveu", await a2.locator("[data-turma-msg]", { hasText: "Aluno 1: Boa tarde, turma!" }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  await prof.getByRole("button", { name: "Mostrar mensagens" }).click();
  await prof.getByLabel("Sua mensagem").fill("Bem-vindos!");
  await prof.getByRole("button", { name: "Enviar", exact: true }).click();
  await a1.locator("[data-turma-msg]", { hasText: "Bem-vindos!" }).waitFor({ timeout: 8000 });
  check("só a mensagem da professora tem o selo", (await a1.locator("[data-turma-msg] [data-admin-tag]").count()) === 1 && (await a2.locator("[data-turma-msg] [data-admin-tag]").count()) === 1);
  if (process.env.FOTO) {
    await prof.screenshot({ path: `${process.env.FOTO}-professor.png`, fullPage: true });
    await a1.screenshot({ path: `${process.env.FOTO}-aluno.png`, fullPage: true });
    await a2.setViewportSize({ width: 390, height: 844 });
    await a2.waitForTimeout(1500);
    await a2.screenshot({ path: `${process.env.FOTO}-celular.png`, fullPage: true });
  }
  // Tela esquecida deixaria o navegador avisando que ela continua compartilhada.
  const hold = () => prof.evaluate(() => {
    window.__telas = [window.__turmaQA.room().localParticipant.getTrackPublication("screen_share").track.mediaStreamTrack];
    return window.__telas.every((t) => t.readyState === "live");
  });
  const released = () => until(() => prof.evaluate(() => window.__telas.every((t) => t.readyState === "ended")), 5000);
  await hold();
  await prof.getByRole("button", { name: "Parar de apresentar" }).click();
  check("parar de apresentar solta a tela", await released());
  check("e ela some para os convidados", await a1.locator("[data-turma-screen]").waitFor({ state: "detached", timeout: 8000 }).then(() => true, () => false));
  await prof.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1280, height: 720 });
    setInterval(() => c.getContext("2d").fillRect(Math.random() * 1280, 0, 9, 720), 100);
    return window.__turmaQA.startScreen(c.captureStream(10));
  });
  await prof.locator("[data-turma-screen] > video").waitFor({ timeout: 8000 });
  await hold();
  await prof.getByRole("button", { name: "Encerrar a reunião" }).click();
  check("encerrar também solta a tela", await released(), await prof.evaluate(() => window.__telas.map((t) => t.readyState).join(" / ")));
  const ended = await Promise.all(students.map((s) => s.getByText("Reunião encerrada").waitFor({ timeout: 10000 }).then(() => true, () => false)));
  check("encerrar tira todo mundo", ended.every(Boolean), JSON.stringify(await Promise.all(students.map((s) => s.locator("body").innerText({ timeout: 3000 }).then((t) => t.slice(0, 160))))));
  check("o link deixa de funcionar", (await api(`/api/rooms/${roomId}`)).status === 404);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Turma");
