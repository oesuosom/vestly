import { Badge } from '@/components/ui/Badge'
import { Dropdown } from '@/components/ui/Dropdown'
import { priceCurrencyFieldState, priceCurrencyOptions, type LearnedCurrency } from './priceCurrencyFieldState'

type PriceCurrencyFieldProps = {
  /** The exchange picked in the form: its market's default applies when nothing else is known. */
  exchange: string
  /** The currency Vestly learned from a statement, file or price data, if any. */
  learned?: LearnedCurrency
  /** The currency chosen by hand, or '' for none. */
  value: string
  onChange: (chosen: string) => void
}

/**
 * The holding form's "Price currency": the currency a holding's price is
 * quoted in, with a badge saying where it comes from (Default, XTB, eMakler,
 * Yahoo, Auto, or You). The menu explains it and, while a hand choice is set,
 * offers a reset to what was learned (or the market default).
 *
 * Built on Dropdown, so keyboard and screen-reader behaviour are the same.
 */
export function PriceCurrencyField({ exchange, learned, value, onChange }: PriceCurrencyFieldProps) {
  const state = priceCurrencyFieldState(exchange, learned, value)

  function pick(currency: string) {
    // Picking the currency that already applies changes nothing: it stays
    // learned (or the default) rather than becoming a hand choice.
    if (currency === state.effective) return
    onChange(currency)
  }

  return (
    <Dropdown
      label="Price currency"
      options={priceCurrencyOptions(learned?.currency, value, state.effective)}
      value={state.effective}
      onChange={pick}
      portal
      adornment={<Badge size="sm">{state.badge}</Badge>}
      header={(close) => (
        <>
          <div className="px-2 py-1.5 flex flex-col gap-0.5">
            <p className="text-xs font-medium text-foreground whitespace-nowrap tracking-[-0.3px]">{state.title}</p>
            <p className="text-xs text-foregroundMuted whitespace-nowrap tracking-[-0.3px]">{state.detail}</p>
          </div>
          {state.resetLabel && (
            <button
              type="button"
              onClick={() => { onChange(''); close() }}
              className="flex items-center h-8 w-full px-2 rounded-md text-left cursor-pointer hover:bg-muted"
            >
              <span className="flex-1 whitespace-nowrap text-sm text-foreground tracking-[-0.35px]">{state.resetLabel}</span>
            </button>
          )}
        </>
      )}
    />
  )
}
