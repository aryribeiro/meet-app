import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  // Sem emoji aqui: o favicon (icon.svg) já é a câmera — emoji no <title>
  // aparece ao lado dele na aba e parece ícone duplicado.
  title: "Meet App! — chamadas de vídeo privadas",
  description:
    "Eventos, reuniões, aulas e conversas a dois por vídeo, com privacidade de verdade: só quem tem o link consegue abrir a conversa.",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#0b1017",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
