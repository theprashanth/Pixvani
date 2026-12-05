import { describe, expect, it } from 'vitest'
import { buildFaceColumns } from '../apps/desktop/renderer/src/components/ShotCompare'
import type { DuplicateGroup, FaceBox } from '../shared/types'

type Member = DuplicateGroup['members'][number]
const m = (imageId: number) => ({ imageId, filename: `${imageId}.jpg` }) as Member
const box = (id: number, x: number, over: Partial<FaceBox> = {}): FaceBox => ({ id, x, y: 0.3, w: 0.1, h: 0.1, confidence: 0.95, sizePx: 80, clusterId: null, label: null,
  state: { main: true, eyes: 'open', turned: false, covered: false, smile: false }, ...over })

describe('faces grid columns', () => {
  it('leaves out doubtful detections with no eyes (flowers, hands) but keeps real turned faces', () => {
    const turned = { main: true, eyes: 'unread' as const, turned: true, covered: false, smile: false }
    const faces = { 1: [box(1, 0.1), box(2, 0.5, { confidence: 0.7, state: turned }), box(3, 0.8, { confidence: 0.88, state: turned })],
      2: [box(4, 0.1), box(5, 0.5, { confidence: 0.7, state: turned }), box(6, 0.8, { confidence: 0.88, state: turned })] }
    const { columns, rows } = buildFaceColumns([m(1), m(2)], faces)
    expect(columns).toHaveLength(2)
    expect(Object.values(rows[0].cells).map((f) => f.id).sort()).toEqual([1, 3])
  })
})
