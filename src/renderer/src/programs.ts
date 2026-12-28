import { create } from 'zustand'
import { PROGRAM_IDS, type ProgramId, type ProgramPlace } from '../../shared/programs'
import { tellToo } from './core'
import { checkHiggsfield } from './higgsfield'

/** Where the programs were when somebody last looked. One that is still being looked for is missing. */
export const usePrograms = create<Partial<Record<ProgramId, ProgramPlace>>>(() => ({}))

export async function findProgram(id: ProgramId): Promise<void> {
  const place = await window.higgsflow.findProgram(id)
  const before = usePrograms.getState()[id]
  usePrograms.setState({ [id]: place })
  // Another CLI can be signed in differently, and know other Models and voices.
  if (id === 'higgsfield' && before && before.path !== place.path) void checkHiggsfield({ models: true })
}

export function findPrograms(): void {
  for (const id of PROGRAM_IDS) void findProgram(id)
}

export async function lookAgain(): Promise<void> {
  await window.higgsflow.lookAgainForPrograms()
  usePrograms.setState({}, true)
  findPrograms()
}

/** Asks the user where the program is. Returns why that place was not taken, or `null`. */
export async function chooseProgram(id: ProgramId): Promise<string | null> {
  const reason = await window.higgsflow.chooseProgram(id)
  await findProgram(id)
  return reason
}

/** Lets HiggsFlow find it by itself again. Returns why that did not work, or `null`. */
export async function forgetProgram(id: ProgramId): Promise<string | null> {
  const reason = await window.higgsflow.forgetProgram(id)
  await findProgram(id)
  return reason
}

/** Says which programs are not where the user chose them any more. */
export async function tellGonePrograms(): Promise<void> {
  tellToo(await window.higgsflow.gonePrograms())
}
