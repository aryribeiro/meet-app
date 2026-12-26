import { backoff } from "@/lib/shared/backoff";

/** Espera a vez da próxima tentativa; se a internet voltar antes, tenta logo. */
export function waitRetry(attempt: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", soon);
      resolve();
    };
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(done, backoff(0));
    };
    let timer = setTimeout(done, backoff(attempt));
    window.addEventListener("online", soon);
  });
}

const passing = (status: number) => status >= 500 || status === 408 || status === 429;

/**
 * Pedido ao nosso servidor com mais duas tentativas quando a falha é passageira (sem rede, servidor
 * fora ou ocupado). Recusa de verdade (senha errada, sala encerrada) volta na hora. Só para pedidos
 * que podem ser repetidos sem efeito a mais.
 */
export async function fetchRetry(url: string, init?: RequestInit, tries = 3): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt + 1 >= tries;
    try {
      const res = await fetch(url, init);
      if (last || !passing(res.status)) return res;
    } catch (err) {
      if (last) throw err;
    }
    await waitRetry(attempt);
  }
}
