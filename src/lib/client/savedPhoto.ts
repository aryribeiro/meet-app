// A foto da reunião em grupo, guardada só neste navegador para não ser escolhida toda vez.

const KEY = "meet-foto";
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export function savePhoto(photo: Blob): void {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), data: reader.result }));
    } catch {
      // Navegador sem espaço ou que não deixa guardar: a foto vale só para esta reunião.
    }
  };
  reader.readAsDataURL(photo);
}

export function forgetPhoto(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // sem armazenamento, não há o que esquecer
  }
}

/** A última foto escolhida, se tiver menos de 30 dias. */
export async function savedPhoto(): Promise<Blob | null> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { at?: unknown; data?: unknown } | null;
    if (!saved) return null;
    const age = Date.now() - Number(saved.at);
    if (!(age >= 0 && age < KEEP_MS) || typeof saved.data !== "string" || !saved.data.startsWith("data:image/jpeg;base64,")) {
      forgetPhoto();
      return null;
    }
    return await (await fetch(saved.data)).blob();
  } catch {
    return null;
  }
}
