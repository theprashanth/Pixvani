/**
 * Phase 5 user validation: "which is better?" pairs from a processed project, then agreement with the scorer.
 *
 *   node scripts/quality-pairs.mjs export <userData> <out.html> [count=60]
 *     Writes a self-contained labelling page (thumbnails embedded). Keep it out of the repo: it contains photos.
 *     Keys: 1 = left better, 2 = right better, 0 = same, 3 = keep both (each is worth keeping), ← undo. "Download labels" saves labels.json.
 *   node scripts/quality-pairs.mjs score <userData> <labels.json> [weights-json]
 *     Re-scores with the current quality.ts (and optional weights) and reports agreement with the labels.
 *
 * Pairs are drawn from shot groups only (that is where the scorer is used), across score gaps from 0 to large.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [cmd, userData, file, extra] = process.argv.slice(2)
if (!['export', 'score'].includes(cmd) || !userData || !file) { console.error('usage: export <userData> <out.html> [count] | score <userData> <labels.json> [weights-json]'); process.exit(1) }

const vite = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false })
const { openDatabase } = await vite.ssrLoadModule('/database/connection.ts')
const { loadQualityPhotos } = await vite.ssrLoadModule('/database/repositories/groups.ts')
const { scoreGroup, DEFAULT_WEIGHTS } = await vite.ssrLoadModule('/apps/desktop/electron/analysis/quality.ts')
const db = openDatabase(path.join(userData, 'pixvani.db'))

function scoredGroups(weights) {
  const groups = db.prepare(`SELECT g.id, group_concat(m.image_id) ids FROM similarity_groups g JOIN similarity_group_members m ON m.group_id = g.id
    WHERE g.kind = 'similar' AND g.dismissed = 0 GROUP BY g.id ORDER BY g.id`).all()
  return groups.map((g) => ({ id: g.id, scores: scoreGroup(loadQualityPhotos(db, g.ids.split(',').map(Number)), weights) })).filter((g) => g.scores.size >= 2)
}

// Deterministic shuffle so a re-export gives the same pairs.
let seed = 42
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

if (cmd === 'export') {
  const count = Number(extra ?? 60)
  const cands = []
  for (const g of scoredGroups(DEFAULT_WEIGHTS)) {
    const ids = [...g.scores.keys()]
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = g.scores.get(ids[i]), b = g.scores.get(ids[j])
      cands.push({ group: g.id, a: ids[i], b: ids[j], gap: Math.abs(a.score - b.score), profile: a.profile })
    }
  }
  // Spread over gap bands (0–2, 3–9, 10–24, 25+) and at most 3 pairs per group, so no burst dominates.
  const bands = [[0, 2], [3, 9], [10, 24], [25, 101]].map(([lo, hi]) => cands.filter((c) => c.gap >= lo && c.gap <= hi).sort(() => rnd() - 0.5))
  const perGroup = new Map(), pairs = []
  for (let k = 0; pairs.length < count && bands.some((b) => b.length); k++) {
    const c = bands[k % 4].shift()
    if (!c || (perGroup.get(c.group) ?? 0) >= 3) continue
    perGroup.set(c.group, (perGroup.get(c.group) ?? 0) + 1)
    pairs.push(rnd() < 0.5 ? c : { ...c, a: c.b, b: c.a }) // random sides, no position bias
  }
  const thumb = (id) => {
    const r = db.prepare('SELECT thumb_path p FROM images WHERE id = ?').get(id)
    const local = r?.p && path.join(userData, 'thumbs', ...r.p.split(path.sep).slice(-2))
    const p = r?.p && existsSync(r.p) ? r.p : local
    return p && existsSync(p) ? `data:image/jpeg;base64,${readFileSync(p).toString('base64')}` : ''
  }
  // Full-resolution originals are loaded from disk by the page (file://, nothing copied); the main faces are
  // shown enlarged underneath, because eyes cannot be judged on a 512 px thumbnail of a group shot.
  const src = (id) => db.prepare('SELECT abs_path p FROM images WHERE id = ?').get(id)?.p
  const mainFaces = (id) => {
    const fs = db.prepare('SELECT x, y, w, h, size_px s FROM faces WHERE image_id = ? ORDER BY w * h DESC').all(id)
    const max = Math.sqrt(fs[0] ? fs[0].w * fs[0].h : 0)
    return fs.filter((f) => f.s >= 24 && Math.sqrt(f.w * f.h) >= 0.5 * max).slice(0, 6).map((f) => [f.x, f.y, f.w, f.h])
  }
  const data = pairs.map((p) => ({ group: p.group, a: p.a, b: p.b, ta: thumb(p.a), tb: thumb(p.b), fa: src(p.a), fb: src(p.b), ca: mainFaces(p.a), cb: mainFaces(p.b) }))
  writeFileSync(file, page(data))
  console.log(`Wrote ${pairs.length} pairs from ${perGroup.size} groups (${cands.length} candidates) → ${file}`)
} else {
  const labels = JSON.parse(readFileSync(file, 'utf8'))
  const weights = extra ? { ...DEFAULT_WEIGHTS, ...JSON.parse(extra) } : DEFAULT_WEIGHTS
  // Look pairs up by their photos: group ids change whenever grouping is re-run.
  const groups = scoredGroups(weights)
  const groupOf = (l) => groups.find((g) => g.scores.has(l.a) && g.scores.has(l.b))?.scores
  let unmatched = 0
  let agree = 0, disagree = 0, ties = 0, scorerTie = 0
  const both = []
  const byProfile = {}, misses = []
  for (const l of labels) {
    const s = groupOf(l); const a = s?.get(l.a), b = s?.get(l.b)
    if (!a || !b) { unmatched++; continue }
    if (l.pick === 0) { ties++; continue }
    // "Keep both" is not a quality judgement: the pair differs in something worth keeping (expression, gesture, people).
    if (l.pick === 3) { both.push({ ...l, gap: Math.abs(a.score - b.score) }); continue }
    const want = l.pick === 1 ? 1 : -1, got = Math.sign(a.score - b.score)
    const pr = (byProfile[a.profile] ??= { agree: 0, n: 0 }); pr.n++
    if (got === 0) { scorerTie++; continue }
    if (got === want) { agree++; pr.agree++ } else { disagree++; misses.push({ ...l, sa: a.score, sb: b.score, ra: a.reasons, rb: b.reasons }) }
  }
  const n = agree + disagree
  console.log(`Weights: ${JSON.stringify(weights)}`)
  if (unmatched) console.log(`${unmatched} labelled pair(s) are no longer in one shot group and were skipped.`)
  console.log(`Agreement: ${agree}/${n} = ${n ? ((100 * agree) / n).toFixed(0) : '–'}% (user "same": ${ties}, scorer tie on a user preference: ${scorerTie})`)
  for (const [k, v] of Object.entries(byProfile)) console.log(`  ${k}: ${v.agree}/${v.n}`)
  console.log(`Keep both: ${both.length}${both.length ? ` (groups ${[...new Set(both.map((b) => b.group))].join(', ')}; score gaps ${both.map((b) => b.gap).join(', ')})` : ''}`)
  console.log('Disagreements (user preferred the lower score):')
  for (const m of misses) {
    const [win, lose] = m.pick === 1 ? [[m.a, m.sa, m.ra], [m.b, m.sb, m.rb]] : [[m.b, m.sb, m.rb], [m.a, m.sa, m.ra]]
    console.log(`  group ${m.group}: picked #${win[0]} (${win[1]}: ${win[2].join('; ') || 'best'}) over #${lose[0]} (${lose[1]}: ${lose[2].join('; ') || 'best'})`)
  }
}
await vite.close()

function page(data) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Which is better?</title><style>
body{margin:0;font:15px system-ui;background:#111;color:#eee;display:flex;flex-direction:column;height:100vh}
header{padding:10px 16px;display:flex;gap:16px;align-items:center}main{flex:1;display:flex;gap:8px;padding:0 8px;min-height:0}
figure{flex:1;margin:0;display:flex;flex-direction:column;align-items:center;min-height:0;cursor:pointer}figure img{max-width:100%;max-height:calc(100% - 170px);object-fit:contain;min-height:0}
figcaption{padding:6px;color:#aaa}.faces{display:flex;gap:4px;flex-wrap:wrap;justify-content:center;padding:4px}.faces canvas{height:150px;border-radius:4px;background:#222}footer{padding:10px 16px;display:flex;gap:8px;justify-content:center}button{font:inherit;padding:6px 14px}
</style></head><body><header><b>Which photo would you keep?</b><span id="n"></span><span style="color:#888">1 = left · 2 = right · 0 = same · 3 = keep both · ← undo</span>
<button id="dl" style="margin-left:auto">Download labels</button></header>
<main><figure id="L"><img id="ia"><div class="faces" id="xa"></div><figcaption>1 · left</figcaption></figure><figure id="R"><img id="ib"><div class="faces" id="xb"></div><figcaption>2 · right</figcaption></figure></main>
<footer><button data-p="1">Left better</button><button data-p="0">Same / can't tell</button><button data-p="3">Keep both</button><button data-p="2">Right better</button></footer>
<script>
const D=${JSON.stringify(data)};const K='qp-faces';let L=[];try{L=JSON.parse(localStorage.getItem(K)||'[]')}catch{}
const save=()=>{try{localStorage.setItem(K,JSON.stringify(L))}catch{}}
const url=p=>p?'file://'+p.split('/').map(encodeURIComponent).join('/'):''
function load(img,box,thumb,full,faces){img.src=thumb;box.innerHTML='';if(!full)return;const f=new Image();f.onload=()=>{img.src=f.src;
 for(const[x,y,w,h]of faces){const pad=0.4,W=f.naturalWidth,H=f.naturalHeight,sx=Math.max(0,(x-w*pad)*W),sy=Math.max(0,(y-h*pad)*H),sw=Math.min(W-sx,w*(1+2*pad)*W),sh=Math.min(H-sy,h*(1+2*pad)*H);
 const c=document.createElement('canvas');c.width=300;c.height=Math.round(300*sh/sw);c.getContext('2d').drawImage(f,sx,sy,sw,sh,0,0,c.width,c.height);box.appendChild(c)}};f.src=url(full)}
function show(){const i=L.length;n.textContent=i<D.length?(i+1)+' / '+D.length:'Done: '+D.length+' labelled — download the labels';
 const d=D[i];if(!d){ia.src=ib.src='';xa.innerHTML=xb.innerHTML='';return}load(ia,xa,d.ta,d.fa,d.ca);load(ib,xb,d.tb,d.fb,d.cb)}
function pick(p){if(L.length>=D.length)return;const d=D[L.length];L.push({group:d.group,a:d.a,b:d.b,pick:p});save();show()}
document.onkeydown=e=>{if(e.key==='1')pick(1);else if(e.key==='2')pick(2);else if(e.key==='0')pick(0);else if(e.key==='3')pick(3);else if(e.key==='ArrowLeft'){L.pop();save();show()}}
L_=document.getElementById('L');L_.onclick=()=>pick(1);document.getElementById('R').onclick=()=>pick(2)
document.querySelectorAll('footer button').forEach(b=>b.onclick=()=>pick(+b.dataset.p))
dl.onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(L,null,1)],{type:'application/json'}));a.download='labels-faces.json';a.click()}
show()</script></body></html>`
}
