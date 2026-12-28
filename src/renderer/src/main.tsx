import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './styles.css'
import { followOpenedFiles } from './actions/projectFiles'
import { tellIfNoAgentCanConnect } from './agents'
import { App } from './App'
import { OpenedData } from './components/OpenedData'
import { followCore } from './core'
import { tellGonePrograms } from './programs'
import { importPrototype } from './prototype'
import { saveNow } from './unsaved'

// The Projects of the prototype come first, so that the window opens with them.
void importPrototype().then(followCore).then(() => Promise.all([tellGonePrograms(), tellIfNoAgentCanConnect()]))
followOpenedFiles()
window.higgsflow.onClosing(saveNow)
// Reloading the page does not ask first.
window.addEventListener('beforeunload', () => void saveNow())
createRoot(document.getElementById('root')!).render(<OpenedData><App /></OpenedData>)
