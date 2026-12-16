import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './components/App'
import { useLoom } from './state/store'
// Sets <html data-theme> before the first paint.
import './state/theme'
import './styles/app.css'
import './styles/themes/base.css'
import './styles/themes/hyper.css'
import './styles/themes/spell.css'
import './styles/themes/realm.css'

void useLoom.getState().init()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
