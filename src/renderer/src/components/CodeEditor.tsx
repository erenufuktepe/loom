import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import type { Language } from '../state/fileTree'
import { vscodeDark } from './editorTheme'
import { LANGUAGES } from './languages'

interface Props {
  /** Read once: remount (change the key) to show different text. */
  initialText: string
  language: Language | null
  onChange(text: string): void
  onSave(): void
}

/** A CodeMirror editor that owns its text; the parent hears about edits and Ctrl/Cmd+S. */
export function CodeEditor({ initialText, language, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const initial = useRef(initialText)
  // The editor is built once; these refs let it call the latest handlers.
  const handlers = useRef({ onChange, onSave })
  useEffect(() => {
    handlers.current = { onChange, onSave }
  })

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: initial.current,
      extensions: [
        basicSetup,
        vscodeDark,
        language ? LANGUAGES[language]() : [],
        keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (handlers.current.onSave(), true) }]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) handlers.current.onChange(update.state.doc.toString())
        }),
      ],
    })
    return () => view.destroy()
  }, [language])

  return <div className="code-editor" ref={host} />
}
