import { LanguageDescription, type Language } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightCode, type Highlighter } from '@lezer/highlight'

/** A run of code with the classes its syntax gets ('' for plain text, line breaks included). */
export interface CodeSpan {
  text: string
  classes: string
}

/** The language a fenced block's tag (`ts`, `python`, `bash`) names, or null to show it plain. */
export function fenceLanguage(tag: string): LanguageDescription | null {
  const name = tag.trim()
  if (!name) return null
  return LanguageDescription.matchLanguageName(languages, name, true)
}

/** Splits code into coloured runs, as the language's parser and the highlighter see it. */
export function highlightSpans(code: string, language: Language, highlighter: Highlighter): CodeSpan[] {
  const spans: CodeSpan[] = []
  const put = (text: string, classes: string) => {
    const last = spans[spans.length - 1]
    if (last && last.classes === classes) last.text += text
    else spans.push({ text, classes })
  }
  highlightCode(code, language.parser.parse(code), highlighter, put, () => put('\n', ''))
  return spans
}

// Languages load on first use (their own chunks) and are kept; components subscribe to hear when one arrives.
const loaded = new Map<string, Language | null>()
const pending = new Set<string>()
const listeners = new Set<() => void>()

/** A fence tag's language if it has loaded; undefined while not yet loaded, null when there is none. */
export function loadedLanguage(tag: string): Language | null | undefined {
  return loaded.get(tag)
}

/** Starts loading a fence tag's language once; subscribers hear when it is ready. */
export function requestLanguage(tag: string): void {
  if (loaded.has(tag) || pending.has(tag)) return
  const description = fenceLanguage(tag)
  if (!description) {
    loaded.set(tag, null)
    return
  }
  pending.add(tag)
  void description
    .load()
    .then((support) => support.language)
    .catch(() => null)
    .then((language) => {
      pending.delete(tag)
      loaded.set(tag, language)
      for (const listener of listeners) listener()
    })
}

export function subscribeLanguages(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
