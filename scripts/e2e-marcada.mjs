// Reunião marcada para outro dia: do painel à página do convite, ao começo e ao fim.
// Precisa de um app com banco NOVO (ele troca a senha inicial): nunca rode contra o banco real.
//   TURSO_DATABASE_URL=file:C:/tmp/novo.db BASE_URL=http://localhost:3000 node scripts/e2e-marcada.mjs
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { chromium } from "playwright";
import { api, check, summary } from "../tests/_helpers.mjs";

const url = process.env.TURSO_DATABASE_URL ?? "";
if (!url.startsWith("file:")) throw new Error("Use um banco descartável (file:).");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "marcada-"));
const DAY = 24 * 60 * 60 * 1000;
await api("/api/rooms/acorda");
const db = createClient({ url });
const post = (path, body) => api(path, { method: "POST", body });
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=5", "--autoplay-policy=no-user-gesture-required"],
});
const seen = (loc, ms = 10000) => loc.first().waitFor({ timeout: ms }).then(() => true, () => false);
const button = (page, name) => page.getByRole("button", { name, exact: true });
const errors = [];
async function open(address, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.on("dialog", (d) => void d.accept());
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(address);
  return page;
}
const enter = async (page, name) => {
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  return seen(page.locator('main[data-turma-state="connected"]'), 40000);
};
const field = (at) => new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const narrow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

