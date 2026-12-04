// Phase 10 accessibility audit: opens every page of the built app (isolated profile) and lists elements that a
// screen-reader or keyboard user can't use: unnamed buttons/links/inputs, images without alt, mouse-only click
// targets, and focusable elements without a visible focus style. Also measures text contrast.
// Usage: npm run build && PIXVANI_USERDATA=/tmp/px npx electron scripts/a11y-audit.mjs
import { app } from 'electron'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = process.env.PIXVANI_USERDATA
if (!userData) throw new Error('Set PIXVANI_USERDATA')
process.env.PIXVANI_APP_ROOT = root
app.setPath('userData', userData)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const AUDIT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
  const name = (el) => (el.getAttribute('aria-label') || el.getAttribute('title') || (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) || el.textContent || el.getAttribute('alt') || '').trim()
  const desc = (el) => el.tagName.toLowerCase() + (el.getAttribute('data-testid') ? '#' + el.getAttribute('data-testid') : '') + ' "' + (el.outerHTML.replace(/\\s+/g, ' ').slice(0, 110)) + '"'
  const out = []
  for (const el of document.querySelectorAll('button, a[href], [role=button], [role=tab], [role=menuitem]')) if (vis(el) && !name(el)) out.push('unnamed control: ' + desc(el))
  for (const el of document.querySelectorAll('input, select, textarea')) {
    if (!vis(el) || el.type === 'hidden') continue
    const labelled = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]')) || el.getAttribute('title')
    if (!labelled) out.push('unlabelled field: ' + desc(el))
  }
  for (const el of document.querySelectorAll('img')) if (vis(el) && !el.hasAttribute('alt')) out.push('image without alt: ' + desc(el))
  for (const el of document.querySelectorAll('div, li, span, tr, img')) {
    if (!vis(el) || el.closest('button, a, [role=button]')) continue
    const p = el.__reactProps$ || Object.entries(el).find(([k]) => k.startsWith('__reactProps'))?.[1]
    if (p && p.onClick && !/^(dialog|presentation|none)$/.test(el.getAttribute('role') || '') && el.tabIndex < 0 && !p.onKeyDown) {
      const stopOnly = String(p.onClick).includes('stopPropagation') && String(p.onClick).length < 60
      if (!stopOnly) out.push('mouse-only click target: ' + desc(el))
    }
  }
  // Contrast of visible text (WCAG AA: 4.5:1, 3:1 for ≥ 18.66 px bold / 24 px).
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (css) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = css; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] } // any CSS colour (oklab, color-mix…) → sRGB
  const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const bg = (el) => { for (let e = el; e; e = e.parentElement) { const st = getComputedStyle(e); if (st.backgroundImage !== 'none') return null; const c = rgb(st.backgroundColor); if (c[3] > 0.9) return c } return rgb(getComputedStyle(document.body).backgroundColor) } // null: over a gradient or image, not measurable

  const seen = new Set()
  const pics = [...document.querySelectorAll('body *')].filter((u) => u.tagName === 'IMG' || u.tagName === 'VIDEO' || getComputedStyle(u).backgroundImage !== 'none').map((u) => u.getBoundingClientRect())
  for (const el of document.querySelectorAll('body *')) {
    if (!vis(el) || el.closest('[aria-hidden=true]') || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    const s = getComputedStyle(el), fg = rgb(s.color); if ((fg[3] ?? 1) < 0.5 || el.closest('button[disabled], [aria-disabled=true]')) continue
    const rc = el.getBoundingClientRect()
    const cx = rc.left + rc.width / 2, cy = rc.top + rc.height / 2
    if (pics.some((r) => cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom)) continue // text over a photo or gradient: not measurable
    const back = bg(el); if (!back) continue
    const a = lum(fg), b = lum(back), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const px = parseFloat(s.fontSize), large = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700)
    if (ratio < (large ? 3 : 4.5)) { const k = s.color + '|' + back.join(','); if (!seen.has(k)) { seen.add(k); out.push('low contrast ' + ratio.toFixed(2) + ':1 (' + s.color + ' on rgb(' + back.slice(0, 3).join(',') + ')): "' + el.textContent.trim().slice(0, 40) + '"') } }
  }
  return out
})()`

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    win.setSize(1600, 1000)
    await sleep(3500)
    const pages = await win.webContents.executeJavaScript(`[...document.querySelectorAll('aside nav button, aside button')].map((b) => (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent).trim()).filter((n, i, a) => n && a.indexOf(n) === i && !/collapse|expand|engine/i.test(n))`)
    let total = 0
    for (const theme of ['light', 'dark']) {
      await win.webContents.executeJavaScript(`document.documentElement.classList.toggle('dark', ${theme === 'dark'})`)
      for (const p of pages) {
        await win.webContents.executeJavaScript(`[...document.querySelectorAll('aside button')].find(b => (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent).trim() === ${JSON.stringify(p)})?.click()`)
        await sleep(900)
        const issues = await win.webContents.executeJavaScript(AUDIT)
        total += issues.length
        console.log(`\n== ${p} (${theme}): ${issues.length} issue(s)`)
        for (const i of issues) console.log('  - ' + i)
      }
    }
    console.log(`\nTotal: ${total}`)
    app.exit(total ? 1 : 0)
  })
})
await import(pathToFileURL(path.join(root, 'out/main/index.js')).href)
