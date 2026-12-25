// Valida o relay (TURN) de verdade, caminho por caminho: dois participantes no
// mesmo navegador, ambos forçados a usar SÓ o relay, trocando dados por ele.
// Mostra se conecta, o tempo de ida e volta e a vazão.
//
//   APP=https://meet2026.vercel.app node scripts/turn-check.mjs   o que o site entrega
//   TURN_URL=... TURN_SECRET_FILE=... node scripts/turn-check.mjs servidor próprio, antes de publicar
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { api, createRoomViaDb, loadEnv } from "../tests/_helpers.mjs";

loadEnv();
const SECONDS = Number(process.env.SECONDS ?? 4);

async function relayServer() {
  if (process.env.APP) {
    process.env.BASE_URL = process.env.APP;
    const { roomId, hostToken } = await createRoomViaDb();
    const r = await api("/api/ice", { method: "POST", body: { roomId, token: hostToken } });
    await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
    return r.data.iceServers.find((s) => s.username);
  }
  const urls = process.env.TURN_URL.split(",").map((u) => u.trim());
  const shared = readFileSync(process.env.TURN_SECRET_FILE, "utf8").trim();
  const username = `${Math.floor(Date.now() / 1000) + 3600}:check`;
  return { urls, username, credential: createHmac("sha1", shared).update(username).digest("base64") };
}

const server = await relayServer();
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("about:blank");
let failed = 0;

for (const url of server.urls) {
  const r = await page.evaluate(
    async ({ srv, seconds }) => {
      const cfg = { iceServers: [srv], iceTransportPolicy: "relay" };
      const a = new RTCPeerConnection(cfg);
      const b = new RTCPeerConnection(cfg);
      a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
      b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
      // Sem ordem nem reenvio: mede o caminho como a mídia o usa.
      const ch = a.createDataChannel("ping", { ordered: false, maxRetransmits: 0 });
      const bulk = a.createDataChannel("bulk");
      let received = 0;
      b.ondatachannel = ({ channel }) => {
        channel.binaryType = "arraybuffer";
        channel.onmessage = (e) => {
          if (channel.label === "ping") channel.send(e.data);
          else received += e.data.byteLength;
        };
      };
      const t0 = performance.now();
      const opened = Promise.all([ch, bulk].map((c) => new Promise((ok) => (c.onopen = ok))));
      await a.setLocalDescription();
      await b.setRemoteDescription(a.localDescription);
      await b.setLocalDescription();
      await a.setRemoteDescription(b.localDescription);
      const ok = await Promise.race([opened.then(() => true), new Promise((x) => setTimeout(x, 12000, false))]);
      if (!ok) {
        a.close();
        b.close();
        return null;
      }
      const connectMs = performance.now() - t0;

      const rtts = [];
      ch.onmessage = (e) => rtts.push(performance.now() - Number(e.data));
      for (let i = 0; i < 30; i++) {
        ch.send(String(performance.now()));
        await new Promise((x) => setTimeout(x, 40));
      }
      await new Promise((x) => setTimeout(x, 500));
      rtts.sort((x, y) => x - y);

      const piece = new Uint8Array(16384);
      const start = performance.now();
      while (performance.now() - start < seconds * 1000) {
        while (bulk.bufferedAmount < 1_000_000) bulk.send(piece);
        await new Promise((x) => setTimeout(x, 5));
      }
      const mbps = (received * 8) / (performance.now() - start) / 1000;
      a.close();
      b.close();
      return { connectMs, rtt: rtts[rtts.length >> 1], p95: rtts[Math.floor(rtts.length * 0.95)], lost: 30 - rtts.length, mbps };
    },
    { srv: { ...server, urls: [url] }, seconds: SECONDS },
  );
  if (!r) failed += 1;
  console.log(
    r
      ? `OK     ${url} | conecta ${r.connectMs.toFixed(0)} ms | ida e volta ${r.rtt.toFixed(0)} ms (p95 ${r.p95.toFixed(0)}) | perdidos ${r.lost}/30 | ${r.mbps.toFixed(1)} Mbps`
      : `FALHOU ${url}`,
  );
}

await browser.close();
process.exit(failed ? 1 : 0);
