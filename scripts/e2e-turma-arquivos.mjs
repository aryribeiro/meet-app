// Arquivos nas mensagens do grupo: colar com Ctrl+V, anexar, receber, recusar, e a imagem
// seguir fluindo durante um envio grande. FOTO=caminho guarda as telas.
//   BASE_URL=https://... node scripts/e2e-turma-arquivos.mjs
import { createHash, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=20", "--autoplay-policy=no-user-gesture-required"],
});
const sha = (b) => createHash("sha256").update(b).digest("hex");
async function enter(name, hash) {
  const context = await browser.newContext({ permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"], viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  await page.getByRole("button", { name: "Mostrar mensagens" }).click();
  return page;
}
/** Colagem de arquivo do computador: o navegador de teste não tem o Explorer para copiar. */
const paste = (page, name, type, bytes, text = "") =>
  page.evaluate(([name, type, b64, text]) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
    if (text) data.setData("text/plain", text);
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, [name, type, bytes.toString("base64"), text]);
const link = (page, name) => page.locator(`[data-turma-msg] a[download="${name}"]`);
const bytesOf = async (page, name) => {
  const b64 = await link(page, name).evaluate(async (a) => {
    const b = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
    let s = "";
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    return btoa(s);
  });
  return Buffer.from(b64, "base64");
};
const arrives = (page, name, timeout = 15000) => link(page, name).waitFor({ timeout }).then(() => true, () => false);

try {
  const [admin, ana, bia] = await Promise.all([
    enter("Ary", `#k=${hostToken}&s=${key}`),
    enter("Ana", `#s=${key}`),
    enter("Bia", `#s=${key}`),
  ]);
  const waiting = (page) => page.locator("[data-chat-waiting]");

  // Print: a imagem vai para a área de transferência de verdade, e o Ctrl+V é do teclado.
  await admin.evaluate(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 800, height: 450 });
    const x = c.getContext("2d");
    x.fillStyle = "#1d4ed8";
    x.fillRect(0, 0, 800, 450);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    document.activeElement?.blur();
  });
  await admin.keyboard.press("Control+V");
  check("Ctrl+V de um print, mesmo com o cursor fora do campo", await waiting(admin).waitFor({ timeout: 5000 }).then(() => true, () => false));
  if (process.env.FOTO) await admin.screenshot({ path: `${process.env.FOTO}-colado.png`, fullPage: true });
  await ana.waitForTimeout(1000);
  check("nada sai antes do Enter", (await ana.locator("[data-turma-msg]").count()) === 0);
  await admin.keyboard.press("Enter");
  const print = ana.locator('[data-turma-msg] a[download^="imagem-"]');
  await print.waitFor({ timeout: 15000 });
  const name = await print.getAttribute("download");
  check("o print chega com nome e hora", /^imagem-\d\dh\d\dm\d\d\.png$/.test(name), name);
  check("e abre como PNG", (await bytesOf(ana, name)).subarray(0, 4).toString("hex") === "89504e47");
  check("a segunda convidada também recebe", await arrives(bia, name));

  const pdf = randomBytes(300 * 1024);
  await paste(ana, "apostila final.pdf", "application/pdf", pdf);
  await ana.getByLabel("Sua mensagem").fill("@admin Segue a apostila");
  await ana.getByLabel("Sua mensagem").press("Enter");
  check("convidada cola um PDF e ele chega idêntico ao admin", (await arrives(admin, "apostila final.pdf")) && sha(await bytesOf(admin, "apostila final.pdf")) === sha(pdf));
  check("a mensagem escrita junto também vai", await admin.locator("[data-turma-msg]", { hasText: "Segue a apostila" }).waitFor({ timeout: 5000 }).then(() => true, () => false));

  await paste(ana, "engano.pdf", "application/pdf", Buffer.from("x"));
  await ana.getByRole("button", { name: "Tirar engano.pdf" }).click();
  check("dá para desistir do que foi colado", (await waiting(ana).count()) === 0);
  await paste(ana, "image.png", "image/png", Buffer.from("x"), "texto copiado do Word");
  check("texto do Word não vira imagem", (await waiting(ana).count()) === 0);
  await ana.evaluate(() => navigator.clipboard.writeText("só texto"));
  await ana.getByLabel("Sua mensagem").click();
  await ana.keyboard.press("Control+V");
  check("Ctrl+V de texto continua normal", (await ana.getByLabel("Sua mensagem").inputValue()) === "só texto");
  await ana.getByLabel("Sua mensagem").fill("");
  await paste(ana, "programa.exe", "application/octet-stream", Buffer.from("x"));
  check("programa é recusado com aviso", (await waiting(ana).count()) === 0 && (await ana.getByText("programa.exe: Esse tipo de arquivo não é aceito").count()) === 1);

  // Quem pula a conferência da página não passa pela de quem recebe.
  const seal = createHash("sha256").update(`meet-app:selo:${key}`).digest("hex");
  await ana.evaluate(async (selo) => {
    const me = window.__turmaQA.room().localParticipant;
    const send = async (name, totalSize, real) => {
      const w = await me.streamBytes({ topic: "arquivo", name, totalSize, attributes: { selo, admin: "1" } });
      await w.write(new Uint8Array(real));
      await w.close();
    };
    await send("malware.exe", 100, 100);
    await send("pela-metade.zip", 1000, 100);
    await send("sentinela.zip", 100, 100);
  }, seal);
  check("programa mandado por fora da página não aparece", (await arrives(admin, "sentinela.zip")) && (await admin.getByText("malware.exe").count()) === 0);
  check("arquivo incompleto aparece como falho, sem Baixar", (await admin.locator('[data-chat-file-status="failed"]', { hasText: "pela-metade.zip" }).count()) === 1 && (await link(admin, "pela-metade.zip").count()) === 0);

  // Sem a chave do link: a biblioteca entrega, a página tem de jogar fora. E o mesmo
  // identificador duas vezes não pode trocar um arquivo já recebido por outro.
  await ana.evaluate(async (selo) => {
    const room = window.__turmaQA.room();
    const me = room.localParticipant;
    const send = async (name, streamId, attributes) => {
      const w = await me.streamBytes({ topic: "arquivo", name, totalSize: 10, streamId, attributes });
      await w.write(new Uint8Array(10));
      await w.close();
    };
    const manager = room.engine.e2eeManager;
    room.engine.e2eeManager = undefined;
    await send("sem-cifra.zip", undefined, { admin: "1" });
    await me.publishData(new TextEncoder().encode(JSON.stringify({ id: "x1", text: "@admin mensagem sem cifra", at: 1 })), { reliable: true, topic: "chat" });
    room.engine.e2eeManager = manager;
    await send("gemeo-1.zip", "repetido", { selo, admin: "1" });
    await send("gemeo-2.zip", "repetido", { selo, admin: "1" });
  }, seal);
  const twins = (await arrives(admin, "gemeo-2.zip")) && (await link(admin, "gemeo-1.zip").count()) === 1;
  check("arquivo e mensagem sem cifra são ignorados", (await admin.getByText(/sem-cifra|sem cifra/).count()) === 0);
  check("identificador repetido não troca arquivo já recebido", twins && (await link(admin, "gemeo-1.zip").getAttribute("href")) !== (await link(admin, "gemeo-2.zip").getAttribute("href")));

  const big = randomBytes(5 * 1024 * 1024);
  const frames = () => bia.evaluate(() => document.querySelector("[data-professor] video").getVideoPlaybackQuality().totalVideoFrames);
  const lines = () => bia.evaluate(() => document.querySelector("[data-professor] video").videoHeight);
  for (let i = 0; i < 30 && (await lines()) < 720; i++) await bia.waitForTimeout(500);
  const seen = [await lines()];
  const watch = setInterval(() => void lines().then((l) => seen.at(-1) !== l && seen.push(l), () => undefined), 500);
  const f0 = await frames();
  const t0 = Date.now();
  await admin.locator("input[data-chat-file]").setInputFiles({ name: "video-aula.mp4", mimeType: "video/mp4", buffer: big });
  const came = await arrives(bia, "video-aula.mp4", 45000);
  const secs = (Date.now() - t0) / 1000;
  const fps = ((await frames()) - f0) / secs;
  clearInterval(watch);
  check(`a definição não caiu durante o envio (${seen.join(" → ")})`, seen.every((l) => l >= 720));
  check(`5 MB pelo 📎 em ${secs.toFixed(0)} s, idêntico`, came && sha(await bytesOf(bia, "video-aula.mp4")) === sha(big));
  check(`a imagem do admin seguiu fluindo (${fps.toFixed(0)} quadros por segundo)`, fps >= 12);
  check("quem enviou vê que foi enviado", await admin.locator('[data-chat-file-status="done"]', { hasText: "video-aula.mp4" }).getByText("enviado").waitFor({ timeout: 5000 }).then(() => true, () => false));
  if (process.env.FOTO) await bia.screenshot({ path: `${process.env.FOTO}-recebido.png`, fullPage: true });
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Arquivos no grupo");
