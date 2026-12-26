// Foto escolhida antes de entrar, no grupo: quando aparece, para quem, quando sai, e por
// quanto tempo o navegador a guarda. SAIDA=pasta guarda as telas.
//   BASE_URL=https://... node scripts/e2e-turma-foto.mjs
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "foto-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
});
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const gone = (loc, ms = 10000) => loc.first().waitFor({ state: "detached", timeout: ms }).then(() => true, () => false);

async function open(hash) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } })).newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").waitFor();
  return page;
}
/** Um PNG de uma cor só, 900x600, escolhido no campo de foto. */
async function choose(page, color) {
  const b64 = await page.evaluate((c) => {
    const cv = Object.assign(document.createElement("canvas"), { width: 900, height: 600 });
    const x = cv.getContext("2d");
    x.fillStyle = c;
    x.fillRect(0, 0, 900, 600);
    return cv.toDataURL("image/png").split(",")[1];
  }, color);
  await page.locator('input[type="file"]').setInputFiles({ name: "eu.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") });
  await page.getByRole("button", { name: "Remover foto" }).waitFor();
}
async function enter(page, name) {
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  return page;
}
const tile = (page, name) => page.locator("[data-turma-tile]", { hasText: name });
const face = (page, name) => tile(page, name).locator("[data-turma-face] img");
const color = (loc) =>
  loc.first().evaluate(async (img) => {
    await img.decode();
    const x = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    x.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
    return r > 180 && g < 80 && b < 80 ? "vermelha" : b > 180 && r < 80 && g < 80 ? "azul" : `${r},${g},${b}`;
  });
const camera = (page, on) => page.evaluate((v) => window.__turmaQA.room().localParticipant.setCameraEnabled(v), on);

