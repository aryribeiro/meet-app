// Mensagens como legendas: quem vê, por quanto tempo, onde ficam, e se saem no vídeo gravado
// (conferido nos quadros do arquivo, com o ffmpeg). SAIDA=pasta guarda telas e quadros.
//   BASE_URL=https://... node scripts/e2e-turma-legendas.mjs
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "legendas-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
});
async function enter(name, hash) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } })).newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  await page.locator("[data-professor] video").first().waitFor({ timeout: 20000 });
  return page;
}
const caption = (page, text) => page.locator("[data-turma-caption]", { hasText: text });
const seen = (loc, ms = 8000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const gone = (loc, ms) => loc.first().waitFor({ state: "detached", timeout: ms }).then(() => true, () => false);
const button = (page, name) => page.getByRole("button", { name, exact: true });
const say = async (page, text) => {
  if (await button(page, "Mostrar mensagens").count()) await button(page, "Mostrar mensagens").click();
  await page.getByLabel("Sua mensagem").fill(text);
  await page.keyboard.press("Enter");
};
const box = (loc) => loc.first().boundingBox();
const apart = (a, b) => a.x + a.width <= b.x + 1 || a.y + a.height <= b.y + 1;

try {
  const [admin, ana, lucas] = await Promise.all([enter("Ary", `#k=${hostToken}&s=${key}`), enter("Ana", `#s=${key}`), enter("Lucas", `#s=${key}`)]);
  await admin.locator('[data-turma-count="3"]').waitFor({ timeout: 15000 });

  console.log("— Quem vê e por quanto tempo —");
  await say(ana, "@admin Boa noite, professor!");
  const first = caption(admin, "Boa noite, professor!");
  check("admin com o chat escondido vê a legenda", await seen(first));
  const t0 = Date.now();
  /** A foto da bolinha: endereço, tamanho aberto e quanto a imagem varia (preta ou lisa = 0). */
  const portrait = (loc) => loc.locator("img").evaluate(async (img) => {
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight });
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let [lo, hi] = [255, 0];
    for (let i = 1; i < d.length; i += 4) [lo, hi] = [Math.min(lo, d[i]), Math.max(hi, d[i])];
    return { src: img.src, side: img.naturalWidth, range: hi - lo };
  });
  check("com o nome e a foto de quem escreveu", (await first.innerText()).includes("Ana") && (await seen(first.locator("img"))));
  const photo = await portrait(first);
  console.log(`  foto: ${photo.side} px, ${photo.src.length} letras no pacote`);
  check("a foto mostra a câmera, nítida para a bolinha", photo.side === 192 && photo.range > 60, JSON.stringify([photo.side, photo.range]));
  await admin.waitForTimeout(700);
  check("é uma foto parada, sem vídeo na legenda", (await first.locator("video").count()) === 0 && (await portrait(first)).src === photo.src);
  const [c, stage] = [await box(first), await box(admin.locator("[data-professor]"))];
  check("fica dentro do palco, no rodapé", c.x >= stage.x && c.y > stage.y + stage.height / 2 && c.y + c.height <= stage.y + stage.height, JSON.stringify([c, stage]));
  const letter = await first.evaluate((el) => Math.max(...[el, ...el.querySelectorAll("*")].filter((n) => n.textContent.trim()).map((n) => parseFloat(getComputedStyle(n).fontSize))));
  const face = await box(first.locator("img"));
  console.log(`  palco ${Math.round(stage.width)}x${Math.round(stage.height)}: letra ${letter.toFixed(1)} px, bolinha ${Math.round(face.height)} px`);
  check("letra e bolinha grandes, na proporção do palco", letter >= stage.height * 0.044 && face.height >= stage.height * 0.11);
  await admin.screenshot({ path: join(OUT, "legenda-pc.png") });
  check("outro convidado não é interrompido pela conversa", (await lucas.locator("[data-turma-caption]").count()) === 0);
  await gone(first, 20000);
  const shown = (Date.now() - t0) / 1000;
  check("e some sozinha, no tempo de ler", shown > 10 && shown < 14, `${shown.toFixed(1)} s`);
  await say(ana, "@admin Posso ligar o microfone?");
  await seen(caption(admin, "Posso ligar"));
  const second = await portrait(caption(admin, "Posso ligar"));
  check("cada mensagem leva uma foto nova", second.src !== photo.src && second.range > 60);
  await ana.evaluate(() => window.__turmaQA.room().localParticipant.getTrackPublication("camera").track.mediaStreamTrack.enabled = false);
  await say(ana, "@admin Fiquei sem câmera.");
  check("sem câmera, a mensagem chega com a inicial do nome", (await seen(caption(admin, "Fiquei sem câmera"))) && (await caption(admin, "Fiquei sem câmera").locator("img, video").count()) === 0);
  await ana.evaluate(() => window.__turmaQA.room().localParticipant.getTrackPublication("camera").track.mediaStreamTrack.enabled = true);
  for (const n of [1, 2, 3]) await say(ana, `@admin Em ordem ${n}`);
  await seen(caption(admin, "Em ordem 3"), 12000);
  await button(admin, "Mostrar mensagens").click();
  const order = (await admin.locator("main").innerText()).match(/Em ordem \d/g) ?? [];
  check("mensagens seguidas chegam na ordem", order.slice(-3).join() === "Em ordem 1,Em ordem 2,Em ordem 3", order.join());
  await button(admin, "Esconder mensagens").click();
  await say(admin, "Boa noite, Ana!");
  check("o convidado vê a legenda do admin", (await seen(caption(lucas, "Boa noite, Ana!"))) && (await caption(lucas, "Boa noite, Ana!").innerText()).includes("Admin:"));
  for (const [name, width, height] of [["em pé", 412, 839], ["deitado", 839, 370]]) {
    await lucas.setViewportSize({ width, height });
    await say(admin, `Lendo no celular ${name}? Se a letra estiver pequena, deite o aparelho.`);
    const mine = caption(lucas, `celular ${name}`);
    await seen(mine);
    await lucas.waitForTimeout(400);
    const [m, s] = [await box(mine), await box(lucas.locator("[data-professor]"))];
    check(`celular ${name}: dentro da imagem do admin`, m.x >= s.x - 1 && m.y >= s.y && m.x + m.width <= s.x + s.width + 1 && m.y + m.height <= s.y + s.height, JSON.stringify([m, s]));
    await lucas.screenshot({ path: join(OUT, `legenda-${width}.png`) });
  }
  await lucas.setViewportSize({ width: 1280, height: 800 });
  await button(admin, "Esconder mensagens").click();
  await admin.waitForTimeout(600);
  check("o que já foi lido com o chat aberto não volta", (await admin.locator("[data-turma-caption]").count()) === 0);

  console.log("— Apresentando e gravando —");
  await admin.evaluate(() => {
    const cv = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 });
    const x = cv.getContext("2d");
    setInterval(() => {
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 1920, 1080);
      x.fillStyle = "#111";
      x.font = "56px sans-serif";
      x.fillText(`Apresentação ${Date.now()}`, 60, 80);
    }, 100);
    window.showSaveFilePicker = async (o) => (await new Promise((r) => setTimeout(r, 1500)), window.__arquivo = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
    return window.__turmaQA.startScreen(cv.captureStream(10));
  });
  await admin.locator("[data-turma-webcam] video").waitFor({ timeout: 15000 });
  await button(admin, "Gravar a reunião no meu computador").click();
  // Enquanto o admin escolhe o arquivo, ninguém foi avisado: isto não pode sair no vídeo.
  await say(lucas, "@admin Escrevi antes do aviso de gravação, e não sabia que seria gravado.");
  check("escrita antes do aviso de gravação", (await seen(caption(admin, "Escrevi antes"))) && (await ana.locator("[data-turma-recording]").count()) === 0);
  check("convidados são avisados de que a mensagem entra", await seen(ana.getByText("Se você escrever ao @admin, entram também a mensagem")));
  const start = Date.now();
  await admin.waitForTimeout(2500);
  const at = () => (Date.now() - start) / 1000;
  await say(lucas, "@admin Esse slide vai ficar disponível depois da aula? Queria mostrar para a minha equipe, que não conseguiu entrar hoje.");
  await seen(caption(admin, "Esse slide"));
  const asked = at();
  await admin.screenshot({ path: join(OUT, "legenda-apresentando.png") });
  check("apresentando, não cobre a webcam", apart(await box(caption(admin, "Esse slide")), await box(admin.locator("[data-turma-webcam] [data-turma-tile]"))));
  await caption(admin, "Esse slide").click();
  check("clicar abre o chat com o cursor no campo", await admin.getByLabel("Sua mensagem").evaluate((el) => el === document.activeElement));
  await say(admin, "Vai sim, mando o link.");
  await admin.waitForTimeout(1500);
  const answered = at();
  // A pergunta longa fica quase 20 s.
  await admin.waitForTimeout(20000);
  const quiet = at();
  await admin.waitForTimeout(1500);
  await button(admin, "Parar de gravar").click();
  await admin.getByText("Gravação salva").waitFor({ timeout: 15000 });
  const b64 = await admin.evaluate(async () => {
    const f = await window.__arquivo.getFile();
    return new Promise((r) => {
      const rd = new FileReader();
      rd.onload = () => r(rd.result.split(",")[1] ?? "");
      rd.readAsDataURL(f);
    });
  });
  const video = join(OUT, "legendas.webm");
  writeFileSync(video, Buffer.from(b64, "base64"));
  /** Brilho médio do canto onde a legenda mais nova fica: a tela apresentada ali é branca. */
  const bright = (second, name) => {
    spawnSync("ffmpeg", ["-y", "-i", video, "-ss", String(second), "-frames:v", "1", join(OUT, `video-${name}.png`)]);
    const raw = spawnSync("ffmpeg", ["-v", "error", "-i", join(OUT, `video-${name}.png`), "-vf", "crop=60:12:30:1040,format=gray", "-f", "rawvideo", "-"]).stdout;
    return raw.reduce((s, v) => s + v, 0) / (raw.length || 1);
  };
  const [before, during, reply, after] = [bright(1, "antes"), bright(asked + 0.8, "pergunta"), bright(answered, "resposta"), bright(quiet, "depois")];
  console.log(`  brilho no rodapé do vídeo: antes ${before.toFixed(0)}, pergunta ${during.toFixed(0)}, resposta ${reply.toFixed(0)}, depois ${after.toFixed(0)}`);
  /** Cor média de um quadradinho do quadro da pergunta. */
  const color = (x, y) => [...spawnSync("ffmpeg", ["-v", "error", "-i", join(OUT, "video-pergunta.png"), "-vf", `crop=8:8:${x}:${y},scale=1:1:flags=area,format=rgb24`, "-f", "rawvideo", "-"]).stdout];
  const [middle, corner, old] = [color(1784, 944), color(1682, 842), color(1530, 940)];
  check("no vídeo, a câmera do admin é um círculo no canto", Math.min(...middle) < 120 && Math.min(...corner) > 200 && Math.min(...old) > 230, JSON.stringify([middle, corner, old]));
  check("o que foi escrito antes do aviso não sai no vídeo", before > 230);
  check("o vídeo mostra a pergunta do convidado", during < 140);
  // A câmera de mentira é verde, e a bolinha fica na coluna de 80 px. O corte acaba antes da resposta do admin.
  const strip = spawnSync("ffmpeg", ["-v", "error", "-i", join(OUT, "video-pergunta.png"), "-vf", "crop=2:290:80:640,format=rgb24", "-f", "rawvideo", "-"]).stdout;
  let green = 0;
  for (let i = 0; i < strip.length; i += 6) if (strip[i + 1] > strip[i] + 40 && strip[i + 1] > strip[i + 2] + 40) green++;
  check("com a foto dele na bolinha", green > 20, `${green} linhas verdes`);
  check("e a resposta do admin, mesmo com o chat dele aberto", reply < 140);
  check("e fica limpo depois", after > 230);

  console.log("— Arquivo —");
  await button(admin, "Esconder mensagens").click();
  await ana.getByLabel("Sua mensagem").fill("@admin");
  await ana.locator("[data-chat-file]").setInputFiles({ name: "relatorio.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 teste") });
  check("arquivo passa com o nome e a foto", (await seen(caption(admin, "📎 relatorio.pdf"))) && (await portrait(caption(admin, "📎 relatorio.pdf"))).range > 60);
  console.log("  arquivos em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Mensagens como legendas");
