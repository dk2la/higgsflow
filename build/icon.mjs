import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Makes `icon.icns`, which the Mac shows, from the drawing in `icon.svg`. Needs a Mac. */
const drawing = join(import.meta.dirname, 'icon.svg')
const folder = mkdtempSync(join(tmpdir(), 'higgsflow-icon-'))
const set = join(folder, 'icon.iconset')
mkdirSync(set)
for (const points of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const size = String(points * scale)
    const file = join(set, `icon_${points}x${points}${scale === 2 ? '@2x' : ''}.png`)
    execFileSync('sips', ['-s', 'format', 'png', '-z', size, size, drawing, '--out', file], { stdio: 'ignore' })
  }
}
execFileSync('iconutil', ['--convert', 'icns', set, '--output', join(import.meta.dirname, 'icon.icns')])
rmSync(folder, { recursive: true })
