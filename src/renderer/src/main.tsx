import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './styles.css'
import { tellIfNoAgentCanConnect } from './agents'
import { App } from './App'
import { OpenedData } from './components/OpenedData'
import { followCore } from './core'
import { followHiggsfield } from './higgsfield'
import { followPrices } from './prices'
import { tellGonePrograms } from './programs'
import { importPrototype } from './prototype'
import { saveNow } from './unsaved'

followPrices()
// The Projects of the prototype come first, so that the window opens with them.
void importPrototype().then(followCore).then(followHiggsfield).then(() => Promise.all([tellGonePrograms(), tellIfNoAgentCanConnect()]))
window.higgsflow.onClosing(saveNow)
// Reloading the page does not ask first.
window.addEventListener('beforeunload', () => void saveNow())
createRoot(document.getElementById('root')!).render(<OpenedData><App /></OpenedData>)
