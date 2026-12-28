import { X } from 'lucide-react'
import { useState } from 'react'
import { openInBlender } from '../blender'
import { chooseProgram, usePrograms } from '../programs'
import { close, Modal } from './Modal'

const DOWNLOAD = 'https://www.blender.org/download/'

/** In place of opening a 3D model in Blender, when that is not there. It opens as soon as the user has shown where Blender is. */
export function NoBlender({ resultId }: { resultId: string }) {
  const chosen = usePrograms(({ blender }) => blender?.chosen)
  /** Why the last choice was not taken. */
  const [problem, setProblem] = useState<string | null>(null)
  const open = () => { close(); void openInBlender(resultId) }
  const choose = async () => {
    setProblem(await chooseProgram('blender'))
    if (usePrograms.getState().blender?.path) open()
  }
  return (
    <Modal label="Open in Blender">
      <header>Blender was not found<button className="icon" title="Close" autoFocus onClick={close}><X /></button></header>
      <p className="hint">
        {chosen && <>Nothing is at {chosen} any more. </>}
        Blender is a free program in which you can go on working on a 3D model. Install it, or show HiggsFlow where it is on this
        Mac. “Show in Finder” works without it.
      </p>
      {problem && <p className="hint note" role="alert">{problem}</p>}
      <div className="answer">
        <button className="secondary" onClick={() => window.higgsflow.openLink(DOWNLOAD)}>Get Blender</button>
        <button className="secondary" onClick={open}>Try again</button>
        <button className="secondary" onClick={() => void choose()}>Choose…</button>
      </div>
    </Modal>
  )
}
