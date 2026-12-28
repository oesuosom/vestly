// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Quantity } from '@/components/ui/Quantity'

afterEach(cleanup)

it('has the exact quantity in a tooltip when digits were left out', () => {
  render(<Quantity value={12345.67891} />)
  const short = screen.getByText('12 346')
  expect(short.tabIndex).toBe(0)
  expect(document.getElementById(short.getAttribute('aria-describedby')!)?.textContent).toBe('12 345,67891')
})

it('has no tooltip, and adds no tab stop, when nothing was left out', () => {
  render(<Quantity value={25} />)
  expect(screen.getByText('25').tabIndex).toBe(-1)
  expect(screen.queryByRole('tooltip')).toBeNull()
})
