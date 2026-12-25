// Full HD entre duas pessoas: a chamada começa em 720p e o COMPUTADOR sobe sozinho para
// 1080p; o celular continua mandando 720p. Mede o que chega de verdade do outro lado.
// No fim, estreita a internet de quem envia: tem de voltar para 720p sem parar o vídeo.
//
//   BASE_URL=https://... node scripts/e2e-1080.mjs     RELAY=1 passa tudo pelo relay (e faz o aperto)
//   CANAL=chrome  usa o navegador instalado
//   CAMERA=x.mjpeg  vídeo real no lugar da câmera (ffmpeg -i v.mp4 -t 10 -r 30 -c:v mjpeg -q:v 3 -an x.mjpeg)
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PHONE = {
  userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36",
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
// Endereço deste PC na rede: a videochamada não usa 127.0.0.1.
const LAN = Object.values(networkInterfaces()).flat().find((a) => a.family === "IPv4" && !a.internal)?.address;
const browser = await chromium.launch({
  channel: process.env.CANAL || undefined,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=30", "--autoplay-policy=no-user-gesture-required",
    ...(process.env.CAMERA ? [`--use-file-for-fake-video-capture=${process.env.CAMERA}`] : []),
    // O repassador do teste fica na rede local, que o Chrome só libera com permissão.
    "--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebRTC"],
});

/** Câmera 1080p com imagem difícil (detalhe em movimento). A imagem lisa da câmera falsa
 *  cabe em 1080p até numa internet ruim, e não provaria nada. Roda dentro da página. */
function detailedCamera() {
  const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (want) => {
    const stream = await native(want);
    const old = stream.getVideoTracks()[0];
    if (!old) return stream;
    const scene = new OffscreenCanvas(2100, 1260);
    const s = scene.getContext("2d");
    for (let i = 0; i < 700; i++) {
      s.fillStyle = `hsl(${(i * 47) % 360} 60% ${20 + ((i * 13) % 60)}%)`;
      s.fillRect((i * 733) % 2100, (i * 379) % 1260, 40 + (i % 160), 30 + (i % 110));
    }
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext("2d");
    const paint = () => {
      const t = performance.now() / 1000;
      ctx.drawImage(scene, Math.round(90 * Math.sin(t * 0.7) - 90), Math.round(90 * Math.cos(t * 0.5) - 90));
    };
    paint();
    setInterval(paint, 33);
    old.stop();
    stream.removeTrack(old);
    stream.addTrack(canvas.captureStream(30).getVideoTracks()[0]);
    return stream;
  };
}

async function enter(roomId, name, hash, device = {}, pipes = null) {
  const page = await (await browser.newContext({ ...device, permissions: ["camera", "microphone"] })).newPage();
  if (pipes) {
    if (!device.isMobile && !process.env.CAMERA) await page.addInitScript(detailedCamera);
    await page.route("**/api/ice", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const res = await route.fetch();
      const data = await res.json();
      const relay = data.iceServers.find((s) => s.username);
      const [, ip, port] = relay.urls[0].match(/^turn:([^:]+):(\d+)/);
      const pipe = await narrowPipe(ip, Number(port));
      pipes.push(pipe);
      relay.urls = [`turn:${LAN}:${pipe.port}`];
      await route.fulfill({ response: res, json: data });
    });
  }
  await page.goto(`${BASE}/sala/${roomId}${hash}`);
  await page.getByPlaceholder("Como o outro vai te ver").fill(name);
  if (process.env.RELAY === "1") await page.getByRole("checkbox", { name: /esconder meu endereço/ }).check();
  await page.locator("button:enabled", { hasText: "Entrar na conversa" }).click({ timeout: 20000 });
  return page;
}
const report = (page) => page.evaluate(() => window.__meetQA.getReport());
/** Quadros por segundo que o <video> do outro lado exibe, medidos em 4 s. */
const received = (page) =>
  page.evaluate(async () => {
    const v = document.querySelector('[data-tile="remote"] video');
    const n = () => v.getVideoPlaybackQuality().totalVideoFrames;
    const a = n();
    await new Promise((r) => setTimeout(r, 4000));
    return { lines: Math.min(v.videoWidth, v.videoHeight), fps: (n() - a) / 4 };
  });

/**
 * Internet de mentira: repassa os pacotes entre a chamada e o relay e, quando `kbps` é
 * definido, só deixa subir essa vazão (fila de 300 ms; o excesso se perde), como uma
 * conexão que piorou. O limitador do próprio navegador não age sobre a videochamada.
 */
