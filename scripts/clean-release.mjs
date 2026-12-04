// After packaging, keep only the installer (.dmg) in release/. Pixvani has no auto-update, so the unpacked app,
// update metadata and the build log are not needed.
import { readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'release')
for (const f of readdirSync(dir)) if (!f.endsWith('.dmg')) rmSync(path.join(dir, f), { recursive: true, force: true })
console.log('release/:', readdirSync(dir).join(', '))
