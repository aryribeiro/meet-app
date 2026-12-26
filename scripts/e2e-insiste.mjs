// Falha passageira na Vercel ou no servidor de mídia: o app insiste sozinho, com espera que
// cresce, e para na hora quando a recusa é de verdade. As falhas são simuladas no navegador.
//   BASE_URL=https://... node scripts/e2e-insiste.mjs
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
await api("/api/rooms/acorda");
const [group, locked, pair] = await Promise.all([
  createRoomViaDb(null, { turma: true }),
  createRoomViaDb("abacate", { turma: true }),
  createRoomViaDb(null),
]);
const key = randomBytes(32).toString("hex");
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=10", "--autoplay-policy=no-user-gesture-required"],
});
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function open(path) {
  const ctx = await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 800 } });
  // As primeiras ligações com o servidor de mídia podem ser derrubadas pelo teste.
  await ctx.addInitScript(() => {
    window.__wsFail = Number(sessionStorage.getItem("wsFail") ?? 0);
    window.__ws = 0;
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(T, a) {
        window.__ws++;
        return new T(...(window.__wsFail-- > 0 ? ["ws://127.0.0.1:9/"] : a));
      },
    });
  });
  const page = await ctx.newPage();
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${BASE}${path}`);
  return page;
}
/** Falha os primeiros `n` pedidos a `url` e anota a hora de todos. */
async function failing(page, url, n, how = (r) => r.fulfill({ status: 503, body: "" })) {
  const times = [];
  await page.route(url, (r) => {
    times.push(Date.now());
    return times.length <= n ? how(r) : r.continue();
  });
  return times;
}
async function go(page, name, group = true) {
  await page.getByPlaceholder(group ? "Como os outros vão te ver" : "Como o outro vai te ver").fill(name);
  await page.locator("button:enabled", { hasText: group ? "Entrar na reunião" : "Entrar na conversa" }).click({ timeout: 20000 });
}
const connected = (page) => seen(page.locator('main[data-turma-state="connected"]'), 40000);
const abort = (r) => r.abort();

try {
  console.log("— Entrar —");
  const admin = await open(`/sala/${group.roomId}#k=${group.hostToken}&s=${key}`);
  const entry = await failing(admin, "**/turma", 2);
  await go(admin, "Ary");
  check("servidor ocupado duas vezes: entra na terceira", (await connected(admin)) && entry.length === 3, `${entry.length} pedidos`);
  const [first, second] = [entry[1] - entry[0], entry[2] - entry[1]];
  check("esperando entre as tentativas, a segunda vez mais", first >= 450 && first < 1500 && second >= 950 && second < 2600, `${first} e ${second} ms`);

  const guest = await open(`/sala/${group.roomId}#s=${key}`);
  await guest.evaluate(() => void (window.__wsFail = 1));
  await go(guest, "Ana");
  check("servidor de mídia recusa a primeira ligação: entra assim mesmo", (await connected(guest)) && (await guest.evaluate(() => window.__ws)) >= 2);

  const wrong = await open(`/sala/${locked.roomId}#s=${key}`);
  const refused = await failing(wrong, "**/turma", 0);
  await wrong.locator('input[type="password"]').fill("errada");
  await go(wrong, "Lia");
  check("senha errada: recusa na hora, sem insistir", (await seen(wrong.getByText("Senha incorreta"))) && refused.length === 1, `${refused.length} pedidos`);

  const dead = await open(`/sala/${group.roomId}#s=${key}`);
  const never = await failing(dead, "**/turma", 99, abort);
  await go(dead, "Rui");
  const notice = dead.getByText("Não foi possível entrar");
  check("sem resposta nenhuma: para na terceira e avisa", (await seen(notice)) && never.length === 3, `${never.length} pedidos`);
  const again = dead.locator("button:enabled", { hasText: "Entrar na reunião" });
  await again.click();
  await dead.waitForTimeout(6000);
  check("e o botão volta, mesmo com o mesmo erro duas vezes", (await seen(again)) && never.length === 6, `${never.length} pedidos`);

  console.log("— Mandar na reunião —");
  const lock = await failing(admin, "**/controle", 1, (r) => r.fulfill({ status: 502, body: "" }));
  await button(admin, "Trancar a entrada").click();
  check("a trava insiste e vale, sem aviso de erro", (await seen(button(admin, "Abrir a entrada"))) && lock.length === 2 && (await admin.getByText("Não funcionou").count()) === 0);
  // O servidor encerra, mas a resposta se perde no caminho.
  const end = await failing(admin, "**/end", 1, async (r) => {
    await r.fetch();
    await r.abort();
  });
  await button(admin, "Encerrar a reunião").click();
  check("resposta perdida ao encerrar: a tela encerra igual", (await seen(admin.getByText("Reunião encerrada"))) && end.length <= 2);

  console.log("— Conversa a dois —");
  const friend = await open(`/sala/${pair.roomId}`);
  const join = await failing(friend, "**/join", 1);
  await go(friend, "Bia", false);
  await friend.waitForFunction((id) => sessionStorage.getItem(`meet-guest-${id}`), pair.roomId, { timeout: 15000 });
  check("o convidado entra na segunda tentativa", join.length === 2, `${join.length} pedidos`);

  const back = await friend.context().newPage();
  await back.goto(`${BASE}/sala/${pair.roomId}`);
  const token = await friend.evaluate((id) => sessionStorage.getItem(`meet-guest-${id}`), pair.roomId);
  await back.evaluate(([id, t]) => sessionStorage.setItem(`meet-guest-${id}`, t), [pair.roomId, token]);
  await failing(back, "**/signal**", 3);
  await go(back, "Bia", false);
  await seen(back.getByText("Verifique sua internet"), 15000);
  check("servidor fora na volta: a vaga não é esquecida", (await back.evaluate((id) => sessionStorage.getItem(`meet-guest-${id}`), pair.roomId)) === token);

  console.log("— Painel —");
  const panel = await open("/painel");
  const reply = (body) => (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  let tries = 0;
  await panel.route("**/api/operator/login", (r) => (tries++ === 0 ? r.abort() : reply({ token: "x".repeat(8), mustChange: false })(r)));
  await panel.route("**/api/rooms", (r) => (tries++ < 3 ? r.abort() : reply({ ...pair, requiresPassword: false, turma: false })(r)));
  await panel.locator('input[type="password"]').first().fill("simulada");
  await panel.keyboard.press("Enter");
  check("sem internet ao entrar no painel: avisa", await seen(panel.getByText("Sem resposta do servidor")));
  await panel.keyboard.press("Enter");
  await panel.getByRole("button", { name: "Criar reunião" }).click();
  check("criar reunião insiste e consegue", await seen(panel.getByRole("link", { name: "Entrar", exact: true })));
  await panel.getByRole("button", { name: "Sair do painel" }).click();
  check("sair do painel esquece a reunião guardada", (await panel.evaluate(() => localStorage.getItem("meet-reuniao"))) === null);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await Promise.all([group, locked, pair].map((r) => api(`/api/rooms/${r.roomId}/end`, { method: "POST", body: { token: r.hostToken } })));
  await browser.close();
}
summary("Novas tentativas");
