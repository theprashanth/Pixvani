import type { PixvaniApi } from '../../../shared/contracts/ipc'

declare global {
  interface Window { pixvani: PixvaniApi }
}
export {}
