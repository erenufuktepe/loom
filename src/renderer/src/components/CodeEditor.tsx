import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { useLanguage } from './useLanguage'
import { vscodeDark } from './editorTheme'

interface Props {
  /** Read once: remount (change the key) to show different text. */
  initialText: string
  /** Picks the colours. */
  path: string
  onChange(text: string): void
  onSave(): void
}

/** A CodeMirror editor that owns its text; the parent hears about edits and Ctrl/Cmd+S. */
export function CodeEditor({ initialText, path, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const initial = useRef(initialText)
  // The editor is built once; these refs let it call the latest handlers.
  const handlers = useRef({ onChange, onSave })
  useEffect(() => {
    handlers.current = { onChange, onSave }
  })

  const language = useLanguage(path)

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: initial.current,
      extensions: [
        basicSetup,
        vscodeDark,
        language.extension,
        keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (handlers.current.onSave(), true) }]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) handlers.current.onChange(update.state.doc.toString())
        }),
      ],
    })
    language.attach([view])
    return () => {
      language.detach()
      view.destroy()
    }
  }, [language])

  return <div className="code-editor" ref={host} />
}
