import { useEffect, useRef } from 'react'
import { usePortfolio } from '@/context/PortfolioContext'
import { useSettings } from '@/context/SettingsContext'
import { lookUpMissingSplits } from '@/services/market-data/splitLookup'

/**
 * Looks up, in the background, the splits of every stock whose rows no price
 * history or earlier lookup covers (#124): closed holdings, which never fetch
 * a history, and rows from before a holding's purchase date. Each stock is
 * looked up once; what's found is saved and the split book is built again.
 */
export function useSplitLookups(): void {
  const { accounts, transactions, isLoading } = usePortfolio()
  const settings = useSettings()
  const running = useRef(false)

  useEffect(() => {
    if (isLoading || running.current) return
    running.current = true
    void lookUpMissingSplits(accounts, transactions, settings).finally(() => {
      running.current = false
    })
  }, [accounts, transactions, settings, isLoading])
}
