/** Whether a version is older than another. It goes by one number after the other, and one that is not there counts as 0. What follows them, as in "1.2.0-beta", counts for nothing. */
export function isOlder(version: string, than: string): boolean {
  const [numbers, others] = [version, than].map((each) => each.split('-')[0]!.split('.').map(Number)) as [number[], number[]]
  const different = others.findIndex((number, index) => number !== (numbers[index] ?? 0))
  return different >= 0 && (numbers[different] ?? 0) < others[different]!
}
