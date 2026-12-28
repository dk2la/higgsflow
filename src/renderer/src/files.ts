import { useEffect } from 'react'
import { create } from 'zustand'
import type { FileToShow } from '../../shared/connection'
import { tell } from './core'
import { findProject, useProject } from './copy'

/** The Results of the open Project whose files are not there. */
const useMissing = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }))
export const useIsMissing = (id: string): boolean => useMissing((missing) => missing.ids.has(id))
export const isMissing = (id: string): boolean => useMissing.getState().ids.has(id)

/** Looks again which files are there. */
export async function checkFiles(): Promise<void> {
  const id = findProject()?.id
  if (id === undefined) return
  const ids = await window.higgsflow.missingFiles(id).catch(() => null)
  if (ids && findProject()?.id === id) useMissing.setState({ ids: new Set(ids) })
}

/** Keeps that up to date. Files go missing in other programs, so the moment to look is when the user comes back from one. */
export function useFileChecks(): void {
  const { id, results } = useProject()
  useEffect(() => void checkFiles(), [id, results.length])
  useEffect(() => {
    const check = () => void checkFiles()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [])
}

export async function showInFinder(what: FileToShow): Promise<void> {
  const reason = await window.higgsflow.showInFinder(what).catch(() => 'This could not be shown in Finder.')
  if (!reason) return
  tell([reason])
  void checkFiles()
}
