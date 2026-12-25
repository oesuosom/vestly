import type { TransactionType } from '@/types'

/** What each kind of transaction is called in a holding's and the Cash panel's lists. */
export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  buy: 'Buy',
  sell: 'Sell',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  dividend: 'Dividend',
  withholding_tax: 'Dividend tax',
  interest: 'Interest',
  interest_tax: 'Interest tax',
  fee: 'Fee',
  send: 'Transfer out',
  receive: 'Transfer in',
}
