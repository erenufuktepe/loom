import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { basicSetup } from 'codemirror'
import { goToNextChunk, goToPreviousChunk, MergeView, unifiedMergeView } from '@codemirror/merge'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap, ViewPlugin } from '@codemirror/view'
import type { DiffLayout } from '../state/store'
import { vscodeDark } from './editorTheme'
import { useLanguage } from './useLanguage'

/** Moves the cursor of the editable side to the next or previous change. */
export interface DiffNavigation {
  next(): void
  previous(): void
}

/** Where the reader was, so an editor made anew for the same file (new text, other layout) goes on from there. */
export interface DiffPlace {
  path: string
  line: number
  focused: boolean
}

interface Props {
  /** Both read once: remount (change the key) to show different text. */
  before: string
  after: string
  /** Picks the colours. */
  path: string
  /**
   * Side by side, or one column with deleted lines above the added ones; `added` and `deleted` show the only side
   * there is, a deleted file read-only as there is nothing on disk to edit.
   */
  layout: DiffLayout | 'added' | 'deleted'
  navigationRef: RefObject<DiffNavigation | null>
  placeRef: RefObject<DiffPlace | null>
  onChange(text: string): void
  onSave(): void
}

const COLLAPSE = { margin: 3, minSize: 6 }

/** VS Code's diff editor: before and after, with the after side being the file on disk, editable. */
export function DiffEditor({ before, after, path, layout, navigationRef, placeRef, onChange, onSave }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const initial = useRef({ before, after })
  const handlers = useRef({ onChange, onSave })
  useEffect(() => {
    handlers.current = { onChange, onSave }
  })

  const language = useLanguage(path)

  // A layout effect: its cleanup still finds the editor in the page, scrolled and maybe focused.
  useLayoutEffect(() => {
    const parent = host.current!
    const { before, after } = initial.current
    const shared = [basicSetup, vscodeDark, language.extension, EditorView.lineWrapping, foldedLines]
    const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false)]
    const afterSide: Extension[] = [
      ...shared,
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
    let views: EditorView[]
    let destroy: () => void
    if (layout === 'split') {
      const merge = new MergeView({
        parent,
        a: { doc: before, extensions: [...shared, ...readOnly] },
        b: { doc: after, extensions: afterSide },
        // Arrows between the sides put a change back the way it was.
        revertControls: 'a-to-b',
        renderRevertControl: revertButton,
        gutter: true,
        highlightChanges: true,
        collapseUnchanged: COLLAPSE,
      })
      editor = merge.b
      views = [merge.a, merge.b]
      destroy = () => merge.destroy()
    } else {
      const inline = unifiedMergeView({ original: before, mergeControls: false, gutter: true, collapseUnchanged: COLLAPSE })
      const extensions = { inline: [...afterSide, inline], added: afterSide, deleted: [...shared, ...readOnly] }[layout]
      editor = new EditorView({ parent, doc: layout === 'deleted' ? before : after, extensions })
      views = [editor]
      destroy = () => editor.destroy()
    }
    const go = (command: typeof goToNextChunk) => () => {
      command(editor)
      editor.focus()
    }
    navigationRef.current = { next: go(goToNextChunk), previous: go(goToPreviousChunk) }
    language.attach(views)

    const place = placeRef.current
    if (place?.path === path && place.line > 1) {
      const line = editor.state.doc.line(Math.min(place.line, editor.state.doc.lines))
      editor.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'start' }) })
    }
    // Going to the next file from inside the editor stays inside it.
    if (place?.focused) editor.focus()

    return () => {
      const top = layout === 'split' ? parent.scrollTop : editor.scrollDOM.scrollTop
      const at = editor.state.doc.lineAt(editor.lineBlockAtHeight(top).from)
      placeRef.current = { path, line: top > 0 ? at.number : 1, focused: parent.contains(document.activeElement) }
      language.detach()
      navigationRef.current = null
      destroy()
    }
  }, [language, layout, navigationRef, path, placeRef])

  return <div className={`diff-editor ${layout}`} ref={host} />
}

function revertButton(): HTMLElement {
  const button = document.createElement('button')
  button.title = 'Put this change back the way it was'
  button.setAttribute('aria-label', button.title)
  button.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>'
  return button
}

/** The "12 unchanged lines" rows open on click only; this makes them buttons for the keyboard and screen readers too. */
const foldedLines = [
  EditorState.phrases.of({ '$ unchanged lines': 'Show $ unchanged lines' }),
  ViewPlugin.define((view) => {
    const label = () =>
      view.requestMeasure({
        key: foldedLines,
        read: () => view.contentDOM.querySelectorAll('.cm-collapsedLines:not([role])'),
        write: (rows) => {
          for (const row of rows) {
            row.setAttribute('role', 'button')
            row.setAttribute('tabindex', '0')
          }
        },
      })
    label()
    return { update: label }
  }),
  EditorView.domEventHandlers({
    keydown(event) {
      const row = event.target instanceof HTMLElement && event.target.closest<HTMLElement>('.cm-collapsedLines')
      if (!row || (event.key !== 'Enter' && event.key !== ' ')) return false
      row.click()
      return true
    },
  }),
]
