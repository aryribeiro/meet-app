// Instalação nova (banco vazio): com a senha inicial, o servidor não deixa criar sala.
// Sobe o app compilado (`npm run build` antes) com um banco LOCAL descartável —
// nunca toca no banco real.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { api, check, summary } from "./_helpers.mjs";

const PORT = 3100;
process.env.BASE_URL = `http://127.0.0.1:${PORT}`;

const env = { ...process.env };
env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), "meet-seed-")), "t.db").replaceAll("\\", "/")}`;
env.TURSO_AUTH_TOKEN = randomUUID();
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

  r = await post("/api/operator/password", { token, newPassword: randomUUID() });
  check("troca da senha aceita", r.status === 200);
  r = await post("/api/rooms", { token });
  check("depois da troca, cria sala", r.status === 200 && typeof r.data?.roomId === "string");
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
