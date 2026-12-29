import { HighlightStyle, syntaxHighlighting, type Language } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/**
 * VS Code's Dark Modern editor colours, with Dark+ syntax colours and its diff colours. Colours come from the app's CSS
 * variables (`styles/app.css`), so a theme recolours the editors too; the diff tints stay the same in every theme.
 */
const chrome = EditorView.theme(
  {
    '&': { color: 'var(--text)', backgroundColor: 'var(--bg)', height: '100%' },
    '.cm-content': { caretColor: 'var(--text-strong)', padding: '0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text-strong)', borderLeftWidth: '2px' },
    '&.cm-focused': { outline: 'none' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: 'var(--editor-selection)' },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '&.cm-focused .cm-activeLine': { boxShadow: 'inset 0 0 0 1px var(--line)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent' },
    '&.cm-focused .cm-activeLineGutter': { color: 'var(--text)' },
    '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--muted)', border: 'none' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 12px', minWidth: '40px' },
    '.cm-foldGutter .cm-gutterElement': { color: 'var(--muted)', padding: '0 4px' },
    '.cm-selectionMatch': { backgroundColor: '#3a3d41' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid #888888' },
    '.cm-searchMatch': { backgroundColor: '#623315', outline: '1px solid #9e6a03' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#9e6a03' },
    '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--text)', borderColor: 'var(--line)' },
    '.cm-tooltip': { backgroundColor: 'var(--panel)', border: '1px solid var(--input-line)', color: 'var(--text)' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--focus-row)', color: 'var(--text-strong)' },
    '.cm-foldPlaceholder': { backgroundColor: 'transparent', border: 'none', color: '#808080' },

    // Diff: a tinted line, with the exact characters that changed a shade stronger.
    '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: '#ff000026' },
    '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: '#9bb95526' },
    '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': { background: '#ff000040' },
    '&.cm-merge-b .cm-changedText': { background: '#9ccc2c40' },
    '&.cm-merge-b .cm-deletedText': { background: '#ff000040' },
    '.cm-changeGutter': { width: '4px', paddingLeft: '0' },
    '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { background: '#f85149' },
    '&.cm-merge-b .cm-changedLineGutter': { background: '#2ea043' },
    '.cm-collapsedLines': {
      color: 'var(--muted)',
      background: 'var(--card)',
      fontFamily: 'system-ui, sans-serif',
      fontSize: '12px',
      padding: '2px 10px',
      borderTop: '1px solid var(--line)',
      borderBottom: '1px solid var(--line)',
    },
    '.cm-collapsedLines:hover, .cm-collapsedLines:focus-visible': { color: 'var(--text-strong)', background: 'var(--hover)' },
    '.cm-collapsedLines:focus-visible': { outline: '1px solid var(--focus)', outlineOffset: '-1px' },
    '.cm-collapsedLines:before, .cm-collapsedLines:after': { content: '""', margin: '0' },
    '.cm-merge-revert': {
      backgroundColor: 'var(--bg)',
      borderLeft: '1px solid var(--line)',
      borderRight: '1px solid var(--line)',
    },
    '.cm-merge-revert button': { padding: '2px 0', color: 'var(--muted)', cursor: 'pointer' },
    '.cm-merge-revert button:hover': { color: 'var(--text-strong)', background: 'var(--hover)' },
    '.cm-deletedChunk button[name=accept]': { background: '#2ea043' },
    '.cm-deletedChunk button[name=reject]': { background: '#da3633' },
  },
  { dark: true },
)

/** Syntax colours (Dark+ by default, `--syn-*` in `app.css`), shared by the editors and Claude's code blocks. */
export const syntax = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.definitionKeyword], color: 'var(--syn-keyword)' },
  { tag: [t.controlKeyword, t.moduleKeyword], color: 'var(--syn-control)' },
  { tag: [t.bool, t.null, t.atom, t.self], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.character], color: 'var(--syn-string)' },
  { tag: [t.regexp, t.escape], color: 'var(--syn-regexp)' },
  { tag: [t.number, t.unit], color: 'var(--syn-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--syn-comment)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: 'var(--syn-function)' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: 'var(--syn-type)' },
  { tag: [t.variableName, t.propertyName, t.attributeName, t.labelName], color: 'var(--syn-variable)' },
  { tag: [t.definition(t.variableName), t.local(t.variableName)], color: 'var(--syn-variable)' },
  { tag: [t.constant(t.variableName), t.standard(t.variableName)], color: 'var(--syn-constant)' },
  { tag: [t.tagName], color: 'var(--syn-keyword)' },
  { tag: [t.angleBracket], color: 'var(--faint)' },
  { tag: [t.heading], color: 'var(--syn-keyword)', fontWeight: 'bold' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.strong], fontWeight: 'bold' },
  { tag: [t.link, t.url], color: 'var(--link)', textDecoration: 'underline' },
  { tag: [t.monospace], color: 'var(--syn-string)' },
  { tag: [t.punctuation, t.separator, t.bracket], color: 'var(--syn-punctuation)' },
  { tag: [t.operator], color: 'var(--syn-operator)' },
  { tag: [t.invalid], color: 'var(--failed)' },
])

export const vscodeDark = [chrome, syntaxHighlighting(syntax)]

/** Colours that only make sense inside one language: YAML keys blue and plain values orange, as VS Code shows them. */
export function languageColours(language: Language): Extension {
  if (language.name !== 'yaml') return []
  const yaml = HighlightStyle.define(
    [
      { tag: t.definition(t.propertyName), color: 'var(--syn-keyword)' },
      { tag: t.content, color: 'var(--syn-string)' },
    ],
    { scope: language },
  )
  return syntaxHighlighting(yaml)
}
