import type { Model, Param } from './types'

const param = (name: string, type: string, more: Partial<Param> = {}): Param => ({
  name,
  type,
  default: null,
  required: false,
  ...more,
})
const prompt = param('prompt', 'string', { required: true })
const ratio = (...values: string[]) => param('aspect_ratio', 'string', { default: values[0], enum: values })
const resolution = (...values: string[]) => param('resolution', 'string', { default: values[0], enum: values })
const images = param('image_references', 'array')
const firstFrame = param('start_image', 'object|null')
const lastFrame = param('end_image', 'object|null')

/**
 * A few Models copied from the public docs of Higgsfield's CLI (MODELS.md). They keep the app
 * usable when the CLI is missing or signed out, and give the tests something fixed.
 */
export const SAMPLE_MODELS: Model[] = [
  {
    id: 'gpt_image_2_5',
    name: 'GPT Image 2.5',
    kind: 'image',
    params: [
      prompt,
      images,
      ratio('1:1', '16:9', '9:16', '4:3', '3:4'),
      resolution('1k', '2k', '4k'),
      param('quality', 'string', { default: 'low', enum: ['low', 'medium', 'high', 'xhigh', 'max'] }),
    ],
    rules: [{ cel: 'size(params.image_references) <= 16', message: 'At most 16 image references are allowed.' }],
  },
  {
    id: 'z_image',
    name: 'Z Image',
    kind: 'image',
    params: [prompt, ratio('1:1', '16:9', '9:16', '4:3', '3:4')],
    rules: [],
  },
  {
    id: 'kling3_0',
    name: 'Kling v3.0',
    kind: 'video',
    params: [
      prompt,
      firstFrame,
      lastFrame,
      ratio('16:9', '9:16', '1:1'),
      param('duration', 'integer', { default: 5 }),
      param('mode', 'string', { default: 'std', enum: ['std', 'pro', '4k'] }),
      param('sound', 'string', { default: 'on', enum: ['on', 'off'] }),
    ],
    rules: [],
  },
  {
    id: 'seedance_2_0',
    name: 'Seedance 2.0',
    kind: 'video',
    params: [
      prompt,
      images,
      firstFrame,
      lastFrame,
      param('video_references', 'array'),
      param('audio_references', 'array'),
      ratio('16:9', '9:16', '1:1', '21:9'),
      param('duration', 'integer', { default: 5 }),
      resolution('720p', '480p', '1080p', '4k'),
      param('mode', 'string', { default: 'std', enum: ['std', 'fast'] }),
      param('generate_audio', 'boolean', { default: true }),
    ],
    rules: [
      {
        cel: 'params.mode != "fast" || params.resolution in ["480p", "720p"]',
        message: "Mode 'fast' supports only 480p and 720p.",
      },
      {
        cel: 'size(params.audio_references) == 0 || size(params.image_references) + size(params.video_references) > 0 || params.start_image != null || params.end_image != null',
        message: 'Audio references need at least one image or video.',
      },
    ],
  },
  {
    id: 'sonilo_music',
    name: 'Sonilo Music',
    kind: 'audio',
    params: [prompt, param('duration', 'number', { required: true })],
    rules: [],
  },
  {
    id: 'image_to_3d',
    name: 'Image to 3D',
    kind: '3d',
    params: [
      param('image_references', 'array', { required: true }),
      param('should_texture', 'boolean', { default: false }),
      param('topology', 'string|null', { enum: ['quad', 'triangle'] }),
    ],
    rules: [],
  },
  {
    id: 'tripo_3d',
    name: 'Text to 3D',
    kind: '3d',
    params: [prompt, param('texture', 'boolean', { default: true })],
    rules: [],
  },
]
