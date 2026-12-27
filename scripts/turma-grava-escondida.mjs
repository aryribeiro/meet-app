// O professor grava e vai para outra aba. O Playwright finge que toda página está à vista;
// por isso o Chrome do professor é aberto aqui sem ele, e comandado direto pelo protocolo.
//   BASE_URL=https://... node scripts/turma-grava-escondida.mjs
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9333;
const dir = mkdtempSync(join(tmpdir(), "turma-aba-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const key = randomBytes(32).toString("hex");
const fake = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=30", "--autoplay-policy=no-user-gesture-required"];
const chrome = spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${join(dir, "perfil")}`, "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", ...fake, "about:blank"], { stdio: "ignore" });
const browser = await chromium.launch({ args: fake });
let ws;
try {
  let tab;
  for (let i = 0; i < 40 && !tab; i++) {
    tab = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === "page"), () => null);
    if (!tab) await sleep(250);
  }
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const waiting = new Map();
  let n = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method, params = {}) => new Promise((r) => (waiting.set(++n, r), ws.send(JSON.stringify({ id: n, method, params }))));
  const run = async (fn, ...args) => {
    const m = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails.text));
    return m.result?.result?.value;
  };
  const until = async (fn, ...args) => {
    for (let i = 0; i < 80; i++) {
      if (await run(fn, ...args).catch(() => false)) return true;
      await sleep(400);
    }
    throw new Error(`não aconteceu: ${fn}`);
  };

  await send("Page.navigate", { url: `${BASE}/sala/${roomId}#k=${hostToken}&s=${key}` });
  await until(() => {
    const i = document.querySelector('input[placeholder="Como os outros vão te ver"]');
    if (!i) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Professora");
    i.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  });
  await until(() => {
    const b = [...document.querySelectorAll("button:enabled")].find((x) => x.textContent.includes("Entrar na reunião"));
    b?.click();
    return Boolean(b);
  });
  await until(() => document.querySelector('main[data-turma-state="connected"]') !== null);
  for (const i of [1, 2]) {
    const page = await (await browser.newContext({ permissions: ["camera", "microphone"] })).newPage();
    await page.goto(`${BASE}/sala/${roomId}#s=${key}`);
    await page.getByPlaceholder("Como os outros vão te ver").fill(`Aluno ${i}`);
    await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
    await page.getByRole("button", { name: "Abrir meu microfone" }).click({ timeout: 30000 });
  }
  await until(() => document.querySelector('[data-turma-count="3"]') !== null);
  await run(async () => {
    window.showSaveFilePicker = async (o) => (window.__arquivo = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true }));
    document.querySelector('button[aria-label="Gravar a reunião no meu computador"]').click();
  });
  await until(() => document.querySelector('button[aria-label="Parar de gravar"]') !== null);
  await sleep(5000);
  const hiddenFrom = 5;
  await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" });
  await sleep(1500);
  const state = await run(() => document.visibilityState);
  check(`a aba do professor está escondida de verdade: ${state}`, state === "hidden");
  await sleep(Number(process.env.SEG ?? 25) * 1000);
  const still = await run(() => document.visibilityState);
  await run(() => document.querySelector('button[aria-label="Parar de gravar"]').click());
  await until(() => document.body.innerText.includes("Gravação salva"));
  const b64 = await run(async () => {
    const f = await window.__arquivo.getFile();
    return new Promise((r) => {
      const d = new FileReader();
      d.onload = () => r(d.result.split(",")[1]);
      d.readAsDataURL(f);
    });
  });
  const file = join(dir, "escondida.mp4");
  writeFileSync(file, Buffer.from(b64, "base64"));
  // Quadros por segundo e imagem parada, só no trecho em que a aba estava escondida.
  const out = spawnSync("ffmpeg", ["-hide_banner", "-ss", String(hiddenFrom + 2), "-i", file, "-vf", "freezedetect=n=0.0001:d=1.5,mpdecimate=hi=64:lo=32:frac=0.0001", "-af", "volumedetect", "-fps_mode", "passthrough", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const frames = Number([...out.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1] ?? 0);
  const secs = [...out.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].at(-1)?.slice(1).reduce((s, v) => s * 60 + Number(v), 0) ?? 0;
  const frozen = [...out.matchAll(/freeze_duration: ([\d.]+)/g)].map((m) => m[1]);
  const loud = Number(/max_volume: (-?[\d.]+)/.exec(out)?.[1] ?? -99);
  check(`escondida (${still}), continua gravando: ${(frames / secs).toFixed(1)} quadros diferentes por segundo em ${secs.toFixed(0)} s, congelou ${JSON.stringify(frozen)}, som ${loud} dB`, frames / secs >= 20 && !frozen.length && loud > -50 && still === "hidden");
  spawnSync("ffmpeg", ["-y", "-ss", "15", "-i", file, "-frames:v", "1", join(process.env.SAIDA ?? dir, "escondida.png")]);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  ws?.close();
  chrome.kill();
  await browser.close();
}
summary("Gravação com a aba escondida");
