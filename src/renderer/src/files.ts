import { useEffect } from 'react'
import { create } from 'zustand'
import type { MissingFiles } from '../../shared/changes'
import type { FileToShow } from '../../shared/connection'
import { tell } from './core'
import { findProject, usePart } from './copy'

/** The Results of the open Project whose files are not there, or not all of them. */
const useMissing = create<{ results: MissingFiles[] }>(() => ({ results: [] }))
/** The missing files of a Result, or `undefined` if it has all. */
export const useMissingFiles = (id: string): string[] | undefined => useMissing(({ results }) => results.find(({ resultId }) => resultId === id)?.files)
export const useIsMissing = (id: string): boolean => useMissingFiles(id) !== undefined
export const isMissing = (id: string): boolean => useMissing.getState().results.some(({ resultId }) => resultId === id)

/** Looks again which files are there. */
export async function checkFiles(): Promise<void> {
  const id = findProject()?.id
  if (id === undefined) return
  const results = await window.higgsflow.missingFiles(id).catch(() => null)
  if (results && findProject()?.id === id) useMissing.setState({ results })
}

/**
 * Keeps that up to date. Files go missing in other programs, so the moment to look is when the user comes back from one. `then` is done
 * after that: a file can have been changed there too.
 */
export function useFileChecks(then: () => void): void {
  const { id, count } = usePart(({ id, results }) => ({ id, count: results.length }))
  useEffect(() => void checkFiles(), [id, count])
  useEffect(() => {
    const check = () => void checkFiles().then(then)
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [then])
}

export async function showInFinder(what: FileToShow): Promise<void> {
  const reason = await window.higgsflow.showInFinder(what).catch(() => 'This could not be shown in Finder.')
  if (!reason) return
  tell([reason])
  void checkFiles()
}
