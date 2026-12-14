import theme from '../assets/seti/vs-seti-icon-theme.json'

/** A Seti glyph: a character of the bundled `seti.woff` font, in its colour. */
export interface FileIconGlyph {
  character: string
  color: string
}

interface IconDefinition {
  fontCharacter: string
  fontColor?: string
}

const definitions = theme.iconDefinitions as Record<string, IconDefinition>
const fileNames = theme.fileNames as Record<string, string>
const fileExtensions = theme.fileExtensions as Record<string, string>
const languageIds = theme.languageIds as Record<string, string>

/**
 * VS Code's own language ids for the languages Seti has icons for. VS Code works these out from its language
 * extensions; Seti then matches most files by language rather than by extension.
 */
const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ...languages('bat', 'bat cmd'),
  ...languages('clojure', 'clj cljs cljc cljx clojure'),
  ...languages('coffeescript', 'coffee iced'),
  ...languages('jsonc', 'jsonc code-workspace'),
  ...languages('json', 'json webmanifest har geojson topojson jsonld'),
  ...languages('jsonl', 'jsonl'),
  ...languages('c', 'c i'),
  ...languages('cpp', 'cpp cc cxx c++ ino ixx ipp tcc'),
  ...languages('cuda-cpp', 'cu'),
  ...languages('csharp', 'cs csx'),
  ...languages('css', 'css'),
  ...languages('dart', 'dart'),
  ...languages('dockerfile', 'dockerfile containerfile'),
  ...languages('dotenv', 'env'),
  ...languages('fsharp', 'fs fsi fsx fsscript'),
  ...languages('go', 'go'),
  ...languages('groovy', 'groovy gvy nf'),
  ...languages('handlebars', 'handlebars hbs hjs'),
  ...languages('html', 'html htm shtml xhtml xht mdoc jsp asp jshtm volt rhtml'),
  ...languages('properties', 'properties cfg conf directory editorconfig'),
  ...languages('java', 'java jav'),
  ...languages('javascriptreact', 'jsx'),
  ...languages('javascript', 'js es6 mjs cjs pac'),
  ...languages('julia', 'jl'),
  ...languages('tex', 'sty bbx cbx'),
  ...languages('latex', 'tex ltx ctx'),
  ...languages('less', 'less'),
  ...languages('lua', 'lua'),
  ...languages('makefile', 'mak mk'),
  ...languages('markdown', 'md mkd mdwn mdown markdown markdn mdtxt mdtext workbook'),
  ...languages('objective-c', 'm'),
  ...languages('objective-cpp', 'mm'),
  ...languages('perl', 'pl pm pod t psgi'),
  ...languages('php', 'php php4 php5 phtml'),
  ...languages('powershell', 'ps1 psm1 psd1 pssc psrc'),
  ...languages('jade', 'pug'),
  ...languages('python', 'py rpy pyw cpy gyp gypi pyi ipy pyt'),
  ...languages('r', 'rhistory rprofile rt'),
  ...languages('razor', 'cshtml razor'),
  ...languages('ruby', 'rb rbx rjs gemspec rake ru podspec rbi'),
  ...languages('rust', 'rs'),
  ...languages('scss', 'scss'),
  ...languages('search-result', 'code-search'),
  ...languages(
    'shellscript',
    'sh bash bashrc bash_aliases bash_profile bash_login bash_logout profile ebuild xprofile zsh zshrc zprofile zlogin zlogout zshenv zsh-theme ksh csh cshrc tcshrc yashrc',
  ),
  ...languages('sql', 'sql dsql'),
  ...languages('swift', 'swift'),
  ...languages('typescript', 'ts cts mts'),
  ...languages('typescriptreact', 'tsx'),
  ...languages('xml', 'xml xsd atom axml bpmn csl csproj xaml xlf xliff xsl xslt plist props targets nuspec resx vbproj wsdl xul fxml iml'),
  ...languages('yaml', 'yml yaml eyaml eyml cff'),
  ...languages('elixir', 'exs'),
  ...languages('postcss', 'pcss postcss'),
  ...languages('blade', 'blade.php'),
  ...languages('prompt', 'prompt.md'),
  ...languages('instructions', 'instructions.md'),
  ...languages('chatagent', 'agent.md chatmode.md'),
}

const LANGUAGE_BY_NAME: Record<string, string> = {
  ...languages('makefile', 'makefile gnumakefile ocamlmakefile'),
  ...languages('dockerfile', 'dockerfile containerfile'),
  ...languages('ignore', '.gitignore .git-blame-ignore-revs'),
  ...languages('dotenv', '.env'),
  ...languages('git-commit', 'commit_editmsg merge_msg'),
  ...languages('ruby', 'rakefile gemfile guardfile podfile capfile brewfile vagrantfile'),
  ...languages('shellscript', 'pkgbuild apkbuild'),
  ...languages('dockercompose', 'compose.yml compose.yaml docker-compose.yml docker-compose.yaml'),
}

function languages(id: string, keys: string): Record<string, string> {
  return Object.fromEntries(keys.split(' ').map((key) => [key, id]))
}

/** Names VS Code matches by pattern: `Dockerfile.dev`, `.env.local`, `docker-compose.prod.yml`. */
function languageByPattern(name: string): string | undefined {
  if (name.startsWith('dockerfile.') || name.startsWith('containerfile.')) return 'dockerfile'
  if (name.startsWith('.env.')) return 'dotenv'
  if (/^(docker-)?compose\..*\.ya?ml$/.test(name)) return 'dockercompose'
  return undefined
}

/** The language VS Code would give a file, as far as its file icon goes. */
export function languageIdOf(path: string): string | undefined {
  const name = baseName(path)
  return lookup(LANGUAGE_BY_NAME, name) ?? languageByPattern(name) ?? byExtension(LANGUAGE_BY_EXTENSION, name)
}

/**
 * The Seti icon VS Code shows for a file, matched in VS Code's order: the whole file name, then the longest
 * extension (`test.ts` before `ts`), then the file's language, then the plain file icon.
 */
export function fileIconId(path: string): string {
  const name = baseName(path)
  const language = languageIdOf(path)
  return (
    lookup(fileNames, name) ??
    byExtension(fileExtensions, name) ??
    (language ? lookup(languageIds, language) : undefined) ??
    theme.file
  )
}

export function fileIcon(path: string): FileIconGlyph {
  const definition = definitions[fileIconId(path)] ?? definitions[theme.file]!
  return {
    // The theme writes characters as CSS escapes, like `\E023`.
    character: String.fromCodePoint(parseInt(definition.fontCharacter.replace(/^\\/, ''), 16)),
    color: definition.fontColor ?? 'currentColor',
  }
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).toLowerCase()
}

function byExtension(table: Record<string, string>, name: string): string | undefined {
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const match = lookup(table, name.slice(dot + 1))
    if (match) return match
  }
  return undefined
}

function lookup(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined
}
