import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "Agent Gauntlet",
  description:
    "A local-first adversarial arena for browser agents. Watch a baseline run and verify the result.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col bg-[#08090b] text-zinc-100 antialiased">
        <header className="border-b border-white/10 bg-[#08090b]/90">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-6 px-4 py-4 sm:px-6 lg:px-8">
            <Link href="/" className="group flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center rounded-md border border-orange-300/40 bg-orange-400/10 font-mono text-xs font-bold text-orange-200">
                AG
              </span>
              <span>
                <span className="block text-sm font-semibold tracking-wide text-zinc-100 group-hover:text-white">
                  Agent Gauntlet
                </span>
                <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">
                  Season Zero
                </span>
              </span>
            </Link>

            <nav aria-label="Primary" className="flex items-center gap-1">
              <NavLink href="/">Arena</NavLink>
              <NavLink href="/missions">Missions</NavLink>
              <NavLink href="/runs">History</NavLink>
            </nav>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
          {children}
        </main>

        <footer className="border-t border-white/10 px-4 py-5 text-center font-mono text-[11px] text-zinc-600">
          Local only · loopback runner · no account · BASELINE-01 needs no model
          key
        </footer>
      </body>
    </html>
  );
}

function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="rounded-md px-3 py-2 text-sm text-zinc-400 transition hover:bg-white/5 hover:text-zinc-100"
    >
      {children}
    </Link>
  );
}
