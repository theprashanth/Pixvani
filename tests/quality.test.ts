import { describe, expect, it } from 'vitest'
import { faceStates, scoreGroup, type QFace, type QPhoto } from '../apps/desktop/electron/analysis/quality'
import { compareShots } from '../shared/compare'

const face = (o: Partial<QFace> = {}): QFace => ({ w: 0.1, h: 0.12, sizePx: 120, label: null, eyesFound: true, blinkLeft: 0.05, blinkRight: 0.05, sharpness: 400, clipped: 0, ...o })
const m = (o: Partial<NonNullable<QPhoto['m']>> = {}) => ({ sharpness: 1500, brightness: 0.5, clippedHighlights: 0.01, crushedShadows: 0.01, noise: 2, ...o })
const photo = (imageId: number, faces: QFace[], mo: Partial<NonNullable<QPhoto['m']>> = {}): QPhoto => ({ imageId, m: m(mo), faces })

describe('quality scoring (relative within a shot group)', () => {
  it('one guest blinking in a group photo costs a little; the photo is still scored, not dropped', () => {
    const group = Array.from({ length: 10 }, () => face())
    const s = scoreGroup([photo(1, group), photo(2, group.map((f, i) => (i === 3 ? face({ blinkLeft: 0.9, blinkRight: 0.9 }) : f)))])
    expect(s.get(1)!.rank).toBe(1)
    expect(s.get(2)!.score).toBeGreaterThan(80)
    expect(s.get(2)!.reasons[0]).toMatch(/Eyes closed/)
    expect(s.get(2)!.eyesClosed).toBe(1)
  })

  it('the bride blinking costs three times as much as a guest', () => {
    const base = [face({ label: 'bride' }), face()]
    const brideBlinks = scoreGroup([photo(1, base), photo(2, [face({ label: 'bride', blinkLeft: 0.9, blinkRight: 0.9 }), face()])]).get(2)!
    const guestBlinks = scoreGroup([photo(1, base), photo(2, [face({ label: 'bride' }), face({ blinkLeft: 0.9, blinkRight: 0.9 })])]).get(2)!
    expect(100 - brideBlinks.score).toBeGreaterThanOrEqual(3 * (100 - guestBlinks.score) - 1)
    expect(brideBlinks.profile).toBe('couple')
  })

  it('when every shot has a blink, the one with the fewest still wins', () => {
    const blink = face({ blinkLeft: 0.9, blinkRight: 0.9 })
    const s = scoreGroup([photo(1, [blink, blink, face()]), photo(2, [blink, face(), face()])])
    expect(s.get(2)!.rank).toBe(1)
  })

  it('background faces are ignored', () => {
    const tiny = face({ w: 0.02, h: 0.02, sizePx: 20, blinkLeft: 0.95, blinkRight: 0.95 })
    const s = scoreGroup([photo(1, [face(), face()]), photo(2, [face(), face(), tiny])])
    expect(s.get(2)!.score).toBe(100)
  })

  it('sharpness is relative: a soft frame loses only to its own group', () => {
    const s = scoreGroup([photo(1, [face()], { sharpness: 600 }), photo(2, [face({ sharpness: 100 })], { sharpness: 150 })])
    expect(s.get(1)!.score).toBe(100) // 600 would be "low" in absolute terms; here it is the best
    expect(s.get(2)!.reasons.join(' ')).toMatch(/Faces less sharp/)
  })

  it('scene (venue) groups weigh overall sharpness and exposure', () => {
    const s = scoreGroup([photo(1, [], { sharpness: 4000 }), photo(2, [], { sharpness: 2000, clippedHighlights: 0.08 })])
    expect(s.get(1)!.profile).toBe('scene')
    expect(s.get(2)!.reasons.some((r) => /highlights/.test(r))).toBe(true)
  })

  it('a photo without measurements, or a group of one, gets no score', () => {
    expect(scoreGroup([photo(1, [face()])]).size).toBe(0)
    expect(scoreGroup([photo(1, [face()]), { imageId: 2, m: null, faces: [] }]).size).toBe(0)
  })

  it('weights change the ranking: eyes vs sharpness', () => {
    const a = photo(1, [face({ blinkLeft: 0.7, blinkRight: 0.7 })], { sharpness: 3000 })
    const b = photo(2, [face()], { sharpness: 1000 })
    expect(scoreGroup([a, b], { eyes: 2, faceSharpness: 0, sharpness: 0.2, exposure: 1, noise: 0, pose: 0, expression: 0 }).get(2)!.rank).toBe(1)
    expect(scoreGroup([a, b], { eyes: 0, faceSharpness: 0, sharpness: 2, exposure: 1, noise: 0, pose: 0, expression: 0 }).get(1)!.rank).toBe(1)
  })

  it('wide group photos: tiny faces whose eyes were read in the original count; ones too small to read do not', () => {
    // ~18 px in the 1600 px copy (no face sharpness), ~70 px in the original where the eye model read them.
    const g = (o: Partial<QFace> = {}) => face({ w: 0.012, h: 0.018, sizePx: 18, eyePx: 70, sharpness: 50, ...o })
    const crowd = Array.from({ length: 30 }, () => g())
    const blink = { blinkLeft: 0.9, blinkRight: 0.9 }
    const s = scoreGroup([photo(1, crowd), photo(2, crowd.map((f, i) => (i < 3 ? g(blink) : f)))])
    expect(s.get(1)!.profile).toBe('people')
    expect(s.get(1)!.rank).toBe(1)
    expect(s.get(2)!.eyesClosed).toBe(3)
    const tiny = (o: Partial<QFace> = {}) => g({ eyePx: 30, ...o })
    const t = scoreGroup([photo(1, crowd.map(() => tiny())), photo(2, crowd.map((_, i) => (i < 3 ? tiny(blink) : tiny())))])
    expect(t.get(2)!.eyesClosed).toBe(0)
    expect(t.get(1)!.profile).toBe('scene')
  })

  it('a mid-size face measured in a small image only: eyes are not trusted below the eye size', () => {
    const f = (o: Partial<QFace> = {}) => face({ sizePx: 30, eyePx: 30, ...o })
    const s = scoreGroup([photo(1, [f(), f()]), photo(2, [f({ blinkLeft: 0.9, blinkRight: 0.9 }), f()])])
    expect(s.get(2)!.eyesClosed).toBe(0)
    expect(s.get(2)!.profile).toBe('people') // still main subjects for face sharpness
  })

  it('a main person turned away or hidden loses to the shot where their face is seen; a candid profile alone is not penalised', () => {
    const away = { eyesFound: false, blinkLeft: null, blinkRight: null }
    const s = scoreGroup([photo(1, [face(), face()]), photo(2, [face(away), face()])])
    expect(s.get(1)!.rank).toBe(1)
    expect(s.get(2)!.reasons.join()).toMatch(/turned away or hidden: 1 more main person/)
    const both = scoreGroup([photo(1, [face(away)]), photo(2, [face(away)])])
    expect(both.get(1)!.score).toBe(100)
    expect(both.get(2)!.score).toBe(100)
  })

  it('more smiles rank higher, but a smile counts less than a blink', () => {
    const s = scoreGroup([photo(1, [face({ smile: 0.8 }), face({ smile: 0.7 })]), photo(2, [face({ smile: 0.05 }), face({ smile: 0.7 })])])
    expect(s.get(1)!.rank).toBe(1)
    expect(s.get(2)!.reasons.join()).toMatch(/Fewer smiles/)
    // smiling with a blink vs neutral with open eyes: open eyes win
    const t = scoreGroup([photo(1, [face({ smile: 0.9, blinkLeft: 0.9, blinkRight: 0.9 })]), photo(2, [face({ smile: 0 })])])
    expect(t.get(2)!.rank).toBe(1)
  })

  it('one blurred face cannot hide behind a sharp one', () => {
    // Same average face sharpness (log2 mean), but photo 2 has one face much softer.
    const s = scoreGroup([photo(1, [face({ sharpness: 400 }), face({ sharpness: 400 })]), photo(2, [face({ sharpness: 1600 }), face({ sharpness: 100 })])])
    expect(s.get(1)!.rank).toBe(1)
    expect(s.get(2)!.reasons.join()).toMatch(/Softest face/)
  })

  it('reports how many main faces had readable eyes, and a confidence', () => {
    const s = scoreGroup([photo(1, [face(), face({ eyesFound: false }), face({ eyesFound: false })]), photo(2, [face(), face(), face()])])
    expect(s.get(1)).toMatchObject({ mainFaces: 3, eyesRead: 1, confidence: 'low' })
    expect(s.get(2)).toMatchObject({ mainFaces: 3, eyesRead: 3, confidence: 'high' })
    const scene = scoreGroup([photo(1, []), photo(2, [], { sharpness: 900 })])
    expect(scene.get(1)!.confidence).toBe('high')
  })

  it('looking down counts as closed eyes, even when everyone looks down (user decision)', () => {
    const down = (o: Partial<QFace> = {}) => face({ lookDown: 0.7, ...o })
    const s = scoreGroup([photo(1, [down(), down(), down()]), photo(2, [down({ blinkLeft: 0.8, blinkRight: 0.8 }), down(), down()])])
    expect(s.get(2)!.eyesClosed).toBe(1)
  })

  it('a face partly covered (low detection confidence) loses to the shot where it is clear', () => {
    const s = scoreGroup([photo(1, [face({ detScore: 0.95 }), face({ detScore: 0.95 })]), photo(2, [face({ detScore: 0.66 }), face({ detScore: 0.95 })])])
    expect(s.get(1)!.rank).toBe(1)
    expect(s.get(2)!.reasons.join()).toMatch(/partly covered: 1 more main person/)
  })
})

