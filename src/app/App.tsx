import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Layout } from '@/components/layout/Layout'
import { ScrollRestoration } from '@/components/layout/ScrollRestoration'
import { PortfolioProvider } from '@/context/PortfolioContext'
import { SettingsProvider } from '@/context/SettingsContext'
import { Overview } from '@/pages/Overview'
import { Portfolio } from '@/pages/Portfolio'
import { Activity } from '@/pages/Activity'
import { AccountDetail } from '@/pages/AccountDetail'
import { SettingsDialogHost } from '@/features/settings/SettingsDialogHost'
import { useSplitLookups } from '@/hooks/useSplitLookups'

// Development only, and loaded on demand: a static import would keep everything the showcase
// uses, such as the import window, in the production start-up file (#205).
const DevShowcase = import.meta.env.DEV
  ? lazy(() => import('@/dev/DevShowcase').then((m) => ({ default: m.DevShowcase })))
  : null

/** Background work that needs both the portfolio and the settings. */
function BackgroundLookups() {
  useSplitLookups()
  return null
}

// No state here: a change in App would redraw every page (#201).
export default function App() {
  return (
    <BrowserRouter>
      <ScrollRestoration />
      <PortfolioProvider>
        <SettingsProvider>
          <BackgroundLookups />
          <SettingsDialogHost>
            <Layout>
              <Routes>
                <Route path="/" element={<Overview />} />
                <Route path="/accounts/:accountSlug" element={<AccountDetail />} />
                <Route path="/portfolio" element={<Portfolio />} />
                <Route path="/activity" element={<Activity />} />
                {DevShowcase && (
                  <Route path="/dev" element={<Suspense fallback={null}><DevShowcase /></Suspense>} />
                )}
              </Routes>
            </Layout>
          </SettingsDialogHost>
        </SettingsProvider>
      </PortfolioProvider>
    </BrowserRouter>
  )
}
