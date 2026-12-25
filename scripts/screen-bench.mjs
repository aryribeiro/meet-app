// Mede o compartilhamento de tela pelo relay de verdade: quadros por segundo que
// CHEGAM, atraso de cada quadro (carimbo desenhado na imagem) e nitidez (QP).
// Junto vai uma câmera 720p, como numa chamada.
//
//   TURN_URL=... TURN_SECRET_FILE=... node scripts/screen-bench.mjs [variantes]
//   variante = nome:conteudo:fps:dica:kbps:codec:camera
//   conteudo = aula (rola 0,7 s, para 1,3 s, mouse sempre andando) | texto (rola sem parar) | video
//   camera   = hd (720p, 1,2 Mbps) | mini (360p, 300 kbps)
//   LADO=1920x1080  SECONDS=8  CANAL=chrome (navegador instalado)  JITTER=0 (ms de espera)  JANELA=1 (com placa de vídeo)
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const shared = readFileSync(process.env.TURN_SECRET_FILE, "utf8").trim();
const username = `${Math.floor(Date.now() / 1000) + 3600}:bench`;
const server = {
  urls: process.env.TURN_URL.split(","),
  username,
  credential: createHmac("sha1", shared).update(username).digest("base64"),
};
const [W, H] = (process.env.LADO ?? "1920x1080").split("x").map(Number);
const SECONDS = Number(process.env.SECONDS ?? 8);
const variants = process.argv.slice(2);
if (variants.length === 0) variants.push("hoje:aula:15:detail:1500:VP8:hd");

