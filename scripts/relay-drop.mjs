// Derruba o relay próprio NO MEIO de uma chamada só-relay e mede em quanto tempo ela
// volta pela reserva. Religa o relay no fim, dê o que der. Recusa rodar se houver
// alguém usando o relay agora.
//
//   BASE_URL=https://... node scripts/relay-drop.mjs     (precisa do SSH de infra/oracle)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const ip = readFileSync(`${homedir()}/.oci/meet-relay.ip`, "utf8").trim();
const server = (cmd) =>
  execFileSync("ssh", ["-i", `${homedir()}/.ssh/meet_relay`, "-o", "BatchMode=yes", `ubuntu@${ip}`, cmd], { encoding: "utf8" }).trim();
// Tráfego de saída em 4 s: só voz já passa de 30 KB. Porta aberta sem tráfego é
// reserva abandonada, que o coturn solta sozinho em minutos.
const sent = () => Number(server("cat /sys/class/net/ens3/statistics/tx_bytes; sleep 4; cat /sys/class/net/ens3/statistics/tx_bytes").split("\n").reduce((x, y) => y - x));
if (sent() > 20_000) {
  console.log("Relay em uso agora: teste não feito.");
  process.exit(2);
}

const { roomId, hostToken } = await createRoomViaDb();
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const enter = async (name, hash) => {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
  // Guarda as conexões para ler por qual servidor a mídia está passando.
  await page.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    window.__pcs = [];
    window.RTCPeerConnection = class extends Native {
      constructor(...a) {
        super(...a);
        window.__pcs.push(this);
      }
    };
  });
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como o outro vai te ver").fill(name);
  await page.getByRole("checkbox", { name: /esconder meu endereço/ }).check();
  await page.locator("button:enabled", { hasText: "Entrar na conversa" }).click({ timeout: 20000 });
  return page;
};
const relayOf = (page) =>
  page.evaluate(async () => {
    const pc = window.__pcs.at(-1);
    const stats = [...(await pc.getStats()).values()];
    const pair = stats.find((s) => s.type === "candidate-pair" && s.id === stats.find((t) => t.type === "transport")?.selectedCandidatePairId);
    const local = stats.find((s) => s.id === pair?.localCandidateId);
    return { state: pc.connectionState, address: local?.address ?? null, url: local?.url ?? null };
  });
const alive = (page) =>
  page.evaluate(async () => {
    const v = document.querySelector('[data-tile="remote"] video');
    const a = v?.getVideoPlaybackQuality().totalVideoFrames ?? 0;
    await new Promise((r) => setTimeout(r, 1500));
    return (v?.getVideoPlaybackQuality().totalVideoFrames ?? 0) - a > 5;
  });

try {
  const host = await enter("Ana", `#k=${hostToken}`);
  await host.getByText("Aguardando o outro participante").waitFor({ timeout: 20000 });
  const guest = await enter("Bruno", "");
  await guest.locator("strong.text-lg").waitFor({ timeout: 45000 });
  const before = await relayOf(host);
  check("chamada começa pelo relay próprio", before.address === ip || before.url?.includes(ip), JSON.stringify(before));

  server("sudo systemctl stop coturn");
  const t0 = Date.now();
  let back = null;
  while (Date.now() - t0 < 90000 && !back) {
    await host.waitForTimeout(500);
    const [h, g] = await Promise.all([relayOf(host), relayOf(guest)]);
    if ([h, g].every((s) => s.state === "connected" && s.url && !s.url.includes(ip))) back = h;
  }
  check(`relay caiu: a chamada voltou sozinha pela reserva em ${Math.round((Date.now() - t0) / 1000)} s`, Boolean(back), JSON.stringify(await relayOf(host)));
  if (back) check("vídeo andando de novo nos dois lados", (await alive(host)) && (await alive(guest)));
} finally {
  server("sudo systemctl start coturn");
  await browser.close();
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
}
check("relay próprio religado", server("systemctl is-active coturn") === "active");
summary("Queda do relay");
