/** Desligado é o MESMO microfone, riscado. O alto-falante riscado (🔇) fica só para o
 *  som que se recebe: usar um pelo outro confundia quem estava mudo. */
export function MicIcon({ off }: { off: boolean }) {
  return (
    <span aria-hidden className="relative inline-block leading-none">
      🎙️
      {off && (
        <span className="absolute left-1/2 top-1/2 h-[0.09em] w-[1.4em] -translate-x-1/2 -translate-y-1/2 -rotate-45 rounded-full bg-white shadow-[0_0_0_0.045em_rgba(0,0,0,0.8)]" />
      )}
    </span>
  );
}
