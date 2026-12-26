import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './styles.css'
import { App } from './App'
import { OpenedData } from './components/OpenedData'
import { followCore } from './core'
import { saveNow } from './unsaved'

followCore()
window.higgsflow.onClosing(saveNow)
// Reloading the page does not ask first.
window.addEventListener('beforeunload', () => void saveNow())
createRoot(document.getElementById('root')!).render(<OpenedData><App /></OpenedData>)