try {
  const [admin, ana, lucas] = await Promise.all([open(`#k=${hostToken}&s=${key}`), open(`#s=${key}`), open(`#s=${key}`)]);
  await Promise.all([choose(admin, "#0000ff"), choose(ana, "#ff0000")]);
  await Promise.all([enter(admin, "Ary"), enter(ana, "Ana"), enter(lucas, "Lucas")]);
  await Promise.all([admin, ana, lucas].map((p) => p.locator('[data-turma-count="3"]').waitFor({ timeout: 15000 })));
  await tile(admin, "Ana").locator("video").waitFor({ timeout: 20000 });
  await admin.waitForTimeout(5000);
  check("com a câmera funcionando, ninguém vira foto", (await Promise.all([admin, ana, lucas].map((p) => p.locator("[data-turma-face]").count()))).every((n) => n === 0));

  console.log("— Câmera desligada —");
  await camera(ana, false);
  check("a foto aparece para o admin", (await seen(face(admin, "Ana"))) && (await color(face(admin, "Ana"))) === "vermelha");
  check("e para o outro convidado", (await seen(face(lucas, "Ana"))) && (await color(face(lucas, "Ana"))) === "vermelha");
  check("e para ela mesma", (await seen(face(ana, "Ana"))) && (await color(face(ana, "Ana"))) === "vermelha");
  await admin.screenshot({ path: join(OUT, "foto-miniatura.png") });
  await ana.getByRole("button", { name: "Mostrar mensagens" }).click();
  await ana.getByLabel("Sua mensagem").fill("@admin Minha câmera caiu.");
  await ana.keyboard.press("Enter");
  const caption = admin.locator("[data-turma-caption]", { hasText: "Minha câmera caiu" });
  check("a legenda usa a mesma foto", (await seen(caption.locator("img"))) && (await color(caption.locator("img"))) === "vermelha");
  const bia = await open(`#s=${key}`);
  await choose(bia, "#0000ff");
  const late = await enter(bia, "Bia");
  check("quem chega depois também vê", (await seen(face(late, "Ana"), 15000)) && (await color(face(late, "Ana"))) === "vermelha");
  await tile(admin, "Bia").locator("video").waitFor({ timeout: 20000 });
  await late.waitForTimeout(1500);
  await camera(late, false);
  check("e quem já estava vê a foto de quem chegou", (await seen(face(admin, "Bia"))) && (await color(face(admin, "Bia"))) === "azul");
  await camera(ana, true);
  check("a câmera voltou, a foto sai", await gone(face(admin, "Ana")));

  console.log("— Imagem congelada —");
  // Corta a imagem sem avisar ninguém, como numa queda: `pauseUpstream` diria ao servidor que a câmera foi desligada.
  const flow = (page, on) =>
    page.evaluate((v) => {
      const t = window.__turmaQA.room().localParticipant.getTrackPublication("camera").track;
      return t.sender.replaceTrack(v ? t.mediaStreamTrack : null);
    }, on);
  await flow(admin, false);
  const paused = Date.now();
  check("o vídeo do admin parou: entra a foto, no palco", (await seen(face(lucas, "Ary"), 12000)) && (await color(face(lucas, "Ary"))) === "azul");
  console.log(`  em ${((Date.now() - paused) / 1000).toFixed(1)} s`);
  check("com o vídeo ainda aberto por baixo, para poder voltar", (await tile(lucas, "Ary").locator("video").count()) === 1);
  await lucas.screenshot({ path: join(OUT, "foto-palco.png") });
  await flow(admin, true);
  check("voltou a andar: o vídeo volta sozinho", await gone(face(lucas, "Ary"), 15000));
  await flow(lucas, false);
  await admin.waitForTimeout(5000);
  check("sem foto escolhida, fica como antes", (await tile(admin, "Lucas").locator("[data-turma-face]").count()) === 0 && (await tile(admin, "Lucas").locator("video").count()) === 1);
  await flow(lucas, true);

  console.log("— Foto que não passa —");
  const forged = (seal, side) =>
    lucas.evaluate(async ([name, px]) => {
      const cv = Object.assign(document.createElement("canvas"), { width: px, height: px });
      cv.getContext("2d").fillRect(0, 0, px, px);
      const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.5));
      const digest = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await window.__turmaQA.room().localParticipant.sendFile(new File([blob], name ?? (await digest("x")), { type: "image/jpeg" }), { topic: "perfil" });
    }, [seal, side]);
  await forged(null, 100);
  await camera(lucas, false);
  await admin.waitForTimeout(3000);
  check("foto sem o selo da reunião é ignorada", (await tile(admin, "Lucas").locator("[data-turma-face]").count()) === 0);

  console.log("— Guardada no navegador —");
  const again = async () => {
    await ana.reload();
    await ana.getByPlaceholder("Como os outros vão te ver").waitFor();
    await ana.waitForTimeout(500);
    return ana.getByRole("button", { name: "Remover foto" }).count();
  };
  check("ao voltar, a foto já está escolhida", (await again()) === 1);
  await enter(ana, "Ana");
  await tile(admin, "Ana").locator("video").waitFor({ timeout: 20000 });
  await ana.waitForTimeout(1500);
  await camera(ana, false);
  check("e vale sem escolher de novo", (await seen(face(admin, "Ana"), 15000)) && (await color(face(admin, "Ana"))) === "vermelha");
  await again();
  await choose(ana, "#0000ff");
  await ana.waitForTimeout(300);
  await again();
  check("uma foto nova substitui a guardada", (await color(ana.locator('label img'))) === "azul");
  const age = (days) =>
    ana.evaluate((d) => {
      const s = JSON.parse(localStorage.getItem("meet-foto"));
      localStorage.setItem("meet-foto", JSON.stringify({ ...s, at: Date.now() - d * 86400000 }));
    }, days);
  await age(29);
  check("com 29 dias, ainda vale", (await again()) === 1);
  await age(31);
  check("com 31 dias, é apagada", (await again()) === 0 && (await ana.evaluate(() => localStorage.getItem("meet-foto"))) === null);
  await choose(ana, "#ff0000");
  await ana.waitForTimeout(300);
  await ana.getByRole("button", { name: "Remover foto" }).click();
  check("Remover apaga do navegador", (await again()) === 0 && (await ana.evaluate(() => localStorage.getItem("meet-foto"))) === null);
  console.log("  telas em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Foto de perfil no grupo");
