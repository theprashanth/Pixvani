// Launches the built Pixvani app in an isolated profile and saves screenshots of key screens.
// Usage: PIXVANI_USERDATA=/tmp/px PIXVANI_SHOTS=/tmp/px/shots npx electron scripts/capture-ui.mjs
import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const userData = process.env.PIXVANI_USERDATA
const shots = process.env.PIXVANI_SHOTS
const pages = (process.env.PIXVANI_PAGES ?? 'Dashboard').split(',')
if (!userData || !shots) throw new Error('Set PIXVANI_USERDATA and PIXVANI_SHOTS')
mkdirSync(shots, { recursive: true })
process.env.PIXVANI_APP_ROOT = root
app.setPath('userData', userData)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    win.setSize(Number(process.env.PIXVANI_W ?? 1600), Number(process.env.PIXVANI_H ?? 1000))
    await sleep(3500)
    if (process.env.PIXVANI_EVAL) { await win.webContents.executeJavaScript(process.env.PIXVANI_EVAL); await sleep(Number(process.env.PIXVANI_EVAL_WAIT ?? 3000)) }
    for (const theme of (process.env.PIXVANI_THEMES ?? 'light').split(',')) {
      await win.webContents.executeJavaScript(`document.documentElement.classList.toggle('dark', ${theme === 'dark'})`)
      for (const p of pages) {
        await win.webContents.executeJavaScript(`[...document.querySelectorAll('aside button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(p)}))?.click()`)
        await sleep(700)
        if (process.env.PIXVANI_AFTER) { await win.webContents.executeJavaScript(process.env.PIXVANI_AFTER); await sleep(2500) }
        const img = await win.webContents.capturePage()
        writeFileSync(path.join(shots, `${p.replace(/\W+/g, '_')}-${theme}.png`), img.toPNG())
      }
    }
    app.exit(0)
  })
})
await import(pathToFileURL(path.join(root, 'out/main/index.js')).href)