try {
  console.log("— Marcar, no painel —");
  const initial = Buffer.from("YWRtaW4xMjM=", "base64").toString();
  const panel = await open(`${BASE}/painel`);
  await panel.locator('input[type="password"]').fill(initial);
  await panel.keyboard.press("Enter");
  await panel.getByPlaceholder("Nova senha").fill(randomUUID());
  await button(panel, "Salvar nova senha").click();
  await button(panel, "Criar reunião").waitFor();
  check("na conversa a dois não aparece a opção de marcar", (await panel.getByRole("button", { name: /Marcar dia/ }).count()) === 0);
  await panel.getByRole("button", { name: /Evento/ }).click();
  check("começar agora continua sendo o padrão", (await panel.getByRole("button", { name: /Começar agora/ }).getAttribute("aria-pressed")) === "true");
  const mark = async (at) => {
    await panel.getByRole("button", { name: /Marcar dia/ }).click();
    await panel.locator('input[type="datetime-local"]').fill(field(at));
    await button(panel, "Marcar reunião").click();
  };
  await panel.getByRole("button", { name: /Marcar dia/ }).click();
  check("sem escolher a data, não dá para marcar", await button(panel, "Marcar reunião").isDisabled());
  await panel.locator('input[type="datetime-local"]').fill(field(Date.now() - DAY));
  check("nem com data que já passou", await button(panel, "Marcar reunião").isDisabled());
  const far = new Date(Date.now() + 15 * DAY);
  far.setHours(19, 30, 0, 0);
  await mark(far.getTime());
  const items = panel.locator("[data-marcada]");
  check("a reunião entra na lista de marcadas", (await seen(items)) && (await items.first().innerText()).includes("às 19:30"), await panel.locator("main").innerText());
  await panel.screenshot({ path: join(OUT, "painel.png"), fullPage: true });
  await panel.setViewportSize({ width: 390, height: 844 });
  check("cabe no celular", await narrow(panel));
  await panel.setViewportSize({ width: 1280, height: 900 });
  const soon = Math.ceil((Date.now() + 30 * 60000) / 60000) * 60000;
  await mark(soon);
  await panel.waitForFunction(() => document.querySelectorAll("[data-marcada]").length === 2);
  const links = (i) => Promise.all([items.nth(i).getByLabel("Link dos convidados", { exact: true }).inputValue(), items.nth(i).getByRole("link").getAttribute("href")]);
  // Em ordem de data: a de daqui a pouco vem primeiro.
  const [[guestSoon, hostSoon], [guestFar]] = [await links(0), await links(1)];
  const id = (link) => /sala\/([^#]+)/.exec(link)[1];
  check("o link do admin leva a chave dele; o do convidado, não", /#k=\w{64}&s=\w{64}$/.test(hostSoon) && /\/sala\/\w{10}#s=\w{64}$/.test(guestSoon));
  const session = await panel.evaluate(() => Object.values(sessionStorage)[0]);
  check("o servidor recusa data que passou e conversa a dois marcada", (await post("/api/rooms", { token: session, turma: true, scheduledAt: Date.now() - 1000 })).status === 400 && (await post("/api/rooms", { token: session, scheduledAt: Date.now() + DAY })).status === 400);
  check("sem a sessão do painel, ninguém lista as marcadas", (await post("/api/rooms/marcadas", {})).status === 401);

  console.log("— O convite, dias antes —");
  await db.execute({ sql: "UPDATE rooms SET created_at = created_at - ? WHERE id = ?", args: [14 * DAY, id(guestFar)] });
  await api("/api/rooms/acorda");
  const early = await open(guestFar, { width: 390, height: 844 });
  check("14 dias depois de marcada, o link continua valendo", await seen(early.getByText("Sua reunião está marcada")));
  const text = await early.locator("main").innerText();
  check("mostra a data e a hora", text.includes("19:30") && text.toLowerCase().includes(far.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })), text);
  check("avisa para aguardar, e o botão Entrar não existe", text.includes("Ainda não começou") && (await early.getByRole("button", { name: /Entrar/ }).count()) === 0);
  await button(early, "Copiar o link").click();
  check("os dois quadradinhos copiam o link inteiro", (await early.evaluate(() => navigator.clipboard.readText())) === guestFar && (await seen(button(early, "Copiado!"))));
  check("cabe no celular", await narrow(early));
  await early.screenshot({ path: join(OUT, "convite-celular.png") });

  console.log("— O admin inicia —");
  const [ana, bia] = [await open(guestSoon), await open(guestSoon)];
  await seen(ana.getByText("Sua reunião está marcada"));
  const knock = () => post(`/api/rooms/${id(guestSoon)}/turma`, { name: "Apressado", aparelho: randomBytes(16).toString("hex") });
  check("antes do admin, o servidor também recusa a entrada", (await knock()).status === 403);
  const admin = await open(hostSoon);
  check("o admin entra direto, sem a página de espera", await enter(admin, "Ary"));
  check("sozinha, a página avisa que começou e mostra Entrar", (await seen(ana.getByText("A reunião já começou!"), 15000)) && (await button(ana, "Entrar").isVisible()));
  await ana.screenshot({ path: join(OUT, "comecou.png") });
  await button(ana, "Entrar").click();
  check("a convidada entra na reunião", (await enter(ana, "Ana")) && (await seen(admin.locator('[data-turma-count="2"]'), 15000)));

  console.log("— O admin encerra —");
  await button(admin, "Encerrar a reunião").click();
  check("quem está na sala é avisado", await seen(ana.getByText("Reunião encerrada")));
  check("quem ficou na página do convite lê que já aconteceu", await seen(bia.getByText("Esta reunião já aconteceu"), 15000));
  const late = await open(guestSoon);
  check("quem clica depois recebe um aviso amigável", await seen(late.getByText("A reunião já aconteceu, foi encerrada")));
  check("a reunião saiu do banco", (await db.execute({ sql: "SELECT id FROM rooms WHERE id = ?", args: [id(guestSoon)] })).rows.length === 0);

  console.log("— Cancelar —");
  await panel.evaluate(() => window.dispatchEvent(new Event("focus")));
  await panel.waitForFunction(() => document.querySelectorAll("[data-marcada]").length === 1, null, { timeout: 10000 });
  check("a encerrada some da lista, e a outra fica", (await links(0))[0] === guestFar);
  await panel.reload();
  check("recarregar o painel mantém os links", (await seen(items)) && (await links(0))[0] === guestFar);
  await panel.evaluate(() => localStorage.clear());
  await panel.reload();
  check("em outro navegador, o painel explica onde estão os links", await seen(panel.getByText("ficam só no navegador em que ela foi marcada")));
  await button(items.first(), "Cancelar").click();
  await items.first().waitFor({ state: "detached", timeout: 10000 });
  await early.evaluate(() => window.dispatchEvent(new Event("online")));
  check("cancelada: o convite avisa", await seen(early.getByText("Esta reunião não está mais marcada")));
  check("nenhum erro nas páginas", errors.length === 0, errors.join(" | "));
  console.log("  telas em", OUT);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  db.close();
  await browser.close();
}
summary("Reunião marcada");
