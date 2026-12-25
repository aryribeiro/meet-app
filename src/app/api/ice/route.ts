import { createHmac } from "node:crypto";
import { connect } from "node:net";
import { authRoom, json, prepareLight, readBody, unauthorized } from "@/lib/server/http";
import { ROOM_MAX_LIFE_MS } from "@/lib/shared/constants";

export const runtime = "nodejs";
/** Quanto esperar o relay próprio responder antes de entregar a reserva. */
const RELAY_CHECK_MS = 1200;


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

/** Aceita várias URLs separadas por vírgula: quanto mais caminhos, mais redes hostis passam. */
function relayEntry(url?: string, username?: string, credential?: string): RTCIceServer | null {
  const urls = (url ?? "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  return urls.length > 0 && username && credential ? { urls, username, credential } : null;
}

/** O relay próprio atende? Basta abrir a porta TCP dele. */
function answers(urls: string[]): Promise<boolean> {
  const tcp = urls.find((u) => u.includes("transport=tcp"));
  const target = tcp?.match(/^turns?:([^:?]+):(\d+)/);
  if (!target) return Promise.resolve(true); // sem porta TCP não há como conferir
  return new Promise((resolve) => {
    const socket = connect({ host: target[1], port: Number(target[2]) });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(RELAY_CHECK_MS, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/**
 * Com TURN_SECRET, usa o relay próprio; se ele não atende, a reserva
 * (TURN_RESERVE_URL). Nunca os dois juntos: o navegador poderia preferir a reserva
 * e gastar a cota dela. Sem TURN_SECRET, TURN_URL é de um provedor com login fixo.
 */
async function turnServer(roomToken: string): Promise<RTCIceServer | null> {
  const { TURN_URL, TURN_SECRET, TURN_RESERVE_URL, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  if (!TURN_SECRET) return relayEntry(TURN_URL, TURN_USERNAME, TURN_CREDENTIAL);
  const login = temporaryLogin(TURN_SECRET, roomToken);
  const own = relayEntry(TURN_URL, login.username, login.credential);
  if (own && (await answers(own.urls as string[]))) return own;
  const reserve = relayEntry(TURN_RESERVE_URL, TURN_USERNAME, TURN_CREDENTIAL);
  if (reserve) console.warn("[relay] próprio fora do ar: entregando a reserva");
  return reserve ?? own;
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
  const turn = await turnServer(String(body["token"]));
  return json({ iceServers: turn ? [STUN, turn] : [STUN], relayAvailable: turn !== null });
}
