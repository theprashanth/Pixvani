// Headless Pixvani run: processes one folder with the real built app and writes a report.
// Nothing is written to the source folder. All app data goes to PIXVANI_USERDATA (keep it outside the repo).
//
// Usage (after `npm run build`):
//   PIXVANI_SOURCE=~/Downloads/Wedding/Stage PIXVANI_USERDATA=/tmp/px-run PIXVANI_MODEL_SOURCE=~/.cache/pixvani-test-models \
//     npx electron scripts/run-report.mjs
// Optional: PIXVANI_REPORT=<dir> (default <userData>/report), PIXVANI_SENSITIVITY=conservative|balanced|aggressive
import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = process.env.PIXVANI_SOURCE && path.resolve(process.env.PIXVANI_SOURCE)
const userData = process.env.PIXVANI_USERDATA && path.resolve(process.env.PIXVANI_USERDATA)
if (!source || !userData) throw new Error('Set PIXVANI_SOURCE and PIXVANI_USERDATA')
if (userData.startsWith(source) || source.startsWith(userData)) throw new Error('PIXVANI_USERDATA must be outside the source folder')
const reportDir = path.resolve(process.env.PIXVANI_REPORT ?? path.join(userData, 'report'))
mkdirSync(reportDir, { recursive: true })
process.env.PIXVANI_APP_ROOT = root
app.setPath('userData', userData)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)

