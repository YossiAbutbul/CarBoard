import type { FocusEvent, KeyboardEvent } from 'react'

/*
 * The phone's keyboard, for the whole app. It opens over the page without making it shorter (iOS), or
 * makes the page shorter (Android), so either way what matters may end up out of sight. One watcher
 * keeps three things on <html>, and the styles do the rest:
 *   .kb     a keyboard is open: headings shrink, and the field and its button stay in view
 *   --kb    the height it covers at the bottom of the page (0 when closed, or when the page got shorter)
 *   --vvh   the height still visible
 * It also brings the field being typed in into view, clear of a sheet's pinned button.
 */

const FIELD = 'input:not([type=file], [type=checkbox], [type=radio], [type=range]), textarea, [contenteditable=true]'
const OPEN = 120 // a browser's address bar moves less than this; a keyboard takes much more

export function watchKeyboard() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  let width = 0
  let full = 0 // the visible height with no keyboard, for this width (turning the phone starts over)
  let timer = 0

  const field = () => {
    const el = document.activeElement as HTMLElement | null
    return el?.matches(FIELD) ? el : null
  }
  const later = () => {
    clearTimeout(timer)
    timer = window.setTimeout(reveal, 280) // after the keyboard, and the sheet that moves with it, settle
  }
  function reveal() {
    const el = field()
    if (!el || !root.classList.contains('kb')) return
    const r = el.getBoundingClientRect()
    const sheet = el.closest<HTMLElement>('.sheet')
    const box = sheet?.getBoundingClientRect()
    const foot = sheet?.querySelector<HTMLElement>('.sheet-foot, .sched-foot')
    const top = Math.max(box?.top ?? 0, vv!.offsetTop) + 36 // room for the field's label
    const bottom = Math.min(box?.bottom ?? Infinity, vv!.offsetTop + vv!.height) - (foot?.offsetHeight ?? 0) - 12
    if (r.top >= top && r.bottom <= bottom) return
    const by = (r.top + r.bottom) / 2 - (top + bottom) / 2
    ;(sheet ?? window).scrollBy({ top: by, behavior: 'smooth' })
  }
  const fit = () => {
    if (vv.scale > 1.05) return // pinched in: the page is the same, only closer
    if (window.innerWidth !== width) {
      width = window.innerWidth
      full = 0
    }
    full = Math.max(full, vv.height)
    const shrunk = full - vv.height > OPEN
    // opens only for a field (not when a PC window is made shorter); stays until the height is back,
    // so moving from field to field, or to the button, changes nothing on the screen
    const on = shrunk && navigator.maxTouchPoints > 0 && (root.classList.contains('kb') || field() !== null)
    root.classList.toggle('kb', on)
    root.style.setProperty('--kb', `${on ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0}px`)
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
    if (on) later()
  }
  fit()
  vv.addEventListener('resize', fit)
  vv.addEventListener('scroll', fit)
  document.addEventListener('focusin', () => {
    if (!field()) return
    fit()
    later()
  })
}

/*
 * The keyboard's action key in a sheet: "next" goes to the next field, and on the last one "done" sends
 * the form, or closes the keyboard. A field with an action of its own (enterKeyHint) keeps it.
 */
const next = (sheet: Element, el: Element) => {
  const all = [...sheet.querySelectorAll<HTMLElement>(FIELD)].filter(f => f === el || (f.offsetParent !== null && !f.matches(':disabled, [readonly]')))
  const n = all[all.indexOf(el as HTMLElement) + 1]
  // never out of a form into another
  return n && n.closest('form') === el.closest('form') ? n : null
}
export const enterMoves = {
  onFocus(e: FocusEvent<HTMLElement>) {
    const el = e.target
    if (!e.currentTarget.contains(el) || !(el instanceof HTMLInputElement) || !el.matches(FIELD)) return
    if (el.enterKeyHint && !el.dataset.enter) return
    el.dataset.enter = 'auto'
    el.enterKeyHint = next(e.currentTarget, el) ? 'next' : 'done'
  },
  onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const el = e.target as HTMLElement
    // (isComposing: Enter that only accepts the keyboard's suggestion)
    if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || !el.dataset.enter || !e.currentTarget.contains(el)) return
    const n = next(e.currentTarget, el)
    if (!n && el.closest('form')) return
    e.preventDefault()
    if (n) n.focus()
    else el.blur()
  },
}

/** For a button beside a field: pressing it does not take the focus, so the keyboard stays up. */
export const keepKeyboard = { onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() }
