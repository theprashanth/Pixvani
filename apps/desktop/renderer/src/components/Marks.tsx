import { Star } from 'lucide-react'
import type { ColorLabel } from '@shared/types'
import { cx } from '../lib/format'

/** Colour labels with Lightroom's keys: 6 red, 7 yellow, 8 green, 9 blue (purple has no key). */
export const COLORS: { c: ColorLabel; key?: string; name: string; cls: string }[] = [
  { c: 'red', key: '6', name: 'Red', cls: 'bg-[#e5484d]' },
  { c: 'yellow', key: '7', name: 'Yellow', cls: 'bg-[#f5c518]' },
  { c: 'green', key: '8', name: 'Green', cls: 'bg-[#30a46c]' },
  { c: 'blue', key: '9', name: 'Blue', cls: 'bg-[#3e63dd]' },
  { c: 'purple', name: 'Purple', cls: 'bg-[#8e4ec6]' }
]
export const colorCls = (c: ColorLabel | null | undefined) => COLORS.find((x) => x.c === c)?.cls ?? ''

export { markForKey } from '@shared/marks'

/** Stars for a rating (nothing when 0). */
export function Stars({ rating, className }: { rating: number; className?: string }) {
  if (!rating) return null
  return (
    <span className={cx('inline-flex items-center gap-px', className)} title={`${rating} star${rating === 1 ? '' : 's'}`} data-testid="stars">
      {Array.from({ length: rating }, (_, i) => <Star key={i} className="size-2.5 fill-current" />)}
    </span>
  )
}

export function ColorDot({ color, className }: { color: ColorLabel | null | undefined; className?: string }) {
  if (!color) return null
  return <span className={cx('inline-block size-2.5 rounded-full ring-1 ring-white/70', colorCls(color), className)} title={`${COLORS.find((x) => x.c === color)?.name} label`} data-testid="color-label" />
}
