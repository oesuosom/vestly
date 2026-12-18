import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Layout } from '@/components/layout/Layout'
import { ScrollRestoration } from '@/components/layout/ScrollRestoration'
import { PortfolioProvider } from '@/context/PortfolioContext'
import { SettingsProvider } from '@/context/SettingsContext'
import { Overview } from '@/pages/Overview'
import { Portfolio } from '@/pages/Portfolio'
import { Activity } from '@/pages/Activity'
import { AccountDetail } from '@/pages/AccountDetail'
import { DevShowcase } from '@/dev/DevShowcase'
import { SettingsDialogHost } from '@/features/settings/SettingsDialogHost'
import { useSplitLookups } from '@/hooks/useSplitLookups'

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
                {import.meta.env.DEV && (
                  <Route path="/dev" element={<DevShowcase />} />
                )}
              </Routes>
            </Layout>
          </SettingsDialogHost>
        </SettingsProvider>
      </PortfolioProvider>
    </BrowserRouter>
  )
}