const browser = await chromium.launch({
  channel: process.env.CANAL || undefined,
  headless: process.env.JANELA !== "1",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const context = await browser.newContext({ permissions: ["camera"] });
// getUserMedia só existe em endereço seguro; a página é interceptada e fica vazia.
await context.route("https://bench.invalid/", (r) => r.fulfill({ contentType: "text/html", body: "<body>" }));

for (const v of variants) {
  const [name, content, fps, hint, kbps, codec, camera = "hd"] = v.split(":");
  const page = await context.newPage();
  await page.goto("https://bench.invalid/");
  const r = await page.evaluate(
    async ({ server, W, H, seconds, content, fps, hint, kbps, codec, camera, jitter }) => {
      const BITS = 20;
      const CELL = 32;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      // "Documento" comprido, com letra de tamanho normal, que rola sem parar.
      const doc = new OffscreenCanvas(W, H * 3);
      const d = doc.getContext("2d");
      d.fillStyle = "#fff";
      d.fillRect(0, 0, W, H * 3);
      d.font = "16px Arial";
      for (let y = 20, n = 1; y < H * 3; y += 22, n++) {
        d.fillStyle = n % 7 ? "#222" : "#1a56db";
        d.fillText(`${n} ${"A reunião continua com texto pequeno e legível na tela. ".repeat(5)}`, 20, y);
      }
      let t0 = performance.now();
      const paint = () => {
        const t = performance.now() - t0;
        if (content === "video") {
          for (let i = 0; i < 12; i++) {
            const g = ctx.createLinearGradient(0, (H / 12) * i, W, (H / 12) * (i + 1));
            g.addColorStop(0, `hsl(${(t / 10 + i * 40) % 360} 80% 50%)`);
            g.addColorStop(1, `hsl(${(t / 7 + i * 90) % 360} 80% 30%)`);
            ctx.fillStyle = g;
            ctx.fillRect(0, (H / 12) * i, W, H / 12 + 1);
          }
          for (let i = 0; i < 60; i++) {
            ctx.fillStyle = `hsl(${i * 6} 90% 60%)`;
            ctx.beginPath();
            ctx.arc(((i * 137 + t / 3) % W), ((i * 91 + t / (4 + (i % 5))) % H), 40, 0, 7);
            ctx.fill();
          }
        } else {
          // Pixels inteiros, como a rolagem real. "aula": 350 px em 0,7 s e pausa.
          const cycle = Math.floor(t / 2000);
          const px = content === "aula" ? cycle * 350 + Math.min(1, (t % 2000) / 700) * 350 : t * 0.5;
          ctx.drawImage(doc, 0, Math.round(px) % (H * 2), W, H, 0, 0, W, H);
          ctx.fillStyle = "#e11";
          ctx.fillRect(W / 2 + Math.sin(t / 500) * 400, H / 2 + Math.cos(t / 700) * 300, 14, 20);
        }
        const stamp = Math.round(performance.now()) % 2 ** BITS;
        for (let b = 0; b < BITS; b++) {
          ctx.fillStyle = (stamp >> b) & 1 ? "#fff" : "#000";
          ctx.fillRect(b * CELL, 0, CELL, CELL);
        }
        requestAnimationFrame(paint);
      };
      paint();

      const cfg = { iceServers: [server], iceTransportPolicy: "relay" };
      const a = new RTCPeerConnection(cfg);
      const b = new RTCPeerConnection(cfg);
      a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
      b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
      const cam = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
      const camSender = a.addTrack(cam.getVideoTracks()[0], cam);
      const screen = canvas.captureStream(Number(fps));
      const track = screen.getVideoTracks()[0];
      track.contentHint = hint;
      const tx = a.addTransceiver(track, { direction: "sendonly", streams: [screen] });
      const caps = RTCRtpSender.getCapabilities("video").codecs;
      const wanted = caps.filter((c) => c.mimeType.toUpperCase() === `VIDEO/${codec}`);
      if (wanted.length === 0) return { error: `sem ${codec}` };
      tx.setCodecPreferences([...wanted, ...caps.filter((c) => !wanted.includes(c))]);
      const video = document.createElement("video");
      video.muted = true;
      video.autoplay = true;
      document.body.append(video);
      b.ontrack = (e) => {
        if (jitter !== null) e.receiver.jitterBufferTarget = jitter;
        if (e.streams[0]?.id === screen.id) video.srcObject = e.streams[0];
      };
      await a.setLocalDescription();
      await b.setRemoteDescription(a.localDescription);
      await b.setLocalDescription();
      await a.setRemoteDescription(b.localDescription);
      const mini = camera === "mini";
      for (const [s, max] of [[camSender, mini ? 300_000 : 1_200_000], [tx.sender, Number(kbps) * 1000]]) {
        const p = s.getParameters();
        p.degradationPreference = "maintain-resolution";
        for (const e of p.encodings) {
          e.maxBitrate = max;
          if (s === camSender && mini) e.scaleResolutionDownBy = 2;
        }
        await s.setParameters(p);
      }
      const probe = new OffscreenCanvas(BITS * CELL, CELL).getContext("2d", { willReadFrequently: true });
      const delays = [];
      let measuring = false;
      let last = 0;
      let worstGap = 0;
      let seen = 0;
      const onFrame = () => {
        if (measuring) {
          const now = performance.now();
          if (last) worstGap = Math.max(worstGap, now - last);
          last = now;
        }
        // Ler o carimbo custa caro: um a cada 6 quadros, para não atrapalhar a medição.
        if (measuring && ++seen % 6 === 0) {
          const k = video.videoWidth / W;
          probe.drawImage(video, 0, 0, BITS * CELL * k, CELL * k, 0, 0, BITS * CELL, CELL);
          const px = probe.getImageData(0, CELL / 2, BITS * CELL, 1).data;
          let stamp = 0;
          for (let i = 0; i < BITS; i++) if (px[(i * CELL + CELL / 2) * 4] > 127) stamp += 2 ** i;
          delays.push((Math.round(performance.now()) - stamp + 2 ** BITS) % 2 ** BITS);
        }
        video.requestVideoFrameCallback(onFrame);
      };
      video.requestVideoFrameCallback(onFrame);
      const read = async () => {
        const out = {};
        (await tx.sender.getStats()).forEach((s) => {
          if (s.type === "outbound-rtp") Object.assign(out, s);
          if (s.type === "codec") out.codec = s.mimeType;
          if (s.type === "media-source") out.sourceFrames = s.frames;
          if (s.type === "candidate-pair" && s.nominated) out.bwe = s.availableOutgoingBitrate;
        });
        const rx = b.getTransceivers().find((x) => x.receiver.track.id === video.srcObject?.getVideoTracks()[0]?.id);
        (await rx.receiver.getStats()).forEach((s) => {
          if (s.type === "inbound-rtp") {
            out.decoded = s.framesDecoded;
            out.wait = s.jitterBufferDelay;
            out.emitted = s.jitterBufferEmittedCount;
          }
        });
        return out;
      };
      await new Promise((x) => setTimeout(x, 7000)); // estimativa de rede sobe
      const s0 = await read();
      measuring = true;
      const m0 = performance.now();
      await new Promise((x) => setTimeout(x, seconds * 1000));
      measuring = false;
      const secs = (performance.now() - m0) / 1000;
      const s1 = await read();
      a.close();
      b.close();
      delays.sort((x, y) => x - y);
      const enc = s1.framesEncoded - s0.framesEncoded;
      return {
        fps: (s1.decoded - s0.decoded) / secs,
        encFps: enc / secs,
        shown: seen / secs,
        wait: ((s1.wait - s0.wait) / (s1.emitted - s0.emitted)) * 1000,
        worstGap,
        source: (s1.sourceFrames - s0.sourceFrames) / secs,
        p50: delays[delays.length >> 1],
        p95: delays[Math.floor(delays.length * 0.95)],
        kbps: ((s1.bytesSent - s0.bytesSent) * 8) / secs / 1000,
        size: `${s1.frameWidth}x${s1.frameHeight}`,
        qp: (s1.qpSum - s0.qpSum) / enc,
        encMs: ((s1.totalEncodeTime - s0.totalEncodeTime) / enc) * 1000,
        limit: s1.qualityLimitationReason,
        impl: s1.encoderImplementation,
        codec: s1.codec,
        bwe: s1.bwe / 1e6,
      };
    },
    { server, W, H, seconds: SECONDS, content, fps, hint, kbps, codec, camera, jitter: process.env.JITTER ? Number(process.env.JITTER) : null },
  );
  await page.close();
  console.log(
    r.error
      ? `${name.padEnd(14)} ${r.error}`
      : `${name.padEnd(14)} ${content} | gerados ${r.source.toFixed(0)}, enviados ${r.encFps.toFixed(0)}, CHEGAM ${r.fps.toFixed(1)} fps, exibidos ${r.shown.toFixed(0)} | atraso ${r.p50} ms (p95 ${r.p95}, ${r.wait.toFixed(0)} de espera) | maior parada ${r.worstGap.toFixed(0)} ms | ${r.size} | ${r.kbps.toFixed(0)} kbps | QP ${r.qp.toFixed(0)} | codifica ${r.encMs.toFixed(0)} ms | limite: ${r.limit} | ${r.codec} ${r.impl} | rede ${r.bwe?.toFixed(1)} Mbps`,
  );
}
await browser.close();
