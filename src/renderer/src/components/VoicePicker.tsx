import { Pause, Volume2, VolumeOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Rows } from '../../../shared/changes'
import { exampleUrl } from '../../../shared/connection'
import { isOwnVoice, settingParams, takesVoice } from '../../../shared/params'
import type { BoardNode, Model, Param } from '../../../shared/types'
import { isCloned, isMissing, nameOfVoice, voicesToChoose } from '../../../shared/voices'
import { changeSetting, chooseVoice } from '../actions/nodes'
import { useCopy, useVoices } from '../copy'
import { readVoices } from '../core'
import { openPlayer, playInCard, playOrPause, usePlayer } from '../player'
import { useView } from '../view'
import { Picker } from './Picker'
import type { Item } from './SearchList'

/** Who speaks the text of a Node, by name. Nothing if its Model does not ask for a voice. */
export function VoiceField({ node, model }: { node: BoardNode; model: Model }) {
  const own = settingParams(model).find(isOwnVoice)
  if (!own && !takesVoice(model)) return null
  return (
    <div className="wide" role="group" aria-label="voice">
      voice
      {own ? <OwnVoices node={node} param={own} /> : <Voices node={node} canBeNone={takesVoice(model) === 'possible'} />}
    </div>
  )
}

const useOpen = (node: BoardNode): [open: boolean, show: (open: boolean) => void] => [
  useView((view) => view.choosingVoice === node.id),
  (shown) => useView.setState({ choosingVoice: shown ? node.id : null }),
]

/** Those the Model has itself. */
function OwnVoices({ node, param }: { node: BoardNode; param: Param }) {
  const [open, show] = useOpen(node)
  const chosen = node.settings[param.name] ?? param.default
  const items = () => param.enum!.map((voice): Item => ({
    id: String(voice), text: String(voice), chosen: voice === chosen, content: <span className="grow">{voice}</span>,
    pick: () => { void changeSetting(node.id, param.name, voice); show(false) },
  }))
  return (
    <Picker open={open} show={show} title="Choose voice" label={`Search ${param.enum!.length} voices`} sections={() => [{ title: 'Voices of this model', items: items() }]} empty="No voices">
      {chosen ? String(chosen) : 'Choose a voice'}
    </Picker>
  )
}

const EMPTY = {
  reading: 'Reading voices…', fresh: 'Higgsfield lists no voices.', remembered: 'The voices could not be read from Higgsfield. Check your connection.',
}

/** Those of the account: built into Higgsfield, or cloned by the user there. */
function Voices({ node: { id, voice }, node, canBeNone }: { node: BoardNode; canBeNone: boolean }) {
  const [open, show] = useOpen(node)
  const all = useVoices()
  const state = useCopy((copy) => copy.voices)
  useEffect(() => {
    if (!open) return
    // One may have been cloned a moment ago.
    void readVoices()
    return stopExamples
  }, [open])
  const { usedLast, others } = voicesToChoose(all)
  const pick = (voiceId: string | null) => () => { void chooseVoice(id, voiceId); show(false) }
  const item = (each: Rows['voices']): Item => ({
    id: each.id,
    text: `${each.name} ${isCloned(each) ? 'mine cloned' : ''}`,
    chosen: each.id === voice?.id,
    pick: pick(each.id),
    content: <span className="grow">{each.name}{isCloned(each) && <small>mine</small>}</span>,
    ...(each.example && { beside: <Example voice={each} /> }),
  })
  const sections = () => [
    ...(canBeNone && voice ? [{ title: 'Left to the model', items: [{ id: '', text: 'no voice', content: 'No voice', pick: pick(null) }] }] : []),
    { title: 'Used last', items: usedLast.map(item) },
    { title: usedLast.length ? 'Other voices' : 'Voices', items: others.map(item) },
  ]
  const missing = voice && isMissing(voice, all)
  return (
    <Picker open={open} show={show} title="Choose voice" label={`Search ${usedLast.length + others.length} voices`} sections={sections} empty={EMPTY[state]}>
      {voice ? <span className={missing ? 'gone' : ''}>{nameOfVoice(voice, all)}{missing && <small>missing</small>}</span> : canBeNone ? 'No voice' : 'Choose a voice'}
    </Picker>
  )
}

const EXAMPLE = 'example of voice '
const stopExamples = () => usePlayer.setState(({ card }) => (card?.startsWith(EXAMPLE) ? { card: null } : {}))

/** Plays what Higgsfield has to show how a voice sounds. It is opened like a card, so that nothing else plays meanwhile. */
function Example({ voice }: { voice: Rows['voices'] }) {
  const card = EXAMPLE + voice.id
  const open = usePlayer((player) => player.card === card)
  const playing = usePlayer((player) => player.playing) && open
  const [failed, setFailed] = useState(false)
  const title = failed ? 'This example could not be played' : playing ? 'Pause' : `Hear ${voice.name}`
  return (
    <>
      <button
        className="icon small" title={title} disabled={failed}
        onMouseDown={(event) => event.preventDefault()} // keeps the search field focused
        onClick={() => (open ? playOrPause() : playInCard(card))}
      >
        {failed ? <VolumeOff /> : playing ? <Pause /> : <Volume2 />}
      </button>
      {open && !failed && <Speaking voiceId={voice.id} onError={() => setFailed(true)} />}
    </>
  )
}

function Speaking({ voiceId, onError }: { voiceId: string; onError: () => void }) {
  const audio = useRef<HTMLAudioElement>(null)
  useLayoutEffect(() => openPlayer(audio.current!, voiceId), [voiceId])
  return <audio ref={audio} src={exampleUrl(voiceId)} onError={onError} />
}
