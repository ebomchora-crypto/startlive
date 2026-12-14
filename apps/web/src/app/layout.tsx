import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'StartLive • Cobrinha interativa para lives',
  description: 'Jogo da cobrinha controlado pelo chat da live do TikTok.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0b0620',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
