import { useEffect, useRef, type RefObject } from 'react'
import { basicSetup } from 'codemirror'
import { goToNextChunk, goToPreviousChunk, MergeView, unifiedMergeView } from '@codemirror/merge'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { Language } from '../state/fileTree'
import type { DiffLayout } from '../state/store'
import { vscodeDark } from './editorTheme'
import { LANGUAGES } from './languages'

/** Moves the cursor of the editable side to the next or previous change. */
export interface DiffNavigation {
  next(): void
  previous(): void
}

interface Props {
  /** Both read once: remount (change the key) to show different text. */
  before: string
  after: string
  language: Language | null
  /** False for a deleted file: there is nothing on disk to edit. */
  editable: boolean
  /** Side by side, or one column with deleted lines above the added ones. */
  layout: DiffLayout
  navigationRef?: RefObject<DiffNavigation | null>
  onChange(text: string): void
  onSave(): void
}

const COLLAPSE = { margin: 3, minSize: 6 }

/** VS Code's diff editor: before and after, with the after side being the file on disk, editable. */
export function DiffEditor({ before, after, language, editable, layout, navigationRef, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const initial = useRef({ before, after, editable })
  const handlers = useRef({ onChange, onSave })
  useEffect(() => {
    handlers.current = { onChange, onSave }
  })

  useEffect(() => {
    const { before, after, editable } = initial.current
    const shared = [basicSetup, vscodeDark, language ? LANGUAGES[language]() : []]
    const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false)]
    const afterSide: Extension[] = [
      ...shared,
      ...(editable ? [] : readOnly),
      keymap.of([
        { key: 'Mod-s', preventDefault: true, run: () => (handlers.current.onSave(), true) },
        { key: 'Alt-F5', preventDefault: true, run: goToNextChunk },
        { key: 'Shift-Alt-F5', preventDefault: true, run: goToPreviousChunk },
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) handlers.current.onChange(update.state.doc.toString())
      }),
    ]

    let editor: EditorView
    let destroy: () => void
    if (layout === 'inline') {
      editor = new EditorView({
        parent: host.current!,
        doc: after,
        extensions: [
          ...afterSide,
          unifiedMergeView({ original: before, mergeControls: false, gutter: true, collapseUnchanged: COLLAPSE }),
        ],
      })
      destroy = () => editor.destroy()
    } else {
      const merge = new MergeView({
        parent: host.current!,
        a: { doc: before, extensions: [...shared, ...readOnly] },
        b: { doc: after, extensions: afterSide },
        // Arrows between the sides put a change back the way it was.
        revertControls: editable ? 'a-to-b' : undefined,
        gutter: true,
        highlightChanges: true,
        collapseUnchanged: COLLAPSE,
      })
      editor = merge.b
      destroy = () => merge.destroy()
    }
    if (navigationRef) {
      const go = (command: typeof goToNextChunk) => () => {
        command(editor)
        editor.focus()
      }
      navigationRef.current = { next: go(goToNextChunk), previous: go(goToPreviousChunk) }
    }
    return () => {
      if (navigationRef) navigationRef.current = null
      destroy()
    }
  }, [language, layout, navigationRef])

  return <div className={`diff-editor ${layout}`} ref={host} />
}
