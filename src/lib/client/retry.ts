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