app.on('browser-window-created', (_e, win) => {
  win.webContents.once('did-finish-load', async () => {
    const js = (code) => win.webContents.executeJavaScript(code)
    try {
      // 1. Models (installed once; offline from PIXVANI_MODEL_SOURCE when set)
      let models = await js('window.pixvani.engine.models()')
      if (models.ok && models.data.some((m) => !m.installed)) {
        log('Installing models…')
        const r = await js('window.pixvani.engine.installModels()')
        if (!r.ok) throw new Error(r.error)
      }
      for (let i = 0; i < 120; i++) { const s = await js('window.pixvani.engine.status()'); if (s.ok && s.data.state === 'ready') break; await sleep(1000) }

      // 2. Project (reuse one for the same source, so a re-run resumes instead of starting over)
      const db = new DatabaseSync(path.join(userData, 'pixvani.db'))
      if (process.env.PIXVANI_SENSITIVITY) await js(`window.pixvani.preferences.set({ similaritySensitivity: ${JSON.stringify(process.env.PIXVANI_SENSITIVITY)} })`)
      let pid = db.prepare('SELECT project_id id FROM project_sources WHERE path = ?').get(source)?.id
      if (!pid) {
        const dest = path.join(userData, 'selected')
        mkdirSync(dest, { recursive: true })
        pid = Number(db.prepare("INSERT INTO projects (name, event_type, destination_path, preferences_json) VALUES (?, 'Marriage', ?, '{}')").run(path.basename(source), dest).lastInsertRowid)
        db.prepare('INSERT INTO project_sources (project_id, path) VALUES (?, ?)').run(pid, source)
      }

      // 3. Process, printing progress
      const t0 = Date.now()
      const st = await js(`window.pixvani.processing.start(${pid})`)
      if (!st.ok && !/already/.test(st.error)) throw new Error(st.error)
      let last = ''
      for (;;) {
        await sleep(3000)
        const a = (await js('window.pixvani.processing.active()')).data
        if (!a) break
        const line = `${a.stage} ${a.processed}/${a.total ?? '?'}${a.failed ? ` (${a.failed} failed)` : ''}${a.ratePerSec ? ` · ${a.ratePerSec.toFixed(1)}/s` : ''}${a.etaMs ? ` · ~${Math.round(a.etaMs / 60000)} min left` : ''}`
        if (line !== last) { log(line); last = line }
      }
      const wall = (Date.now() - t0) / 1000

      // 4. Report (paths are relative to the source folder; no photos or faces are copied)
      const q = (sql, ...a) => db.prepare(sql).all(...a)
      const one = (sql, ...a) => db.prepare(sql).get(...a)
      const images = one(`SELECT COUNT(*) total, SUM(meta_status='done') done, SUM(meta_status IN ('failed','unsupported')) failed, SUM(is_raw) raw,
        SUM(face_status='done') faced, SUM(face_status='failed') faceFailed, COALESCE(SUM(face_count),0) faces, ROUND(SUM(size_bytes)/1e9,2) gb FROM images WHERE project_id = ?`, pid)
      const facesHist = q(`SELECT CASE WHEN face_count IS NULL THEN 'n/a' WHEN face_count=0 THEN '0' WHEN face_count=1 THEN '1' WHEN face_count=2 THEN '2' WHEN face_count<=5 THEN '3-5'
        WHEN face_count<=10 THEN '6-10' WHEN face_count<=30 THEN '11-30' ELSE '31+' END b, COUNT(*) n FROM images WHERE project_id = ? GROUP BY b ORDER BY MIN(COALESCE(face_count,-1))`, pid)
      const kinds = q(`SELECT kind, COUNT(*) groups, SUM(needs_review) review, (SELECT COUNT(*) FROM similarity_group_members m JOIN similarity_groups g2 ON g2.id=m.group_id WHERE g2.project_id=? AND g2.kind=g.kind AND g2.dismissed=0) photos
        FROM similarity_groups g WHERE project_id = ? AND dismissed = 0 GROUP BY kind`, pid, pid)
      const people = q(`SELECT c.id, c.face_count faces, (SELECT COUNT(DISTINCT image_id) FROM faces WHERE cluster_id=c.id) photos FROM person_clusters c WHERE project_id = ? ORDER BY faces DESC LIMIT 15`, pid)
      const groups = q(`SELECT g.id, g.kind, g.confidence_label label, ROUND(g.confidence,2) conf, g.needs_review review, g.metrics_json metrics,
        (SELECT group_concat(i.rel_path, ' | ') FROM similarity_group_members m JOIN images i ON i.id=m.image_id WHERE m.group_id=g.id) members
        FROM similarity_groups g WHERE project_id = ? AND kind='similar' AND dismissed=0 ORDER BY g.needs_review DESC, json_extract(g.metrics_json,'$.size') DESC LIMIT 40`, pid)
      const events = q('SELECT level, message, created_at t FROM job_events WHERE project_id = ? ORDER BY id', pid)
      const stageTimes = []
      for (let i = 0; i < events.length - 1; i++) if (/^(Discovering|Reading metadata|Fingerprinting|Detecting faces)/.test(events[i].message))
        stageTimes.push({ stage: events[i].message.split(' ').slice(0, 2).join(' '), sec: (Date.parse(events[i + 1].t) - Date.parse(events[i].t)) / 1000 })
      const report = { source, wallSec: wall, images, facesHist, kinds, people, stageTimes, groups: groups.map((g) => ({ ...g, metrics: JSON.parse(g.metrics || '{}') })), warnings: events.filter((e) => e.level !== 'info' && e.level !== 'success').map((e) => e.message) }
      writeFileSync(path.join(reportDir, 'report.json'), JSON.stringify(report, null, 1))
      const md = [
        `# Pixvani run report — ${path.basename(source)}`, '',
        `Photos: ${images.total} (${images.gb} GB, ${images.raw} RAW) · read ${images.done} · unreadable ${images.failed} · wall time ${(wall / 60).toFixed(1)} min`,
        `Faces: ${images.faces} in ${images.faced} photos (${images.faceFailed} failed) · ${people.length ? `top people seen in ${people.map((p) => p.photos).join(', ')} photos` : 'no recurring people'}`, '',
        '## Stage times', ...stageTimes.map((s) => `- ${s.stage}: ${s.sec.toFixed(0)} s${images.total ? ` (${(s.sec / images.total * 1000).toFixed(0)} ms/photo)` : ''}`), '',
        '## Faces per photo', ...facesHist.map((h) => `- ${h.b}: ${h.n}`), '',
        '## Groups', ...kinds.map((k) => `- ${k.kind}: ${k.groups} groups, ${k.photos} photos, ${k.review} need review`), '',
        '## Similar groups (review first, then largest)',
        ...report.groups.map((g) => `- #${g.id} ${g.label} ${g.conf}${g.review ? ' REVIEW' : ''} · ${g.metrics.size} photos · people ${g.metrics.people ?? '?'}${g.metrics.faceUncertain ? ' · face uncertain' : ''} · scene ≥ ${g.metrics.minSceneSim?.toFixed?.(2) ?? '?'} · pHash ≤ ${g.metrics.maxPhashDistance}\n  ${g.members}`), '',
        '## Warnings', ...(report.warnings.length ? report.warnings.map((w) => `- ${w}`) : ['- none'])
      ].join('\n')
      writeFileSync(path.join(reportDir, 'report.md'), md)
      log(`Done in ${(wall / 60).toFixed(1)} min. Report: ${path.join(reportDir, 'report.md')}`)
      app.exit(0)
    } catch (e) {
      console.error('Run failed:', e)
      app.exit(1)
    }
  })
})
await import(pathToFileURL(path.join(root, 'out/main/index.js')).href)
