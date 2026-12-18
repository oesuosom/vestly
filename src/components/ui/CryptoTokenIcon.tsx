import type { ReactNode } from 'react'
import { TokenIcon } from '@web3icons/react/dynamic'

type CryptoTokenIconProps = {
  symbol: string
  size: number
  fallback: ReactNode
}

/**
 * The web3icons coin icon, in a file of its own so HoldingIcon can load it on demand:
 * web3icons' coin list is about 450 KB, and a portfolio without crypto never needs it (#205).
 */
export default function CryptoTokenIcon({ symbol, size, fallback }: CryptoTokenIconProps) {
  return <TokenIcon symbol={symbol} size={size} variant="background" fallback={fallback} />
}
