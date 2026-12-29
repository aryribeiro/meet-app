import { createHash } from "node:crypto";
import { createClient, type Client } from "@libsql/client";
import { LOGIN_WINDOW_MS, ROOM_MAX_LIFE_MS } from "@/lib/shared/constants";
import { hashPassword, verifyPassword } from "./auth";

// Cliente Turso singleton por instância de Function (reuso de conexão entre invocações
// quentes — otimização barata que o plano do projeto pede).
let client: Client | null = null;

export function db(): Client {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) {
    throw new Error("TURSO_DATABASE_URL / TURSO_AUTH_TOKEN ausentes no ambiente.");
  }
  client = createClient({ url, authToken });
  return client;
}

// Semente inicial da senha do operador (PROMPT.md, emenda 1): a constante abaixo é
// "admin123" em base64 e serve EXCLUSIVAMENTE para semear o hash PBKDF2 no banco na
// primeira migração. Nunca é usada como verificação; a verificação sempre compara
// contra o hash armazenado no Turso, que o operador troca no painel.
const OPERATOR_SEED_B64 = "YWRtaW4xMjM=";

let schemaReady: Promise<void> | null = null;

/** Garante schema + semente. Roda uma vez por cold start; idempotente. */
export function ensureSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    const c = db();
    // batch = uma viagem de rede só (latência importa: cada request de polling passa aqui).
    await c.batch(
      [
        // Operador do serviço: linha única. Senha só como hash+salt (nunca em claro).
        `CREATE TABLE IF NOT EXISTS operator (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          password_hash TEXT NOT NULL,
          salt TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
        // Sessões do painel do operador (token aleatório, expira).
        `CREATE TABLE IF NOT EXISTS operator_sessions (
          token TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )`,
        // Salas: host_token emitido na criação; guest_token preenchido na entrada do
        // convidado por UPDATE atômico (vaga única — rejeita o 3º participante).
        // password_hash/salt: senha opcional da sala (PBKDF2). expires_at: fim da
        // vida da sala que ninguém encerrou (last_activity ficou sem uso).
        `CREATE TABLE IF NOT EXISTS rooms (
          id TEXT PRIMARY KEY,
          password_hash TEXT,
          password_salt TEXT,
          host_token TEXT NOT NULL,
          guest_token TEXT,
          status TEXT NOT NULL DEFAULT 'open',
          created_at INTEGER NOT NULL,
          last_activity INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )`,
        // Caixa de correio da sinalização: SDP/ICE efêmeros. Linhas são apagadas
        // quando o destinatário confirma leitura (ack por seq) e na limpeza lazy.
        `CREATE TABLE IF NOT EXISTS signals (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id TEXT NOT NULL,
          sender TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS idx_signals_room ON signals(room_id, seq)`,
        // Tentativas de login do painel ainda não confirmadas (endereço só como hash).
        // Salas do modo turma. O que não está aqui é conversa a dois.
        `CREATE TABLE IF NOT EXISTS classes (
          room_id TEXT PRIMARY KEY,
          mics_locked INTEGER NOT NULL DEFAULT 0
        )`,
        // O que o professor decidiu sobre um aluno. Sem linha, ele segue a regra da turma.
        `CREATE TABLE IF NOT EXISTS class_people (
          room_id TEXT NOT NULL,
          person TEXT NOT NULL,
          mic INTEGER,
          removed INTEGER NOT NULL DEFAULT 0,
          joined INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (room_id, person)
        )`,
        `CREATE TABLE IF NOT EXISTS login_attempts (ip_hash TEXT NOT NULL, at INTEGER NOT NULL)`,
      ],
      "write",
    );
    // Colunas que vieram depois das tabelas: na segunda vez elas já existem.
    // Reunião marcada: `scheduled_at` = data e hora (0 = na hora); `started` = o admin já iniciou.
    for (const column of [
      "classes ADD COLUMN entry_locked",
      "classes ADD COLUMN chat_locked",
      "class_people ADD COLUMN joined",
      "rooms ADD COLUMN scheduled_at",
      "rooms ADD COLUMN started",
    ]) {
      await c.execute(`ALTER TABLE ${column} INTEGER NOT NULL DEFAULT 0`).catch((err: unknown) => {
        if (!/duplicate column/i.test(String(err))) throw err;
      });
    }

    // Semeia o operador se ainda não existir (primeira execução do app).
    const existing = await c.execute("SELECT id FROM operator WHERE id = 1");
    if (existing.rows.length === 0) {
      const seed = Buffer.from(OPERATOR_SEED_B64, "base64").toString("utf8");
      const { hash, salt } = await hashPassword(seed);
      await c.execute({
        sql: `INSERT OR IGNORE INTO operator (id, password_hash, salt, updated_at)
              VALUES (1, ?, ?, ?)`,
        args: [hash, salt, Date.now()],
      });
    }
  })();
  return schemaReady;
}

/** O operador ainda usa a senha semente (que está no código público)? */
export async function operatorStillInitial(): Promise<boolean> {
  const res = await db().execute("SELECT password_hash, salt FROM operator WHERE id = 1");
  const row = res.rows[0];
  if (!row) return false;
  return verifyPassword(Buffer.from(OPERATOR_SEED_B64, "base64").toString("utf8"), {
    hash: String(row["password_hash"]),
    salt: String(row["salt"]),
  });
}

/** A Vercel sobrescreve x-real-ip: o visitante não consegue forjar. */
function addressHash(req: Request): string {
  return createHash("sha256").update(req.headers.get("x-real-ip") ?? "local").digest("hex");
}

/**
 * Anota a tentativa ANTES de conferir a senha e devolve quantas há na janela —
 * assim uma rajada simultânea também é contada.
 */
export async function registerLoginAttempt(req: Request): Promise<number> {
  const ip = addressHash(req);
  const now = Date.now();
  const [, count] = await db().batch(
    [
      { sql: "INSERT INTO login_attempts (ip_hash, at) VALUES (?, ?)", args: [ip, now] },
      {
        sql: "SELECT COUNT(*) AS n FROM login_attempts WHERE ip_hash = ? AND at > ?",
        args: [ip, now - LOGIN_WINDOW_MS],
      },
    ],
    "write",
  );
  return Number(count?.rows[0]?.["n"] ?? 0);
}

export async function clearLoginAttempts(req: Request): Promise<void> {
  await db().execute({ sql: "DELETE FROM login_attempts WHERE ip_hash = ?", args: [addressHash(req)] });
}

/**
 * Limpeza lazy (Vercel Hobby não tem cron de alta frequência): apaga sinalização de
 * salas mortas e as próprias salas expiradas/encerradas. Chamada em toda rota de API —
 * são dois DELETEs baratos e mantém a promessa de retenção zero.
 */
export async function lazyCleanup(): Promise<void> {
  const now = Date.now();
  const c = db();
  await c.batch(
    [
      {
        sql: `DELETE FROM signals WHERE room_id IN (
                SELECT id FROM rooms WHERE status = 'ended' OR expires_at < ? OR MAX(created_at, scheduled_at) < ?
              ) OR room_id NOT IN (SELECT id FROM rooms)`,
        args: [now, now - ROOM_MAX_LIFE_MS],
      },
      {
        sql: `DELETE FROM rooms WHERE status = 'ended' OR expires_at < ? OR MAX(created_at, scheduled_at) < ?`,
        args: [now, now - ROOM_MAX_LIFE_MS],
      },
      { sql: `DELETE FROM classes WHERE room_id NOT IN (SELECT id FROM rooms)`, args: [] },
      { sql: `DELETE FROM class_people WHERE room_id NOT IN (SELECT id FROM rooms)`, args: [] },
      { sql: `DELETE FROM operator_sessions WHERE expires_at < ?`, args: [now] },
      { sql: `DELETE FROM login_attempts WHERE at < ?`, args: [now - LOGIN_WINDOW_MS] },
    ],
    "write",
  );
}
