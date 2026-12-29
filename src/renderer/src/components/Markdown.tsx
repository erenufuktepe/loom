import { memo, useEffect, useMemo, useSyncExternalStore, type ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { StyleModule } from 'style-mod'
import { highlightSpans, loadedLanguage, requestLanguage, subscribeLanguages } from '../state/codeHighlight'
import { markdownPieces } from '../state/markdownPieces'
import { CopyButton } from './CopyButton'
import { syntax } from './editorTheme'

// The Dark+ classes are defined in a style module an editor mounts; a reply may show before any editor does.
if (typeof document !== 'undefined' && syntax.module) StyleModule.mount(document, syntax.module)

// Links open in the browser (main's window-open handler takes https only); raw HTML in the text stays text.
const plugins = [remarkGfm]
const components: Components = {
  a: ({ node: _node, ...props }: ComponentProps<'a'> & { node?: unknown }) => (
    <a {...props} target="_blank" rel="noreferrer" />
  ),
  code: ({ node: _node, className, children, ...props }: ComponentProps<'code'> & { node?: unknown }) => {
    const tag = /(?:^|\s)language-(\S+)/.exec(className ?? '')?.[1]
    if (!tag || typeof children !== 'string') return <code className={className} {...props}>{children}</code>
    return <HighlightedCode tag={tag} code={children.replace(/\n$/, '')} className={className} />
  },
  pre: ({ node: _node, ...props }: ComponentProps<'pre'> & { node?: unknown }) => (
    <div className="code-block">
      <pre {...props} />
      <CopyButton label="Copy code" text={codeOf} />
    </div>
  ),
}

function codeOf(button: HTMLElement): string {
  return (button.parentElement?.querySelector('pre')?.textContent ?? '').replace(/\n$/, '')
}

/** Claude's reply as Markdown: headings, lists, tables, code blocks and links, as Claude Code's terminal shows them. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components}>
      {text}
    </ReactMarkdown>
  )
})

/** A reply still being written: finished blocks keep their rendering, so only the last one is parsed again. */
export function StreamingMarkdown({ text }: { text: string }) {
  return markdownPieces(text).map((piece, index) => <Markdown key={index} text={piece} />)
}

/** A fenced block in its language's colours once that language has loaded; plain until then, or for unknown tags. */
function HighlightedCode({ tag, code, className }: { tag: string; code: string; className?: string }) {
  const language = useSyncExternalStore(subscribeLanguages, () => loadedLanguage(tag), () => loadedLanguage(tag))
  useEffect(() => requestLanguage(tag), [tag])
  const spans = useMemo(() => (language ? highlightSpans(code, language, syntax) : null), [code, language])
  return (
    <code className={className}>
      {spans
        ? spans.map((span, i) => (span.classes ? <span key={i} className={span.classes}>{span.text}</span> : span.text))
        : code}
    </code>
  )
}
