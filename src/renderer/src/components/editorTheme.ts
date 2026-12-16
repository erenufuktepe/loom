import { HighlightStyle, syntaxHighlighting, type Language } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/** VS Code's Dark Modern editor colours, with Dark+ syntax colours and its diff colours. */
const chrome = EditorView.theme(
  {
    '&': { color: '#cccccc', backgroundColor: '#1f1f1f', height: '100%' },
    '.cm-content': { caretColor: '#aeafad', padding: '0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#aeafad', borderLeftWidth: '2px' },
    '&.cm-focused': { outline: 'none' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: '#264f78' },
    '.cm-activeLine': { backgroundColor: 'transparent', boxShadow: 'inset 0 0 0 1px #282828' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#cccccc' },
    '.cm-gutters': { backgroundColor: '#1f1f1f', color: '#6e7681', border: 'none' },
    '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 16px', minWidth: '48px' },
    '.cm-foldGutter .cm-gutterElement': { color: '#c5c5c5', padding: '0 4px' },
    '.cm-selectionMatch': { backgroundColor: '#3a3d41' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid #888888' },
    '.cm-searchMatch': { backgroundColor: '#623315', outline: '1px solid #9e6a03' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#9e6a03' },
    '.cm-panels': { backgroundColor: '#252526', color: '#cccccc', borderColor: '#2b2b2b' },
    '.cm-tooltip': { backgroundColor: '#202020', border: '1px solid #454545', color: '#cccccc' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#04395e', color: '#ffffff' },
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
      color: '#8b949e',
      background: '#252526',
      fontSize: '12px',
      padding: '3px 10px',
      borderTop: '1px solid #2b2b2b',
      borderBottom: '1px solid #2b2b2b',
    },
    '.cm-collapsedLines:before, .cm-collapsedLines:after': { content: '""', margin: '0' },
    '.cm-merge-revert': { backgroundColor: '#1f1f1f', borderLeft: '1px solid #2b2b2b', borderRight: '1px solid #2b2b2b' },
    '.cm-merge-revert button': { color: '#cccccc', cursor: 'pointer' },
    '.cm-deletedChunk button[name=accept]': { background: '#2ea043' },
    '.cm-deletedChunk button[name=reject]': { background: '#da3633' },
  },
  { dark: true },
)

/** Dark+ syntax colours, shared by the editors and the code blocks in Claude's replies. */
export const syntax = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.definitionKeyword], color: '#569cd6' },
  { tag: [t.controlKeyword, t.moduleKeyword], color: '#c586c0' },
  { tag: [t.bool, t.null, t.atom, t.self], color: '#569cd6' },
  { tag: [t.string, t.special(t.string), t.character], color: '#ce9178' },
  { tag: [t.regexp, t.escape], color: '#d16969' },
  { tag: [t.number, t.unit], color: '#b5cea8' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#6a9955' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: '#dcdcaa' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: '#4ec9b0' },
  { tag: [t.variableName, t.propertyName, t.attributeName, t.labelName], color: '#9cdcfe' },
  { tag: [t.definition(t.variableName), t.local(t.variableName)], color: '#9cdcfe' },
  { tag: [t.constant(t.variableName), t.standard(t.variableName)], color: '#4fc1ff' },
  { tag: [t.tagName], color: '#569cd6' },
  { tag: [t.angleBracket], color: '#808080' },
  { tag: [t.heading], color: '#569cd6', fontWeight: 'bold' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.strong], fontWeight: 'bold' },
  { tag: [t.link, t.url], color: '#3794ff', textDecoration: 'underline' },
  { tag: [t.monospace], color: '#ce9178' },
  { tag: [t.punctuation, t.separator, t.bracket], color: '#cccccc' },
  { tag: [t.operator], color: '#d4d4d4' },
  { tag: [t.invalid], color: '#f44747' },
])

export const vscodeDark = [chrome, syntaxHighlighting(syntax)]

/** Colours that only make sense inside one language: YAML keys blue and plain values orange, as VS Code shows them. */
export function languageColours(language: Language): Extension {
  if (language.name !== 'yaml') return []
  const yaml = HighlightStyle.define(
    [
      { tag: t.definition(t.propertyName), color: '#569cd6' },
      { tag: t.content, color: '#ce9178' },
    ],
    { scope: language },
  )
  return syntaxHighlighting(yaml)
}
