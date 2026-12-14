import { LanguageDescription, type LanguageSupport } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

/** The language a file is coloured as, from its name (`a.rs`, `Dockerfile`), or null to show it plain. */
export function languageOf(path: string): LanguageDescription | null {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return LanguageDescription.matchFilename(languages, name) ?? LanguageDescription.matchFilename(languages, name.toLowerCase())
}

/** Loads a file's language support; each language's code is fetched the first time it's needed. */
export async function loadLanguage(path: string): Promise<LanguageSupport | null> {
  const description = languageOf(path)
  if (!description) return null
  if (description.name === 'Markdown') {
    // Fenced code blocks get coloured in their own language.
    const { markdown } = await import('@codemirror/lang-markdown')
    return markdown({ codeLanguages: languages })
  }
  return description.load()
}
