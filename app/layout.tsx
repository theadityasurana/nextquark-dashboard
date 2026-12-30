import type { Metadata, Viewport } from 'next'
import { Inter, JetBrains_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { DashboardShell } from '@/components/dashboard-shell'
import { DataProvider } from '@/lib/data-context'
import { LogsProvider } from '@/lib/logs-context'
import { ThemeProvider } from '@/components/theme-provider'
import { PWARegister } from '@/components/pwa-register'
import { ApiCacheProvider } from '@/lib/api-cache'
import { AppControlToaster } from '@/components/app-control/toaster'
import { SpotlightProvider } from '@/components/spotlight'
import './globals.css'

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" })
const jetbrainsMono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains-mono" })

export const metadata: Metadata = {
  title: 'Iris Admin Dashboard',
  description: 'Internal admin dashboard for monitoring AI-powered job applications',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Iris Admin',
  },
  icons: {
    icon: '/applogo.png',
    apple: '/applogo.png',
  },
}

export const viewport: Viewport = {
  themeColor: '#000000',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} dark`}>
      <body className="font-sans antialiased">
        <ThemeProvider>
          <ApiCacheProvider>
            <DataProvider>
              <LogsProvider>
                <SpotlightProvider>
                  <DashboardShell>
                    {children}
                  </DashboardShell>
                </SpotlightProvider>
              </LogsProvider>
            </DataProvider>
          </ApiCacheProvider>
        </ThemeProvider>
        <AppControlToaster />
        <PWARegister />
        <Analytics />
      </body>
    </html>
  )
}
