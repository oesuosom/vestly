/** Whether a key press lands in a field the person is typing in, so it isn't a shortcut. */
export function isTyping({ target }: KeyboardEvent): boolean {
  const el = target as HTMLElement
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable
}
