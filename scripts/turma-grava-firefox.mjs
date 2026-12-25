// O admin grava no Firefox: ele é avisado de que não chega a 30 quadros por segundo e, se
// insistir, sai .webm em 1080p. Os quadros são só informados. SAIDA=pasta guarda o vídeo.
// No servidor local, use o endereço de rede do computador: o Firefox recusa o 127.0.0.1.
//   BASE_URL=https://... node scripts/turma-grava-firefox.mjs
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox } from "playwright";
import { api, check, createRoomViaDb, loadEnv, summary } from "../tests/_helpers.mjs";

loadEnv();
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const OUT = process.env.SAIDA ?? mkdtempSync(join(tmpdir(), "turma-ff-"));
await api("/api/rooms/acorda");
const { roomId, hostToken } = await createRoomViaDb(null, { turma: true });
const browser = await firefox.launch({
  headless: !process.env.JANELA,
  firefoxUserPrefs: { "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true, "media.autoplay.default": 0, "media.peerconnection.ice.loopback": true },
});
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage();
  let accept = false;
  const asked = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    void (accept ? d.accept() : d.dismiss());
  });
  await page.goto(`${BASE}/sala/${roomId}#k=${hostToken}&s=${randomBytes(32).toString("hex")}`);
  await page.getByPlaceholder("Como os outros vão te ver").fill("Admin de teste");
  await page.locator("button:enabled", { hasText: "Entrar na reunião" }).click({ timeout: 20000 });
  await page.locator('main[data-turma-state="connected"]').waitFor({ timeout: 30000 });
  await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1920, height: 1080 });
    const x = c.getContext("2d");
    let n = 0;
    const w = new Worker(URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),33)"])));
    w.onmessage = () => {
      x.fillStyle = "#fff";
      x.fillRect(0, 0, 1920, 1080);
      x.fillStyle = "#111";
      x.font = "40px sans-serif";
      for (let l = 0; l < 24; l++) x.fillText(`Linha ${l}: a gravação precisa manter esta letra legível. Quadro ${n}`, 60, 60 + l * 42);
      n++;
    };
    return window.__turmaQA.startScreen(c.captureStream(30));
  });
  await page.locator("[data-turma-webcam] video").waitFor({ timeout: 15000 });
  const start = page.getByRole("button", { name: "Gravar a reunião no meu computador" });
  await start.click();
  await page.waitForTimeout(1000);
  check("avisa que o Chrome e o Edge gravam a 30", /menos de 30 .*Chrome/.test(asked[0] ?? ""), asked.join(" | "));
  check("quem desiste não grava", (await page.locator("[data-turma-recording]").count()) === 0);
  accept = true;
  await start.click();
  await page.locator("[data-turma-recording]").waitFor({ timeout: 10000 });
  await page.waitForTimeout(10000);
  const download = page.waitForEvent("download", { timeout: 30000 });
  await page.getByRole("button", { name: "Parar de gravar" }).click();
  const file = join(OUT, "firefox.webm");
  await (await download).saveAs(file);
  const out = spawnSync("ffmpeg", ["-hide_banner", "-i", file, "-vf", "mpdecimate=hi=64:lo=32:frac=0.0001", "-af", "volumedetect", "-fps_mode", "passthrough", "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const frames = Number([...out.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1] ?? 0);
  const secs = [...out.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].at(-1)?.slice(1).reduce((s, v) => s * 60 + Number(v), 0) ?? 0;
  const size = /Video: (\w+).*?(\d{3,4}x\d{3,4})/.exec(out);
  check(`${size?.[1]} ${size?.[2]}: ${(frames / secs).toFixed(1)} quadros diferentes por segundo em ${secs.toFixed(0)} s`, size?.[2] === "1920x1080" && frames > 0 && secs >= 9, out.slice(-300));
  spawnSync("ffmpeg", ["-y", "-ss", "5", "-i", file, "-frames:v", "1", join(OUT, "firefox.png")]);
} catch (err) {
  check("roteiro completo", false, String(err));
} finally {
  await api(`/api/rooms/${roomId}/end`, { method: "POST", body: { token: hostToken } });
  await browser.close();
}
summary("Gravação no Firefox");
