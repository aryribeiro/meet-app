// Painel: "Entrar" abre a sala do admin em outra aba; o ícone copia o link. O login é simulado
// na página, para não depender da senha do operador; a sala é de verdade.
//   BASE_URL=https://... node scripts/e2e-painel.mjs
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const json = (body) => (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/operator/login", json({ token: "simulado", mustChange: false }));
  await page.route("**/api/rooms", json({ roomId, hostToken, requiresPassword: false, turma: true }));
  await page.goto(`${BASE}/painel`);
  await page.locator('input[type="password"]').first().fill("simulada");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Criar/ }).click({ timeout: 10000 });
  const enter = page.getByRole("link", { name: "Entrar", exact: true });
  await enter.waitFor({ timeout: 10000 });
  check("só o link dos convidados tem o botão Copiar", (await page.getByRole("button", { name: "Copiar", exact: true }).count()) === 1);
  await page.getByRole("button", { name: "Copiar meu link" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  check("o ícone copia o link do admin", copied === (await enter.getAttribute("href")) && copied.includes(`/sala/${roomId}#k=`));
  check("e confirma que copiou", await page.getByRole("button", { name: "Copiado!" }).isVisible());
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}-painel.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  check("cabe no celular, sem rolagem lateral", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.FOTO) await page.screenshot({ path: `${process.env.FOTO}-painel-celular.png` });
  const popup = context.waitForEvent("page", { timeout: 10000 });
  await enter.click();
  const room = await popup;
  await room.getByPlaceholder("Como os outros vão te ver").waitFor({ timeout: 20000 });
  check("Entrar abre a sala em outra aba", room.url().includes(`/sala/${roomId}`));
  check("o painel continua aberto", page.url().endsWith("/painel") && (await enter.isVisible()));
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Painel");