describe('shot-by-shot comparison', () => {
  it('terms add up to the points lost and name what separates two shots', () => {
    const base = Array.from({ length: 4 }, () => face())
    const s = scoreGroup([photo(1, base), photo(2, base.map((f, i) => (i < 2 ? face({ blinkLeft: 0.9, blinkRight: 0.9 }) : f)), { sharpness: 750 })])
    const a = s.get(1)!, b = s.get(2)!
    const lost = Object.values(b.terms).reduce((x, y) => x + y, 0)
    expect(Math.abs(100 - lost - b.score)).toBeLessThanOrEqual(1)
    expect(b.counts.closed).toBe(2)
    const d = compareShots(b, a)
    expect(d[0]).toMatchObject({ term: 'eyes', left: '2 people', right: '0 people', better: 'right' })
    expect(d.some((x) => x.term === 'sharp' && x.better === 'right')).toBe(true)
    // Mirrored when the sides swap; identical shots show nothing.
    expect(compareShots(a, b)[0].better).toBe('left')
    expect(compareShots(a, a)).toEqual([])
  })

  it('face states follow the score rules', () => {
    const st = faceStates([face(), face({ blinkLeft: 0.9, blinkRight: 0.9 }), face({ eyesFound: false }), face({ w: 0.01, h: 0.01, sizePx: 10 }), face({ smile: 0.7 })])
    expect(st.map((x) => x.eyes)).toEqual(['open', 'closed', 'unread', 'unread', 'open'])
    expect(st[2].turned).toBe(true)
    expect(st[3].main).toBe(false)
    expect(st[4].smile).toBe(true)
  })
})
