import { useEffect, useState } from 'react'
import { useApp } from '../stores/app'

/** Applies the theme preference to <html>, tracking the OS setting when set to "system". */
export function useResolvedTheme(): 'light' | 'dark' {
  const pref = useApp((s) => s.prefs?.theme ?? 'system')
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const h = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  const resolved = pref === 'system' ? (systemDark ? 'dark' : 'light') : pref
  useEffect(() => { document.documentElement.classList.toggle('dark', resolved === 'dark') }, [resolved])
  return resolved
}
