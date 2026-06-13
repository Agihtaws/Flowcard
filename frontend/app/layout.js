// app/layout.js
import { Space_Grotesk, Instrument_Sans, JetBrains_Mono } from 'next/font/google'
import Providers from './providers'
import './globals.css'

const display = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-space-grotesk',
  weight: ['400', '500', '600', '700'],
})
const body = Instrument_Sans({
  subsets: ['latin'],
  variable: '--font-instrument',
  weight: ['400', '500', '600'],
})
const mono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains',
  weight: ['400', '500', '700'],
})

export const metadata = {
  title: 'FlowCard — programmable salary cards',
  description:
    'Issue a card once. An agent network tops it up every month — onchain, automatic, transparent.',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-ink text-text antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}