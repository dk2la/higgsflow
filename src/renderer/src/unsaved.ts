/** What the user has done in the window that the core does not know yet: text being typed, Nodes just moved. */
const holders = new Set<() => Promise<unknown>>()

/** `save` is called when it cannot wait any longer. It must send at once. Returns a function that ends this. */
export function holdUnsaved(save: () => Promise<unknown>): () => void {
  holders.add(save)
  return () => holders.delete(save)
}

export const saveNow = (): Promise<unknown> => Promise.all([...holders].map((save) => save()))
