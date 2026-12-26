import { useEffect } from 'react'
import { create } from 'zustand'

/** Data URLs by picture. A picture never changes, so one that was read stays here until the window closes. */
const usePictures = create<Record<string, string | null>>(() => ({}))
const asked = new Set<string>()

/** What to show in an `img`, or `undefined` until it was read. */
export function usePicture(id: string | null): string | undefined {
  useEffect(() => {
    if (id === null || asked.has(id)) return
    asked.add(id)
    window.higgsflow.picture(id).then((src) => usePictures.setState({ [id]: src }), () => asked.delete(id))
  }, [id])
  return usePictures((pictures) => (id === null ? undefined : (pictures[id] ?? undefined)))
}
