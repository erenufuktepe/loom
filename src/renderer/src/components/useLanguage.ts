import { useState } from 'react'
import { Compartment } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { loadLanguage } from '../state/syntax'
import { languageColours } from './editorTheme'

/**
 * Colours for a file. Editors start plain with `extension` and call `attach` with their views; the language loads in
 * the background and is put into every attached view when it arrives.
 */
export function useLanguage(path: string) {
  const [language] = useState(() => {
    const compartment = new Compartment()
    let views: EditorView[] = []
    const loading = loadLanguage(path).catch(() => null)
    return {
      extension: compartment.of([]),
      attach(next: EditorView[]) {
        views = next
        void loading.then((support) => {
          if (!support) return
          const extension = [support, languageColours(support.language)]
          for (const view of views) view.dispatch({ effects: compartment.reconfigure(extension) })
        })
      },
      detach() {
        views = []
      },
    }
  })
  return language
}
