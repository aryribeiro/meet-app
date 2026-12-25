// Derruba o relay próprio NO MEIO de uma chamada só-relay e mede em quanto tempo ela
// volta pela reserva. Religa o relay no fim, dê o que der. Recusa rodar se houver
// alguém usando o relay agora.
//
//   BASE_URL=https://... node scripts/relay-drop.mjs     (precisa do SSH de infra/oracle)
//   ATRASO=2500  segura cada proposta de conexão esse tempo (ms), como uma rede ruim
//   VOLTA=25     religa o relay próprio após esses segundos: prova a volta sem gastar a reserva
//   DETALHE=1    mostra a linha do tempo mesmo quando dá certo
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
const requests = [];
const enter = async (name, hash) => {
  const page = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
  // Guarda as conexões para ler por qual servidor a mídia está passando.
  await page.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    window.__pcs = [];
    window.__log = [];
    window.RTCPeerConnection = class extends Native {
      constructor(...a) {
        super(...a);
        window.__pcs.push(this);
        const log = (what) => window.__log.push([Date.now(), what]);
        for (const [ev, prop] of [["connectionstatechange", "connectionState"], ["iceconnectionstatechange", "iceConnectionState"], ["signalingstatechange", "signalingState"]])
          this.addEventListener(ev, () => log(`${prop}=${this[prop]}`));
        this.addEventListener("negotiationneeded", () => log("negotiationneeded"));
        this.addEventListener("icecandidate", (e) => e.candidate && log(`candidato ${e.candidate.type} ${e.candidate.url ?? ""}`));
        this.addEventListener("icecandidateerror", (e) => log(`erro de candidato ${e.errorCode} ${e.url}`));
      }
    };
  });
  if (process.env.ATRASO) {
    await page.route("**/signal", async (route) => {
      if (route.request().postData()?.includes("description")) await new Promise((r) => setTimeout(r, Number(process.env.ATRASO)));
      await route.continue();
    });
  }
  page.on("response", (r) => {
    const u = new URL(r.url()).pathname;
    if (u.startsWith("/api/") && (u.endsWith("/ice") || r.request().method() === "POST"))
      requests.push([Date.now(), name, `${r.request().method()} ${u.split("/").at(-1)} -> ${r.status()}`]);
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
// Segundos até o vídeo recebido andar de novo (null = não andou em 20 s). "Conectado"
// só descreve o lado de quem lê: a imagem pode levar mais um instante.
const videoBack = (page) =>
  page.evaluate(async () => {
    const frames = () => document.querySelector('[data-tile="remote"] video')?.getVideoPlaybackQuality().totalVideoFrames ?? 0;
    const t = Date.now();
    while (Date.now() - t < 20000) {
      const a = frames();
      await new Promise((r) => setTimeout(r, 1000));
      if (frames() - a > 5) return (Date.now() - t) / 1000;
    }
    return null;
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
  let down = true;
  while (Date.now() - t0 < 90000 && !back) {
    await host.waitForTimeout(500);
    if (down && process.env.VOLTA && Date.now() - t0 > Number(process.env.VOLTA) * 1000) {
      server("sudo systemctl start coturn");
      down = false;
    }
    const [h, g] = await Promise.all([relayOf(host), relayOf(guest)]);
    if ([h, g].every((s) => s.state === "connected" && s.url && (!down || !s.url.includes(ip)))) back = h;
  }
  check(`relay caiu: a chamada voltou sozinha ${down ? "pela reserva" : "pelo relay religado"} em ${Math.round((Date.now() - t0) / 1000)} s`, Boolean(back), JSON.stringify(await relayOf(host)));
  const video = back ? await Promise.all([videoBack(host), videoBack(guest)]) : [null, null];
  check("vídeo andando de novo nos dois lados", video.every((s) => s !== null), `segundos após conectar: Ana ${video[0]}, Bruno ${video[1]}`);
  if (video.includes(null) || process.env.DETALHE) {
    console.log(`  vídeo após conectar: Ana ${video[0]} s, Bruno ${video[1]} s`);
    const lines = [...requests];
    for (const [n, p] of [["Ana", host], ["Bruno", guest]])
      for (const [at, what] of await p.evaluate(() => window.__log)) lines.push([at, n, what]);
    for (const [at, n, what] of lines.filter((l) => l[0] >= t0).sort((a, b) => a[0] - b[0]))
      console.log(`  ${((at - t0) / 1000).toFixed(1).padStart(5)} s  ${n.padEnd(5)} ${what}`);
  }
} finally {
  server("sudo systemctl start coturn");
  await browser.close();
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
}
check("relay próprio religado", server("systemctl is-active coturn") === "active");
summary("Queda do relay");
