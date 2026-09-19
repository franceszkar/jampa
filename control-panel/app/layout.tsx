import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = { title: 'JAMPA Control Panel', description: 'Local JAMPA service dashboard' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><header className="topbar"><Link href="/" className="brand">JAMPA</Link><nav><Link href="/">Services</Link><Link href="/chat">LLM Chat</Link><Link href="/llm">LLM Monitor</Link></nav></header>{children}</body></html>;
}
