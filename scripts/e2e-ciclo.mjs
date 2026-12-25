// Começo e fim da reunião, com dois navegadores de verdade: a espera não cai sozinha,
// a oscilação de rede não encerra, e quando o anfitrião encerra o convidado vai para a
// página inicial sem voltar à chamada.
//
//   BASE_URL=https://... node scripts/e2e-ciclo.mjs
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

async function enter(roomId, name, hash = "") {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
  // Relógio adiantável: simula minutos de espera em segundos.
  await page.addInitScript(() => {
    const real = Date.now.bind(Date);
    window.__skew = 0;
    Date.now = () => real() + window.__skew;
  });
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como o outro vai te ver").fill(name);
  await page.locator("button:enabled", { hasText: "Entrar na conversa" }).click({ timeout: 20000 });
  return page;
}
const connected = (page) => page.locator("strong.text-lg").waitFor({ timeout: 45000 });

/** Observa o convidado por alguns segundos: viu o aviso? voltou à chamada? onde parou? */
async function watchEnding(page) {
  let notice = false;
  let cameBack = false;
  for (let i = 0; i < 60; i++) {
    const s = await page.evaluate(() => ({ text: document.body.innerText, call: Boolean(document.querySelector("[data-stage]")), path: location.pathname }));
    if (s.text.includes("Conversa encerrada")) notice = true;
    if (notice && s.call) cameBack = true;
    await page.waitForTimeout(250);
  }
  return { notice, cameBack, path: new URL(page.url()).pathname };
}

async function hostEnds() {
  const { roomId, hostToken } = await createRoomViaDb();
  const host = await enter(roomId, "Ana", `#k=${hostToken}`);
  await host.getByText("Aguardando o outro participante").waitFor({ timeout: 20000 });
  await host.evaluate(() => (window.__skew = 40 * 60 * 1000));
  await host.waitForTimeout(6000);
  const waiting = await host.getByText("Aguardando o outro participante").isVisible();
  check("espera: 40 minutos sem convidado e a sala continua aberta", waiting);
  if (!waiting) return;

  const guest = await enter(roomId, "Bruno");
  await Promise.all([connected(host), connected(guest)]);
  check("espera: convidado atrasado entra e conecta", true);

  await host.getByRole("button", { name: /Encerrar a conversa/ }).click();
  const end = await watchEnding(guest);
  check("fim: convidado vê o aviso de encerrada", end.notice);
  check("fim: convidado não volta para a tela da chamada", end.notice && !end.cameBack);
  check("fim: convidado termina na página inicial", end.path === "/", end.path);
  check("fim: o link morre", (await api(`/api/rooms/${roomId}`)).status === 404);
}

async function hostCloses() {
  const { roomId, hostToken } = await createRoomViaDb();
  const host = await enter(roomId, "Carla", `#k=${hostToken}`);
  await host.getByText("Aguardando o outro participante").waitFor({ timeout: 20000 });
  const guest = await enter(roomId, "Davi");
  await Promise.all([connected(host), connected(guest)]);
  await host.goto("about:blank"); // sair da página = fechar a aba
  const end = await watchEnding(guest);
  check("anfitrião fecha a aba: convidado avisado, sem voltar, e na página inicial", end.notice && !end.cameBack && end.path === "/", JSON.stringify(end));
}

try {
  const runs = await Promise.allSettled([hostEnds(), hostCloses()]);
  for (const r of runs) if (r.status === "rejected") check("roteiro completo", false, String(r.reason));
} finally {
  await browser.close();
}
summary("Começo e fim");
