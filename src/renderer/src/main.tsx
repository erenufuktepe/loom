import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './components/App'
import { AppCrash } from './components/AppCrash'
import { ProblemNotice } from './components/ProblemNotice'
import { watchProblems } from './state/problem'
import { IS_MAC } from './state/shortcuts'
import { preloadViews } from './components/views'
import { useLoom } from './state/store'
// Sets <html data-theme> before the first paint.
import './state/theme'
import './styles/app.css'
import './styles/themes/base.css'
import './styles/themes/hyper.css'
import './styles/themes/spell.css'
import './styles/themes/realm.css'

document.documentElement.toggleAttribute('data-mac', IS_MAC)
watchProblems(window)
void useLoom.getState().init()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppCrash>
      <App />
      <ProblemNotice />
    </AppCrash>
  </StrictMode>,
)

preloadViews()
