/** What was there `before`, as far as it is no different now. So whoever compares objects sees what stayed the same. For plain data. */
export function keepSame<Made>(before: Made | undefined, now: Made): Made {
  if (before === now || typeof before !== 'object' || typeof now !== 'object' || !before || !now) return now
  const [old, made] = [before as Record<string, unknown>, now as Record<string, unknown>]
  const keys = Object.keys(made)
  const kept = (Array.isArray(now) ? [] : Object.create(Object.getPrototypeOf(now) as object | null)) as Record<string, unknown>
  let isSame = Array.isArray(old) === Array.isArray(made) && Object.keys(old).length === keys.length
  for (const key of keys) {
    kept[key] = keepSame(old[key], made[key])
    isSame &&= kept[key] === old[key] && key in old
  }
  return isSame ? before : (kept as Made)
}
