// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FilterItem } from '@/components/ui/FilterItem'

afterEach(cleanup)

function renderChip(values = ['Demo Broker']) {
  const onEdit = vi.fn()
  const onRemove = vi.fn()
  render(<FilterItem label="Account" values={values} valueLabel="accounts" onEdit={onEdit} onRemove={onRemove} />)
  return { onEdit, onRemove }
}

const edit = (name = 'Account: Demo Broker, edit filter') => screen.getByRole('button', { name })
const remove = () => screen.getByRole('button', { name: 'Remove Account filter' })

describe('FilterItem (#57)', () => {
  it('has an edit and a remove button, named for screen readers', () => {
    renderChip()
    expect(edit().tagName).toBe('BUTTON')
    expect(remove().tagName).toBe('BUTTON')
  })

  it('names the edit button after what the chip shows', () => {
    renderChip(['Demo Broker', 'Other Broker', 'Third Broker'])
    expect(edit('Account: 3 accounts, edit filter')).toBeTruthy()
  })

  it('puts both in the tab order, edit first', () => {
    renderChip()
    const buttons = screen.getAllByRole('button')
    expect(buttons).toEqual([edit(), remove()])
    for (const b of buttons) {
      expect(b.getAttribute('tabindex')).toBeNull()
      expect(b.hasAttribute('disabled')).toBe(false)
      expect(b.getAttribute('type')).toBe('button')
    }
  })

  it('edit opens the filter, anchored to the whole chip', () => {
    const { onEdit, onRemove } = renderChip()
    fireEvent.click(edit())
    expect(onEdit).toHaveBeenCalledTimes(1)
    const anchor = onEdit.mock.calls[0][0] as HTMLElement
    expect(anchor.contains(edit())).toBe(true)
    expect(anchor.contains(remove())).toBe(true)
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('remove removes the filter without opening it', () => {
    const { onEdit, onRemove } = renderChip()
    fireEvent.click(remove())
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('remove covers the left quarter, where a click removed the filter before', () => {
    renderChip()
    expect(remove().className).toContain('w-1/4')
    expect(remove().className).toContain('left-0')
  })
})
