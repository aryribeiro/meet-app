import { createHmac } from "node:crypto";
import { authRoom, json, prepareLight, readBody, unauthorized } from "@/lib/server/http";
import { ROOM_MAX_LIFE_MS } from "@/lib/shared/constants";

export const runtime = "nodejs";

// STUN público gratuito. TURN entra SOMENTE se o operador configurou credenciais
// próprias no ambiente, e só é entregue a quem prova estar numa sala.
const STUN: RTCIceServer = {
  urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"],
};

/**
 * Relay próprio (coturn, use-auth-secret): usuário = "validade:participante" e
 * senha = assinatura dele com o segredo. O participante é sempre o mesmo para o
 * mesmo token de sala: o coturn conta a cota por ele, e pedir de novo não abre outra.
 */
function temporaryLogin(secret: string, roomToken: string): { username: string; credential: string } {
  const expires = Math.floor((Date.now() + ROOM_MAX_LIFE_MS) / 1000);
  const participant = createHmac("sha256", secret).update(roomToken).digest("hex").slice(0, 16);
  const username = `${expires}:${participant}`;
  return { username, credential: createHmac("sha1", secret).update(username).digest("base64") };
}

/**
 * TURN_URL aceita vários endereços separados por vírgula: mais caminhos passam por mais
 * redes, e o servidor principal e a reserva vão juntos (o segredo é o mesmo nos dois). O
 * navegador usa o que estiver vivo. Sem TURN_SECRET, vale um login fixo do ambiente.
 */
function turnServer(roomToken: string): RTCIceServer | null {
  const { TURN_URL, TURN_SECRET, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  const urls = (TURN_URL ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  const { username, credential } = TURN_SECRET
    ? temporaryLogin(TURN_SECRET, roomToken)
    : { username: TURN_USERNAME, credential: TURN_CREDENTIAL };
  return urls.length > 0 && username && credential ? { urls, username, credential } : null;
}

/** Anônimo: só STUN e a informação de que existe relay (a pré-chamada usa isso). */
export async function GET(): Promise<Response> {
  return json({ iceServers: [STUN], relayAvailable: Boolean(process.env.TURN_URL) });
}

/**
 * Participante (token de sala): servidores completos. A credencial TURN precisa
 * chegar ao navegador (é como o WebRTC funciona), mas nunca a um estranho — senão
 * qualquer um gasta a cota de retransmissão do operador.
 */
export async function POST(req: Request): Promise<Response> {
  await prepareLight();
  const body = await readBody(req);
  const roomId = body["roomId"];
  if (typeof roomId !== "string" || !(await authRoom(roomId, body["token"]))) {
    return unauthorized();
  }
  const turn = turnServer(String(body["token"]));
  return json({ iceServers: turn ? [STUN, turn] : [STUN], relayAvailable: turn !== null });
}
