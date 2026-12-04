// Writes build/notices/THIRD_PARTY_NOTICES.txt for the packaged app: the licence text of every npm package shipped
// in the renderer/main bundles, Electron, and every Python distribution in the bundled engine runtime (including the
// licences of the native libraries their wheels bundle, which the wheels carry in their dist-info).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'build', 'notices')
const py = path.join(root, 'build', 'engine-runtime', 'python', 'bin', 'python3')
if (!existsSync(py)) throw new Error('Run scripts/build-engine-runtime.sh first')
const LIC = /^(licen[cs]e|copying|notice|authors)/i
const read = (dir) => readdirSync(dir).filter((f) => LIC.test(f) && statSync(path.join(dir, f)).isFile()).map((f) => readFileSync(path.join(dir, f), 'utf8').trim())
const parts = [`Pixvani — third-party notices\nGenerated ${new Date().toISOString().slice(0, 10)}. Licence review: LICENCES.md.\n`]
const section = (title, texts) => parts.push(`\n${'='.repeat(78)}\n${title}\n${'='.repeat(78)}\n\n${texts.join('\n\n---\n\n') || '(licence text not included in the package; see its project page)'}\n`)

// npm runtime dependencies (devDependencies are build tools and not shipped).
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
for (const [k, v] of Object.entries(lock.packages)) {
  if (!k || v.dev) continue
  const dir = path.join(root, k), pj = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
  section(`${pj.name} ${pj.version} — ${pj.license ?? 'see licence'}`, read(dir))
}
const electronDist = path.join(root, 'node_modules', 'electron', 'dist')
section(`Electron ${JSON.parse(readFileSync(path.join(root, 'node_modules/electron/package.json'), 'utf8')).version} — MIT (Chromium and its components: LICENSES.chromium.html in the app bundle)`, read(electronDist))

// Python runtime and packages.
const dists = JSON.parse(execFileSync(py, ['-c', `
import json, os
from importlib.metadata import distributions
res = []
for d in distributions():
    files = [str(d.locate_file(f)) for f in (d.files or []) if any(p.lower().startswith(('licen', 'copying', 'notice')) for p in str(f).replace(os.sep, '/').split('/')[-2:])]
    m = d.metadata
    res.append({'name': m['Name'], 'version': m['Version'], 'license': m.get('License-Expression') or (m.get('License') or '').split('\\n')[0][:80], 'files': files})
print(json.dumps(sorted(res, key=lambda r: r['name'].lower())))
`], { encoding: 'utf8' }))
const pyHome = path.join(root, 'build', 'engine-runtime', 'python')
section('CPython 3.13 (python-build-standalone) — PSF-2.0 and bundled components', [readFileSync(path.join(pyHome, 'lib', 'python3.13', 'LICENSE.txt'), 'utf8').trim()])
const texts = (d) => [...new Set(d.files)].filter((f) => existsSync(f) && statSync(f).isFile()).map((f) => `[${path.basename(f)}]\n${readFileSync(f, 'utf8').trim()}`)
// Apache-2.0 packages that ship without the text get the standard text (taken from another Apache-2.0 package).
const apacheText = dists.filter((d) => /apache/i.test(d.license)).map(texts).find((t) => t.some((x) => x.includes('Apache License') && x.includes('TERMS AND CONDITIONS')))?.find((x) => x.includes('TERMS AND CONDITIONS'))
for (const d of dists) {
  const t = texts(d)
  section(`${d.name} ${d.version} — ${d.license || 'see licence'}`, t.length || !/apache/i.test(d.license) || !apacheText ? t : [apacheText.replace(/^\[[^\]]*\]\n/, '[Apache License 2.0, standard text]\n')])
}

mkdirSync(out, { recursive: true })
writeFileSync(path.join(out, 'THIRD_PARTY_NOTICES.txt'), parts.join(''))
console.log(`THIRD_PARTY_NOTICES.txt: ${parts.length - 1} components, ${Math.round(parts.join('').length / 1024)} KB`)
