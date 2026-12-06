/**
 * "Keep this too": learns, from the user's own choices, which other shots of a similar-shot group they keep besides
 * the best one, and suggests such shots in groups they have not looked at. Pure; unit-tested.
 *
 * Measured on the user's wedding (2026-12-06, 61 groups they changed, 189 other shots, 59 of them kept): the user kept
 * shots close in score to the best one, in small groups. Logistic regression on two signals, the score gap to the best
 * shot and the group size, predicted held-out groups (leave-one-group-out) best; more signals (closed eyes, visual
 * distance, people, time, scene) did not help on this little data. At 0.65 it found 19 of the 59 with 1 wrong, and would
 * suggest about 93 shots in the 379 groups the user had not touched. The user confirms every suggestion.
 */

export interface ExtraKeepExample {
  /** Points behind the group's best shot (quality score, 0–100 within the group). */
  gap: number
  /** Shots in the group. */
  size: number
  /** The user kept it (true) or left it out (false). */
  kept: boolean
}

/** Weights fitted on the measured data: bias, gap, size. Used alone until the user's answers add to them. */
export const DEFAULT_WEIGHTS: readonly number[] = [2.453, -0.659, -1.719]
/** Suggest a shot when the chance the user keeps it is at least this. */
export const SUGGEST_AT = 0.65
/** How strongly the defaults hold (L2 pull towards them; the measured fit used the same strength towards 0). */
const PRIOR_STRENGTH = 2

export const features = (gap: number, size: number): number[] => [1, Math.min(Math.max(gap, 0), 60) / 20, Math.log(Math.max(size, 2))]

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z))
export const keepChance = (w: readonly number[], gap: number, size: number) => sigmoid(features(gap, size).reduce((s, x, i) => s + x * w[i], 0))

/**
 * Weights from the user's examples, pulled towards the defaults (a Gaussian prior around them), so a handful of answers
 * shifts the model a little and many answers shift it a lot.
 */
export function train(examples: ExtraKeepExample[], prior: readonly number[] = DEFAULT_WEIGHTS): number[] {
  const w = [...prior]
  if (!examples.length) return w
  const X = examples.map((e) => features(e.gap, e.size)), y = examples.map((e) => (e.kept ? 1 : 0))
  const lr = 0.5, n = examples.length
  for (let it = 0; it < 2000; it++) {
    const grad = w.map((wi, j) => PRIOR_STRENGTH * (wi - prior[j]))
    for (let i = 0; i < n; i++) {
      const p = sigmoid(X[i].reduce((s, x, j) => s + x * w[j], 0))
      for (let j = 0; j < w.length; j++) grad[j] += (p - y[i]) * X[i][j]
    }
    for (let j = 0; j < w.length; j++) w[j] -= (lr * grad[j]) / (n + PRIOR_STRENGTH)
  }
  return w
}

/** Why a shot is suggested, in the user's terms. */
export function suggestionReason(gap: number, size: number, chance: number): string {
  const close = gap <= 0 ? 'scores the same as the kept shot' : `is ${gap} point${gap === 1 ? '' : 's'} behind the kept shot`
  return `It ${close} in a group of ${size}. You usually keep shots like this (${Math.round(chance * 100)}% likely).`
}
