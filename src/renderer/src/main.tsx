import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './styles.css'
import { noteError } from '../../shared/errorNotes'
import { followOpenedFiles } from './actions/projectFiles'
import { tellIfNoAgentCanConnect } from './agents'
import { App } from './App'
import { followApprovals } from './approvals'
import { OpenedData } from './components/OpenedData'
import { Updates } from './components/Updates'
import { followCore } from './core'
import { keepErrors } from './errors'
import { followFirstStart } from './firstStart'
import { followHiggsfield } from './higgsfield'
import { drawPictures } from './pictures'
import { followPrices } from './prices'
import { tellGonePrograms } from './programs'
import { importPrototype } from './prototype'
import { saveNow } from './unsaved'
import { followUpdates } from './updates'
import { watchAgents } from './watching'

keepErrors()
followPrices()
// The Projects of the prototype come first, so that the window opens with them.
void importPrototype().then(followCore).then(followFirstStart).then(followHiggsfield).then(watchAgents)
  .then(() => Promise.all([tellGonePrograms(), tellIfNoAgentCanConnect()]))
followApprovals()
followOpenedFiles()
followUpdates()
window.higgsflow.onClosing(saveNow)
window.higgsflow.onDraw(drawPictures)
// Reloading the page does not ask first.
window.addEventListener('beforeunload', () => void saveNow())
createRoot(document.getElementById('root')!, {
  onCaughtError: (error) => noteError('Something could not be drawn', error),
}).render(<><OpenedData><App /></OpenedData><Updates /></>)
