import type { Metadata } from 'next';
import { Inter, Outfit, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';
import { Navbar } from '@/components/layout/Navbar';
import { Toaster } from 'react-hot-toast';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const outfit = Outfit({ subsets: ['latin'], variable: '--font-outfit' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const metadata: Metadata = {
  title: 'ChessPro - Play Chess Online',
  description: 'The most advanced chess platform with 2M+ puzzles, real-time multiplayer, and deep analysis powered by Stockfish',
  keywords: 'chess, online chess, chess puzzles, chess analysis, stockfish, tournaments',
  openGraph: {
    title: 'ChessPro - Play Chess Online',
    description: 'Play chess online with 2M+ puzzles from the Lichess database',
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${outfit.variable} ${mono.variable} dark`}>
      <body className="bg-bg-primary text-text-primary font-sans antialiased">
        <Providers>
          <Navbar />
          <main className="min-h-screen">
            {children}
          </main>
          <Toaster
            position="bottom-right"
            toastOptions={{
              style: {
                background: '#272421',
                color: '#FFFFFF',
                border: '1px solid #2A2825',
                borderRadius: '10px',
              },
              success: { style: { borderLeft: '3px solid #00CC73' } },
              error: { style: { borderLeft: '3px solid #E85555' } },
            }}
          />
        </Providers>
      </body>
    </html>
  );
}
