import type { Db } from '../connection'
import { transaction } from '../connection'
import { listGroups } from './groups'
import { projectMode, setOverride } from './selection'
import { type ExtraKeepExample, SUGGEST_AT, keepChance, suggestionReason, train } from '../../shared/learn/extraKeeps'
import type { DuplicateGroup, KeepSuggestion } from '../../shared/types'

type Member = DuplicateGroup['members'][number]

/** The group's best shot: highest quality score, the representative on a tie. */
function best(g: DuplicateGroup): Member | null {
  if (!g.members.every((m) => m.quality)) return null
  return [...g.members].sort((a, b) => b.quality!.score - a.quality!.score || Number(b.imageId === g.representativeId) - Number(a.imageId === g.representativeId))[0]
}
const gapTo = (b: Member, m: Member) => Math.round(b.quality!.score - m.quality!.score)

/** An answer to a suggestion; one given in bulk ("Keep all") does not teach the learner. */
export interface Answer { answer: 'keep' | 'no'; bulk: boolean }

function answersOf(db: Db, projectId?: number): Map<number, Answer> {
  const rows = (projectId == null
    ? db.prepare('SELECT image_id id, answer a, bulk b FROM suggestion_answers').all()
    : db.prepare('SELECT image_id id, answer a, bulk b FROM suggestion_answers WHERE project_id = ?').all(projectId)) as { id: number; a: 'keep' | 'no'; b: number }[]
  return new Map(rows.map((r) => [r.id, { answer: r.a, bulk: r.b === 1 }]))
}

/** The user chose for a shot themselves (not by answering a suggestion). */
const ownChoice = (m: Member, answers: Map<number, unknown>) => m.selection?.auto === false && !answers.has(m.imageId)

/**
 * Examples from groups: in a similar-shot group where the user chose for any shot themselves, each shot other than the
 * best one is an example (kept or left out, as it ends up). In a group touched only by answering suggestions, only the
 * answered shots are examples (the rest were not looked at), and not those answered in bulk. Pure.
 */
export function examplesFrom(groups: DuplicateGroup[], answers: Map<number, Answer>): ExtraKeepExample[] {
  const out: ExtraKeepExample[] = []
  for (const g of groups) {
    const b = g.kind === 'similar' && !g.dismissed ? best(g) : null
    if (!b) continue
    const looked = g.members.some((m) => ownChoice(m, answers))
    for (const m of g.members) {
      if (m === b || !m.selection || m.selection.decision === 'undecided') continue
      const a = answers.get(m.imageId)
      if (looked || (a && !a.bulk)) out.push({ gap: gapTo(b, m), size: g.members.length, kept: m.selection.decision === 'keep' })
    }
  }
  return out
}

/**
 * Shots the user would probably keep too, in groups they have not chosen in: left out automatically and likely enough
 * by the learned weights. Most likely first. Pure.
 */
export function suggestFrom(groups: DuplicateGroup[], answers: Map<number, unknown>, w: readonly number[]): KeepSuggestion[] {
  const items: KeepSuggestion[] = []
  for (const g of groups) {
    const b = g.kind === 'similar' && !g.dismissed ? best(g) : null
    if (!b || g.members.some((m) => ownChoice(m, answers))) continue
    for (const m of g.members) {
      if (m === b || answers.has(m.imageId) || !m.selection?.auto || m.selection.decision !== 'reject') continue
      const gap = gapTo(b, m), chance = keepChance(w, gap, g.members.length)
      if (chance < SUGGEST_AT) continue
      items.push({ imageId: m.imageId, filename: m.filename, hasThumb: m.hasThumb, groupId: g.id, size: g.members.length, gap, chance,
        bestId: b.imageId, bestFilename: b.filename, reason: suggestionReason(gap, g.members.length, chance) })
    }
  }
  return items.sort((a, b) => b.chance - a.chance || a.groupId - b.groupId)
}

const similarGroups = (db: Db, projectId: number) => listGroups(db, projectId, { kind: 'similar', offset: 0, limit: 1_000_000 })

/** The user's examples from every project (their taste carries over between shoots). */
export function extraKeepExamples(db: Db): ExtraKeepExample[] {
  const answers = answersOf(db)
  return (db.prepare('SELECT id FROM projects').all() as { id: number }[]).flatMap(({ id }) => examplesFrom(similarGroups(db, id), answers))
}

/** Suggestions for a project, from weights trained on all the user's examples. None in Manual mode. */
export function listSuggestions(db: Db, projectId: number): { items: KeepSuggestion[]; examples: number } {
  if (projectMode(db, projectId) === 'manual') return { items: [], examples: 0 }
  const examples = extraKeepExamples(db)
  return { items: suggestFrom(similarGroups(db, projectId), answersOf(db, projectId), train(examples)), examples: examples.length }
}

/**
 * Answers to suggestions: 'keep' keeps the shot, 'no' leaves it out (both as the user's choice), null takes the answer
 * back. `bulk` ("Keep all") keeps the choices without teaching the learner.
 */
export function answerSuggestions(db: Db, items: { imageId: number; answer: 'keep' | 'no' | null }[], bulk = false) {
  transaction(db, () => {
    for (const { imageId, answer } of items) {
      const pid = setOverride(db, imageId, answer === 'keep' ? 'keep' : answer === 'no' ? 'reject' : null)
      if (answer) db.prepare(`INSERT INTO suggestion_answers (image_id, project_id, answer, bulk) VALUES (?, ?, ?, ?)
        ON CONFLICT(image_id) DO UPDATE SET answer = excluded.answer, bulk = excluded.bulk, created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(imageId, pid, answer, bulk ? 1 : 0)
      else db.prepare('DELETE FROM suggestion_answers WHERE image_id = ?').run(imageId)
    }
  })
}
