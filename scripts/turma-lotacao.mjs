// Turma cheia: enche a aula até o limite do servidor e confere que o próximo é recusado
// com aviso claro, sem derrubar quem já está. Sem câmera, para pesar pouco no PC.
//   BASE_URL=https://... LIMITE=10 node scripts/turma-lotacao.mjs
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const LIMITE = Number(process.env.LIMITE ?? 10);
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=1", "--autoplay-policy=no-user-gesture-required"],
});
const hash = `#s=${randomBytes(32).toString("hex")}`;
async function enter(name) {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  return page;
}
try {
  const inside = await Promise.all(Array.from({ length: LIMITE }, (_, i) => enter(`Aluno ${i + 1}`)));
  const ok = await Promise.all(inside.map((p) => p.locator('main[data-turma-state="connected"]').waitFor({ timeout: 40000 }).then(() => true, () => false)));
  check(`entram ${LIMITE} pessoas`, ok.every(Boolean), String(ok));
  const extra = await enter("Um a mais");
  check("a próxima recebe aviso claro", await extra.getByText("a reunião está cheia").waitFor({ timeout: 40000 }).then(() => true, () => false));
  check("ninguém caiu por causa disso", (await inside[0].locator(`[data-turma-count="${LIMITE}"]`).count()) === 1);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Turma cheia");
