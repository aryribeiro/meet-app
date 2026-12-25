// Instalação nova (banco vazio): com a senha inicial, o servidor não deixa criar sala.
// Sobe o app compilado (`npm run build` antes) com um banco LOCAL descartável —
// nunca toca no banco real.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@libsql/client";
import { api, check, summary } from "./_helpers.mjs";

const PORT = 3100;
process.env.BASE_URL = `http://127.0.0.1:${PORT}`;

const env = { ...process.env };
env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), "meet-seed-")), "t.db").replaceAll("\\", "/")}`;
env.TURSO_AUTH_TOKEN = randomUUID();
// Relay com segredo compartilhado (coturn use-auth-secret).
const RELAY_PORT = 3101;
env.TURN_URL = `turn:127.0.0.1:${RELAY_PORT},turn:127.0.0.1:${RELAY_PORT}?transport=tcp`;
env.TURN_SECRET = randomUUID();
// Reserva de outro provedor, usada só com o relay próprio fora do ar.
env.TURN_RESERVE_URL = "turn:reserva.invalid:80";
env.TURN_USERNAME = "reserva";
env.TURN_CREDENTIAL = randomUUID();
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORT)], { env, stdio: "ignore" });

const post = (path, body) => api(path, { method: "POST", body });

async function main() {
  for (let i = 0; i < 60; i++) {
    if (await fetch(process.env.BASE_URL).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const initial = Buffer.from("YWRtaW4xMjM=", "base64").toString();
  let r = await post("/api/operator/login", { password: initial });
  check("instalação nova aceita a senha inicial e avisa que precisa trocar", r.status === 200 && r.data?.mustChange === true);
  const token = r.data?.token;

  r = await post("/api/rooms", { token });
  check("com a senha inicial, criar sala é recusado (403)", r.status === 403, String(r.status));

  const nova = randomUUID();
  r = await post("/api/operator/password", { token, newPassword: nova });
  check("troca da senha aceita", r.status === 200);
  r = await post("/api/rooms", { token });
  check("depois da troca, cria sala", r.status === 200 && typeof r.data?.roomId === "string");
  const sala = r.data;
  const { rows } = await createClient({ url: env.TURSO_DATABASE_URL }).execute("SELECT expires_at - created_at AS vida FROM rooms");
  check("a sala não vence no meio da conversa: vale 24 h ou até encerrar", Number(rows[0]?.vida) === 24 * 3600 * 1000, String(rows[0]?.vida));

  const pedirRelay = async () =>
    (await post("/api/ice", { roomId: sala.roomId, token: sala.hostToken })).data?.iceServers?.filter((s) => s.username);
  const caido = await pedirRelay();
  check(
    "relay próprio fora do ar: entrega só a reserva",
    caido?.length === 1 && caido[0].username === "reserva" && caido[0].urls.join() === env.TURN_RESERVE_URL,
    JSON.stringify(caido?.map((s) => s.urls)),
  );
  const relay = createServer((s) => s.destroy()).listen(RELAY_PORT, "127.0.0.1");
  await new Promise((ok) => relay.once("listening", ok));
  relay.unref();
  const vivo = await pedirRelay();
  check(
    "relay próprio no ar: a reserva nunca vai junto",
    vivo?.length === 1 && vivo[0].username !== "reserva",
    JSON.stringify(vivo?.map((s) => s.urls)),
  );
  r = { data: sala };

  r = await post("/api/ice", { roomId: r.data?.roomId, token: r.data?.hostToken });
  const turn = r.data?.iceServers?.find((s) => s.username);
  const horas = (Number(turn?.username.split(":")[0]) - Date.now() / 1000) / 3600;
  check("credencial do relay vence em até 24 h", horas > 23 && horas <= 24, String(horas));
  const assinatura = createHmac("sha1", env.TURN_SECRET).update(turn?.username ?? "").digest("base64");
  check("credencial é a assinatura que o coturn confere", turn?.credential === assinatura);
  check("o segredo do relay nunca sai do servidor", !JSON.stringify(r.data).includes(env.TURN_SECRET));
  r = await post("/api/ice", { roomId: sala.roomId, token: sala.hostToken });
  const outro = r.data?.iceServers?.find((s) => s.username);
  const pessoa = (s) => s?.username.split(":")[1];
  check("pedir de novo não abre outra cota no relay", Boolean(pessoa(turn)) && pessoa(outro) === pessoa(turn));

  // Limite de tentativas por endereço (na Vercel o cabeçalho não pode ser forjado).
  const de = (ip, password) =>
    api("/api/operator/login", { method: "POST", body: { password }, headers: { "x-real-ip": ip } });
  const erros = [];
  for (let i = 0; i < 5; i++) erros.push((await de("203.0.113.7", "errada")).status);
  check("5 erros seguidos ainda respondem 401", erros.every((s) => s === 401), erros.join());
  check("o 6º é bloqueado (429)", (await de("203.0.113.7", "errada")).status === 429);
  check("bloqueado vale até para a senha certa", (await de("203.0.113.7", nova)).status === 429);
  check("outro endereço continua entrando", (await de("198.51.100.9", nova)).status === 200);
  for (let i = 0; i < 4; i++) await de("192.0.2.4", "errada");
  await de("192.0.2.4", nova);
  check("acertar zera a contagem", (await de("192.0.2.4", "errada")).status === 401);
  const rajada = await Promise.all(Array.from({ length: 12 }, () => de("192.0.2.99", "errada")));
  check("em rajada simultânea, só 5 são conferidas", rajada.filter((x) => x.status === 401).length <= 5);
}

main()
  .then(() => {
    server.kill();
    summary("Senha inicial");
  })
  .catch((err) => {
    server.kill();
    console.error("Erro fatal:", err);
    process.exit(1);
  });
