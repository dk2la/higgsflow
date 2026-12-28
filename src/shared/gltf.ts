/** Ways to make files smaller that need programs of their own to read. */
const COMPRESSED = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_texture_basisu']

/** What a glTF file, given by its JSON text, is compressed with. The window cannot show it then. Throws if the text is damaged. */
export function compressionOf(json: string): string | undefined {
  // Those without which it cannot be shown.
  const { extensionsRequired } = JSON.parse(json) as { extensionsRequired?: unknown }
  return Array.isArray(extensionsRequired) ? COMPRESSED.find((name) => extensionsRequired.includes(name)) : undefined
}
