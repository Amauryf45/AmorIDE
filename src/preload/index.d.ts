import type { AmorApi } from '../shared/types'

declare global {
  interface Window {
    api: AmorApi
  }
}
