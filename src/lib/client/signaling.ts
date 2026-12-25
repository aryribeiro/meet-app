// Camada SIGNALING: caixa de correio no Turso via API routes + polling HTTP.
// Nenhuma outra camada conhece HTTP; nenhuma feature futura deve tocar aqui.
import { POLL_INTERVAL_MS, POLL_SLOW_AFTER_MS, POLL_SLOW_INTERVAL_MS } from "@/lib/shared/constants";

export type SignalPayload =
  | { kind: "description"; description: RTCSessionDescriptionInit }
  | { kind: "candidate"; candidate: RTCIceCandidateInit | null }
  | { kind: "bye" };

interface SignalingOptions {
  roomId: string;
  token: string;
  /** O próximo sinal só é entregue quando este termina. */
  onMessage: (payload: SignalPayload) => Promise<void>;
  onPeerJoined: () => void;
  /** A sala não existe mais no servidor (encerrada ou vencida). */
  onDead: () => void;
}

/**
 * Canal de sinalização com controle explícito de polling:
 * - `wake()` liga o polling (handshake/renegociação);
 * - `sleep()` desliga quando a conexão P2P estabelece (economia do free tier);
 * - espera longa só espaça o polling; o canal nunca morre por demora.
 */
export class SignalingChannel {
  private cursor = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private closed = false;
  private startedAt = Date.now();
  private peerSeen = false;
  // Backoff exponencial em falha de rede/servidor: 1s → 2s → 4s → 8s (teto),
  // com jitter para dessincronizar os dois peers; volta a 1s no primeiro sucesso.
  private delay = POLL_INTERVAL_MS;
  private readonly opts: SignalingOptions;
  /** Última descrição em envio: os candidatos dela esperam por ela. */
  private descriptionSent: Promise<void> = Promise.resolve();

  constructor(opts: SignalingOptions) {
    this.opts = opts;
  }

  /**
   * Envia um sinal. A descrição sempre chega ANTES dos candidatos dela: candidato que
   * chega primeiro é descartado pelo outro lado, e a chamada nunca conecta.
   */
  post(payload: SignalPayload): Promise<void> {
    if (payload.kind === "bye") return this.deliver(payload);
    const sent = this.descriptionSent.then(() => this.deliver(payload));
    if (payload.kind === "description") this.descriptionSent = sent;
    return sent;
  }

  /** Nunca rejeita. Falha passageira (rede, 5xx) tem mais duas tentativas. */
  private async deliver(payload: SignalPayload): Promise<void> {
    for (let attempt = 1; attempt <= 3 && !this.closed; attempt++) {
      try {
        const res = await fetch(`/api/rooms/${this.opts.roomId}/signal`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token: this.opts.token, payload: JSON.stringify(payload) }),
        });
        if (res.status === 401 || res.status === 404) this.die();
        if (res.status < 500) return;
      } catch {
        // rede oscilou
      }
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 500));
    }
  }

  /** Polling ligado agora? (QA: prova que voltou a dormir após renegociar) */
  get isPolling(): boolean {
    return this.polling;
  }

  /** Liga o polling (idempotente). */
  wake(): void {
    if (this.closed || this.polling) return;
    this.polling = true;
    this.startedAt = Date.now();
    this.delay = POLL_INTERVAL_MS; // ciclo novo começa sem backoff acumulado
    void this.loop();
  }

  /** Desliga o polling (conexão estabelecida — economia de invocações). */
  sleep(): void {
    this.polling = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  close(): void {
    this.closed = true;
    this.sleep();
  }

  private die(): void {
    if (this.closed) return;
    this.close();
    this.opts.onDead();
  }

  private async loop(): Promise<void> {
    if (this.closed || !this.polling) return;
    try {
      const res = await fetch(
        `/api/rooms/${this.opts.roomId}/signal?after=${this.cursor}`,
        { cache: "no-store", headers: { "x-room-token": this.opts.token } },
      );
      if (res.status === 401 || res.status === 404) {
        this.die();
        return;
      }
      if (res.ok) {
        this.delay = POLL_INTERVAL_MS; // sucesso zera o backoff
        const data: unknown = await res.json();
        const { messages, peerJoined } = data as {
          messages: Array<{ seq: number; payload: string }>;
          peerJoined: boolean;
        };
        if (peerJoined && !this.peerSeen) {
          this.peerSeen = true;
          this.startedAt = Date.now(); // chegou alguém: volta ao ritmo rápido
        }
        if (peerJoined) this.opts.onPeerJoined();
        for (const m of messages) {
          this.cursor = Math.max(this.cursor, m.seq);
          try {
            await this.opts.onMessage(JSON.parse(m.payload) as SignalPayload);
          } catch {
            // Payload malformado de peer com versão diferente: ignora, nunca derruba.
          }
        }
      } else {
        // 5xx/429: recua para não martelar o servidor.
        this.delay = Math.min(this.delay * 2, 8000);
      }
    } catch {
      // Rede oscilou: recua e tenta de novo.
      this.delay = Math.min(this.delay * 2, 8000);
    }
    if (this.polling && !this.closed) {
      const jitter = Math.floor(Math.random() * 300);
      const pace = Date.now() - this.startedAt > POLL_SLOW_AFTER_MS ? POLL_SLOW_INTERVAL_MS : 0;
      this.timer = setTimeout(() => void this.loop(), Math.max(this.delay, pace) + jitter);
    }
  }
}

/** Servidores de conexão da sala (STUN + relay que estiver no ar). Só para quem tem token. */
export function fetchIceServers(roomId: string, token: string): Promise<Response> {
  return fetch("/api/ice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ roomId, token }),
    cache: "no-store",
  });
}

/** Encerra a sala no servidor (mata o link para sempre). */
export async function endRoom(roomId: string, token: string): Promise<void> {
  try {
    await fetch(`/api/rooms/${roomId}/end`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
      keepalive: true, // permite disparar durante unload da página
    });
  } catch {
    // A limpeza lazy do servidor cobre o pior caso.
  }
}
