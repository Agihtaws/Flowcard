// app/not-found.js
// Branded 404 — keeps the app shell even on missing routes.

import Link from 'next/link'
import Nav from '@/components/Nav'

export default function NotFound() {
  return (
    <>
      <Nav />
      <main className="mx-auto grid min-h-[60vh] max-w-xl place-items-center px-4 text-center">
        <div>
          <p className="font-display text-6xl font-bold text-accent">404</p>
          <p className="mt-3 text-muted">This page doesn't exist (yet).</p>
          <Link
            href="/"
            className="mt-6 inline-block rounded-panel bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent/85"
          >
            Back home
          </Link>
        </div>
      </main>
    </>
  )
}