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

/** Sem TURN_SECRET, aceita usuário e senha fixos de um provedor. */
function turnServer(roomToken = ""): RTCIceServer | null {
  const turnUrl = process.env.TURN_URL;
  const secret = process.env.TURN_SECRET;
  const { username, credential } = secret
    ? temporaryLogin(secret, roomToken)
    : { username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL };
  if (!turnUrl || !username || !credential) return null;
  // TURN_URL aceita várias URLs separadas por vírgula (provedores entregam
  // variantes 80/443/tcp/tls — quanto mais caminhos, mais redes hostis passam).
  const urls = turnUrl
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  return { urls, username, credential };
}

/** Anônimo: só STUN e a informação de que existe relay (a pré-chamada usa isso). */
export async function GET(): Promise<Response> {
  return json({ iceServers: [STUN], relayAvailable: turnServer() !== null });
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
