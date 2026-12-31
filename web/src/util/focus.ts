/**
 * Something with the focus in it is about to leave the page. The browser would
 * drop the focus on `body`, and a keyboard would start again from the top:
 * the heading of the dialog or page it was in takes it instead.
 */
export function passFocusOn(leaving: Element | null) {
  if (!leaving?.contains(document.activeElement)) return
  const heading = leaving.closest('dialog, main, body')?.querySelector<HTMLElement>('h1, h2')
  heading?.setAttribute('tabindex', '-1')
  heading?.focus({ preventScroll: true })
}
