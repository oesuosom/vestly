import { Controller, useForm, useWatch } from 'react-hook-form'
import { Input } from '@/components/ui/Input'
import { Dropdown } from '@/components/ui/Dropdown'
import { Button } from '@/components/ui/Button'
import { DateField } from '@/components/ui/DateField'
import { exchangeOptions } from '@/domain/exchanges'
import type { AssetCategory } from '@/types'
import { PriceCurrencyField } from './PriceCurrencyField'
import type { LearnedCurrency } from './priceCurrencyFieldState'

export type HoldingFormValues = {
  name: string
  ticker: string
  exchange: string
  category: AssetCategory
  quantity: number
  purchasePrice: number
  currentPrice: number
  purchaseDate: string
  /** The price currency chosen by hand, or '' to follow what was learned (or the market default). */
  chosenCurrency: string
}

type HoldingFormProps = {
  onSubmit: (data: HoldingFormValues) => void
  onCancel: () => void
  defaultValues?: Partial<HoldingFormValues>
  transactionBacked?: boolean
  /**
   * Tickers the account already holds (uppercase). Adding one of them shows a
   * hint: the new holding is another lot of that position, sharing its trades.
   */
  heldTickers?: ReadonlySet<string>
  /** The price currency Vestly learned for the holding (statement, file or price data), if any. */
  learnedCurrency?: LearnedCurrency
}

const CATEGORY_OPTIONS = [
  { value: 'stock', label: 'Stock' },
  { value: 'etf', label: 'ETF' },
  { value: 'bond', label: 'Bond' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'cash', label: 'Cash' },
]

const EXCHANGE_OPTIONS = exchangeOptions({
  US: 'NYSE / NASDAQ (New York)',
  PL: 'GPW (Warsaw)',
  UK: 'LSE (London)',
  XETRA: 'XETRA (Frankfurt)',
  NL: 'Euronext (Amsterdam)',
}, 'None')

/**
 * HoldingForm — Add/Edit Holding form.
 *
 * The fields and actions sit inside a white inner card (`surface` + `shadow-xs`)
 * that floats on the modal's gray `background`, with the action row separated by a
 * top border. Intended to be rendered inside the `card` modal chrome.
 */
export function HoldingForm({ onSubmit, onCancel, defaultValues, transactionBacked, heldTickers, learnedCurrency }: HoldingFormProps) {
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<HoldingFormValues>({
    defaultValues: {
      name: defaultValues?.name ?? '',
      ticker: defaultValues?.ticker ?? '',
      exchange: defaultValues?.exchange ?? '',
      category: defaultValues?.category ?? 'stock',
      quantity: defaultValues?.quantity ?? undefined,
      purchasePrice: defaultValues?.purchasePrice ?? undefined,
      currentPrice: defaultValues?.currentPrice ?? undefined,
      purchaseDate: defaultValues?.purchaseDate ?? '',
      chosenCurrency: defaultValues?.chosenCurrency ?? '',
    },
  })

  const ticker = useWatch({ control, name: 'ticker' })
  const exchange = useWatch({ control, name: 'exchange' })
  const alreadyHeld = !!heldTickers?.has(ticker.trim().toUpperCase())

  function handleFormSubmit(data: HoldingFormValues) {
    onSubmit({
      ...data,
      ticker: data.ticker.trim().toUpperCase(),
      exchange: data.exchange.trim() || '',
      quantity: Number(data.quantity),
      purchasePrice: Number(data.purchasePrice),
      currentPrice: Number(data.currentPrice),
    })
  }

  return (
    <form onSubmit={handleSubmit(handleFormSubmit)}>
      <div className="bg-surface rounded-lg shadow-xs overflow-hidden">
        <div className="p-5 flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Name"
              placeholder="e.g. Apple Inc."
              error={errors.name?.message}
              {...register('name', { required: 'Name is required' })}
            />
            <Input
              label="Ticker (optional)"
              placeholder="e.g. AAPL"
              {...register('ticker')}
            />
            {alreadyHeld && (
              <p className="col-span-2 -mt-2 text-xs text-accent">
                This account already holds this ticker. Its trades will be split between these holdings.
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Controller
              control={control}
              name="category"
              render={({ field }) => (
                <Dropdown
                  label="Category"
                  options={CATEGORY_OPTIONS}
                  value={field.value}
                  onChange={field.onChange}
                  portal
                />
              )}
            />
            <Input
              label="Quantity"
              type="number"
              step="any"
              placeholder="0"
              error={errors.quantity?.message}
              {...register('quantity', {
                required: 'Required',
                min: { value: 0, message: 'Min 0' },
                valueAsNumber: true,
              })}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Controller
              control={control}
              name="exchange"
              render={({ field }) => (
                <Dropdown
                  label="Exchange (for price fetching)"
                  options={EXCHANGE_OPTIONS}
                  value={field.value}
                  onChange={field.onChange}
                  portal
                />
              )}
            />
            <Controller
              control={control}
              name="chosenCurrency"
              render={({ field }) => (
                <PriceCurrencyField
                  exchange={exchange}
                  learned={learnedCurrency}
                  value={field.value}
                  onChange={field.onChange}
                />
              )}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Avg. Cost (PLN)"
              type="number"
              step="any"
              placeholder="0.00"
              error={errors.purchasePrice?.message}
              {...register('purchasePrice', {
                required: 'Required',
                min: { value: 0, message: 'Min 0' },
                valueAsNumber: true,
              })}
            />
            <Input
              label="Current Price (PLN)"
              type="number"
              step="any"
              placeholder="0.00"
              error={errors.currentPrice?.message}
              {...register('currentPrice', {
                required: 'Required',
                min: { value: 0, message: 'Min 0' },
                valueAsNumber: true,
              })}
            />
          </div>

          <Controller
            control={control}
            name="purchaseDate"
            rules={{ required: 'Date is required' }}
            render={({ field }) => (
              <DateField
                id="purchaseDate"
                label="First Purchase Date"
                error={errors.purchaseDate?.message}
                hint={transactionBacked && 'Derived from transaction history. Edit to override.'}
                {...field}
              />
            )}
          />
        </div>

        <div className="border-t border-borderLight p-5 flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onCancel} className="w-20">
            Cancel
          </Button>
          <Button variant="primary" type="submit" className="w-20">
            Save
          </Button>
        </div>
      </div>
    </form>
  )
}
