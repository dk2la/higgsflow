import { AudioLines, Box, Clapperboard, Image, Type } from 'lucide-react'
import type { Kind } from '../../../shared/types'

export const KIND_LABEL: Record<Kind, string> = { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio', '3d': '3D' }
export const KIND_COLOR: Record<Kind, string> = {
  text: 'var(--text-kind)',
  image: 'var(--image-kind)',
  video: 'var(--video-kind)',
  audio: 'var(--audio-kind)',
  '3d': 'var(--three-kind)',
}
const ICONS = { text: Type, image: Image, video: Clapperboard, audio: AudioLines, '3d': Box }

export function KindIcon({ kind }: { kind: Kind }) {
  const Icon = ICONS[kind]
  return <Icon color={KIND_COLOR[kind]} />
}