async function narrowPipe(host, port) {
  const pipe = { kbps: 0, port: 0 };
  const clients = new Map();
  const server = createSocket("udp4");
  server.on("message", (msg, from) => {
    let c = clients.get(from.port);
    if (!c) {
      c = { up: createSocket("udp4"), freeAt: 0 };
      c.up.on("message", (m) => server.send(m, from.port, from.address));
      clients.set(from.port, c);
    }
    if (!pipe.kbps) return c.up.send(msg, port, host);
    const now = performance.now();
    const at = Math.max(now, c.freeAt);
    if (at - now > 300) return;
    c.freeAt = at + (msg.length * 8) / pipe.kbps;
    setTimeout(() => !pipe.closed && c.up.send(msg, port, host), c.freeAt - now);
  });
  await new Promise((ok) => server.bind(0, LAN, ok));
  pipe.port = server.address().port;
  pipe.close = () => {
    pipe.closed = true;
    server.close();
    for (const c of clients.values()) c.up.close();
  };
  return pipe;
}

async function call(title, guestDevice, guestLines, kbps = 0) {
  const { roomId, hostToken } = await createRoomViaDb();
  const pipes = kbps ? [] : null;
  let watch;
  try {
    const host = await enter(roomId, "Ana", `#k=${hostToken}`, {}, pipes);
    await host.getByText("Aguardando o outro participante").waitFor({ timeout: 20000 });
    const guest = await enter(roomId, "Bruno", "", guestDevice);
    await guest.locator("strong.text-lg").waitFor({ timeout: 45000 });
    const t0 = Date.now();
    const log = [];
    watch = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      report(host).then((r) => log.push(`${s}s degrau ${r.tier}, ${r.sentHeight}p a ${r.fps} fps, ${r.limitedBy}, ${(r.bweBps / 1e6).toFixed(1)} Mbps, perda ${r.lossRatio.toFixed(2)}`), () => {});
    }, 2000);
    await guest.locator('[data-tile="remote"] [data-rx-height="720"]').waitFor({ timeout: 15000 });
    check(`${title}: começa em 720p`, true);
    const up = await guest
      .locator('[data-tile="remote"] [data-rx-height="1080"]')
      .waitFor({ timeout: 45000 })
      .then(() => true, () => false);
    check(`${title}: o computador sobe sozinho para 1080p (${Math.round((Date.now() - t0) / 1000)} s)`, up, JSON.stringify(await report(host)));
    await host.waitForTimeout(8000);
    let [atGuest, atHost] = await Promise.all([received(guest), received(host)]);
    if (up && atGuest.lines !== 1080) {
      // A rede oscilou de verdade: o app tem de voltar sozinho para 1080p.
      console.log(`  oscilou e recuou:\n    ${log.join("\n    ")}`);
      await guest.locator('[data-tile="remote"] [data-rx-height="1080"]').waitFor({ timeout: 75000 }).catch(() => {});
      await host.waitForTimeout(8000);
      [atGuest, atHost] = await Promise.all([received(guest), received(host)]);
      console.log(`  de volta a ${atGuest.lines}p aos ${Math.round((Date.now() - t0) / 1000)} s`);
    }
    const [h, g] = await Promise.all([report(host), report(guest)]);
    console.log(`  Ana envia ${h.sentHeight}p a ${h.fps} fps (limite: ${h.limitedBy}, rede ${(h.bweBps / 1e6).toFixed(1)} Mbps) | Bruno envia ${g.sentHeight}p a ${g.fps} fps (limite: ${g.limitedBy})`);
    check(`${title}: 1080p estável e fluido no outro lado`, atGuest.lines === 1080 && atGuest.fps >= 20, JSON.stringify(atGuest));
    check(`${title}: o outro lado manda ${guestLines}p`, atHost.lines === guestLines && atHost.fps >= 18, JSON.stringify(atHost));
    if (kbps) {
      for (const p of pipes) p.kbps = kbps;
      const down = await guest
        .locator('[data-tile="remote"] [data-rx-height="720"], [data-tile="remote"] [data-rx-height="360"]')
        .waitFor({ timeout: 40000 })
        .then(() => true, () => false);
      check(`${title}: internet caiu para ${kbps} kbps e a imagem desceu sozinha`, down, JSON.stringify(await report(host)));
      await host.waitForTimeout(20000);
      const after = await received(guest);
      const r = await report(host);
      console.log(`  depois do aperto: chega ${after.lines}p a ${after.fps} fps (degrau ${r.tier}, limite: ${r.limitedBy}, rede ${(r.bweBps / 1e6).toFixed(1)} Mbps)`);
      check(`${title}: 20 s depois segue com vídeo e não voltou a insistir em 1080p`, after.lines > 0 && after.lines < 1080 && after.fps >= 10, JSON.stringify(after));
    }
    if (process.env.FOTO) await host.screenshot({ path: `${process.env.FOTO}-${guestLines}.png` });
  } finally {
    clearInterval(watch);
    for (const p of pipes ?? []) p.close();
    await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  }
}

// Uma por vez: duas chamadas em 1080p no mesmo PC disputariam o processador.
try {
  if (!process.env.SO_APERTO) await call("PC com PC", {}, 1080);
  await call("PC com celular", PHONE, 720, process.env.RELAY === "1" ? 900 : 0);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await browser.close();
}
summary("Full HD");
