/** PROTOTYPE ONLY: stands in for real generation and prices. Nothing here reaches Higgsfield. */
import type { MediaKind } from './types'

const BASE_CREDITS: Record<MediaKind, number> = { image: 1, video: 2, audio: 0.5, '3d': 8 }

export function fakeCredits(kind: MediaKind, params: Record<string, unknown>): number {
  const seconds = kind === 'video' && typeof params.duration === 'number' ? params.duration : 1
  const large = params.resolution === '4k' || params.mode === '4k' ? 3 : params.resolution === '1080p' ? 1.5 : 1
  return BASE_CREDITS[kind] * seconds * large
}

export const fakeDelay = (kind: MediaKind): number => (kind === 'image' ? 1200 : 2400)

/** A cube that any 3D program opens. The window draws its own, coloured by the seed. */
export const FAKE_CUBE = `data:model/obj,${encodeURIComponent(`# HiggsFlow demo
o Cube
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 0 0 1
v 1 0 1
v 1 1 1
v 0 1 1
f 4 3 2 1
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`)}`

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

/** A coloured placeholder. The same seed always gives the same picture. */
export function fakePicture(kind: MediaKind, seed: number, name: string, ratio: string): string {
  const [w = 1, h = 1] = /^\d+:\d+$/.test(ratio) ? ratio.split(':').map(Number) : []
  const width = Math.round(480 * Math.min(1, w / h))
  const height = Math.round((width * h) / w)
  const hue = (seed * 47) % 360
  const at = (salt: number, size: number) => (((seed * salt) % 80) / 100 + 0.1) * size
  const moving = kind === 'video'
  const slide = moving
    ? `<animate attributeName="cx" values="${width * 0.1};${width * 0.9};${width * 0.1}" dur="4s" repeatCount="indefinite"/>`
    : ''
  const bars = Array.from({ length: 48 }, (_, i) => {
    const size = 12 + Math.abs(Math.sin(i * 0.7 + seed) * Math.cos(i * 0.23 + seed)) * height * 0.6
    return `<rect x="${(i + 0.5) * (width / 49)}" y="${(height - size) / 2}" width="4" height="${size}" rx="2" fill="hsl(${hue} 70% 65%)"/>`
  }).join('')
  const scene = `<circle cx="${at(7, width)}" cy="${at(13, height)}" r="${width * 0.18}" fill="hsl(${(hue + 40) % 360} 80% 70%)" opacity=".8">${slide}</circle>
    <path d="M0 ${height} L0 ${height * 0.7} Q${width * 0.3} ${at(3, height)} ${width * 0.6} ${height * 0.72} T${width} ${height * 0.6} L${width} ${height}Z" fill="hsl(${hue} 45% 18%)"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="hsl(${hue} 55% 42%)"/><stop offset="1" stop-color="hsl(${(hue + 70) % 360} 50% 22%)"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="${kind === 'audio' ? '#18181b' : 'url(#g)'}"/>${kind === 'audio' ? bars : scene}
    <text x="14" y="${height - 14}" font-family="system-ui" font-size="15" fill="#fff" opacity=".85">${escape(name)} · demo</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}
