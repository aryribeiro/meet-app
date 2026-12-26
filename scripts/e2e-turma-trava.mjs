// Travar o chat: a regra vale mesmo para quem escreve por fora da página, e só para as mensagens.
//   BASE_URL=https://... node scripts/e2e-turma-trava.mjs   (FOTO=caminho guarda as telas)
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
});
async function enter(name, hash, prepare) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } })).newPage();
  page.on("dialog", (d) => void d.accept());
  await prepare?.(page);
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 });
  await page.getByRole("button", { name: "Mostrar mensagens" }).click();
  return page;
}
const field = (page) => page.getByLabel("Sua mensagem");
const say = async (page, text) => {
  await field(page).fill(text);
  await page.keyboard.press("Enter");
};
const reads = (page, text, timeout = 8000) => page.locator("[data-turma-msg]", { hasText: text }).waitFor({ timeout }).then(() => true, () => false);
const seen = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true, () => false);
/** Escreve e manda arquivo sem passar pela tela, com o selo certo: é o que um convidado esperto faria. */
const force = (page, text) =>
  page.evaluate(async ([key, text]) => {
    const me = window.__turmaQA.room().localParticipant;
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`meet-app:selo:${key}`));
    const selo = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
    await me.publishData(new TextEncoder().encode(JSON.stringify({ id: crypto.randomUUID().slice(0, 8), text: `@admin ${text}`, at: Date.now(), selo })), { reliable: true, topic: "chat" });
    const bytes = new TextEncoder().encode("conteudo");
    const w = await me.streamBytes({ topic: "arquivo", name: `${text}.txt`, totalSize: bytes.length, attributes: { selo, admin: "1" } });
    await w.write(bytes);
    await w.close();
  }, [key, text]);

try {
  const [admin, ana] = await Promise.all([enter("Ary", `#k=${hostToken}&s=${key}`), enter("Ana", `#s=${key}`)]);
  await admin.locator('[data-turma-count="2"]').waitFor({ timeout: 15000 });
  await force(ana, "forcada-aberta");
  check("prova do instrumento: com o chat aberto, a mensagem e o arquivo forçados chegam", (await reads(admin, "forcada-aberta.txt")) && (await admin.locator("[data-turma-msg]").count()) === 2);

  // Pede a entrada com o chat aberto, espera a trava e só então entra com ela.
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
  await admin.getByRole("button", { name: "Travar chat" }).click();
  check("convidado lê que o chat está travado", await seen(ana.locator("[data-turma-chat-locked]")));
  check("e fica sem o campo", (await field(ana).count()) === 0 && (await ana.getByRole("button", { name: "Enviar arquivo" }).count()) === 0);
  if (process.env.FOTO) await Promise.all([ana, admin].map((p, i) => p.screenshot({ path: `${process.env.FOTO}-trava-${i}.png` })));
  await say(admin, "Já abro para perguntas.");
  check("o admin continua escrevendo, e todos leem", await reads(ana, "Já abro para perguntas."));
  release();
  const slow = await oldPass;
  check("quem pediu a entrada antes da trava também entra travado", await seen(slow.locator("[data-turma-chat-locked]")));
  await force(ana, "forcada-na-entrada");
  await slow.waitForTimeout(2000);
  check("e não recebe mensagem de convidado", (await slow.locator("[data-turma-msg]", { hasText: "forcada-na-entrada" }).count()) === 0);
  await slow.getByRole("button", { name: "Sair da reunião" }).click();
  await admin.locator('[data-turma-count="2"]').waitFor({ timeout: 15000 });
  const late = await enter("Atrasada", `#s=${key}`);
  check("quem chega depois já entra travado", (await seen(late.locator("[data-turma-chat-locked]"))) && (await field(late).count()) === 0);
  await force(ana, "forcada-travada");
  await admin.waitForTimeout(3000);
  const leaked = await Promise.all([admin, late].map((p) => p.locator("[data-turma-msg]", { hasText: "forcada-travada" }).count()));
  check("mensagem e arquivo forçados por fora da página não aparecem para ninguém", leaked.join() === "0,0", leaked.join());
  check("convidado não libera sozinho", (await api(`/api/rooms/${roomId}/turma/controle`, { method: "POST", body: { acao: "liberar-chat", token: "0".repeat(64) } })).status === 401);
  await admin.getByRole("button", { name: "Foto do grupo" }).click();
  const photo = admin.getByText("Foto salva");
  check("a foto do grupo continua funcionando", (await seen(photo, 20000)) && (await photo.innerText()).includes("3 pessoas, todas em alta"), await photo.innerText().catch(() => ""));

  await admin.getByRole("button", { name: "Liberar chat" }).click();
  check("liberou: o campo volta", await seen(field(ana)));
  await say(ana, "@admin Obrigada!");
  check("e a mensagem chega", (await reads(admin, "Obrigada!")) && (await reads(late, "Obrigada!")));
  check("a que foi barrada não aparece depois", (await admin.locator("[data-turma-msg]", { hasText: "forcada-travada" }).count()) === 0);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Travar o chat");
