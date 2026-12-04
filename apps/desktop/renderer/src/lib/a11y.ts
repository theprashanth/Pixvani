import type { KeyboardEvent } from 'react'

/** Keyboard access for a clickable row (role=button, Tab stop, Enter/Space). Keys from controls inside it are left alone. */
export function rowKeys(activate: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      activate()
    }
  }
}
