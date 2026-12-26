import type { HiggsflowApi } from '../../preload'

declare global {
  interface Window {
    higgsflow: HiggsflowApi
  }
}
