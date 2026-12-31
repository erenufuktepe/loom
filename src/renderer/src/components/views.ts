import { lazyView } from './lazyView'

// Home needs none of these, so their code (Markdown, the editors) stays out of the startup bundle.
export const JobWorkspace = lazyView(() => import('./JobWorkspace').then((m) => m.JobWorkspace))
export const DraftChat = lazyView(() => import('./DraftChat').then((m) => m.DraftChat))
export const FilesView = lazyView(() => import('./FilesView').then((m) => m.FilesView))
export const GeneralChat = lazyView(() => import('./GeneralChat').then((m) => m.GeneralChat))
export const NewJob = lazyView(() => import('./NewJob').then((m) => m.NewJob))
export const WatchView = lazyView(() => import('./WatchView').then((m) => m.WatchView))
export const BoardView = lazyView(() => import('./BoardView').then((m) => m.BoardView))
export const ReposView = lazyView(() => import('./ReposView').then((m) => m.ReposView))
export const HistoryView = lazyView(() => import('./HistoryView').then((m) => m.HistoryView))
export const LocationPicker = lazyView(() => import('./LocationPicker').then((m) => m.LocationPicker))
export const Markdown = lazyView(() => import('./Markdown').then((m) => m.Markdown))
export const CodeEditor = lazyView(() => import('./CodeEditor').then((m) => m.CodeEditor))
export const DiffEditor = lazyView(() => import('./DiffEditor').then((m) => m.DiffEditor))

/** Loads the views one by one while the app is idle, likeliest first, so opening one never waits. */
export function preloadViews(): void {
  const waiting = [
    JobWorkspace,
    GeneralChat,
    DraftChat,
    HistoryView,
    WatchView,
    ReposView,
    BoardView,
    NewJob,
    LocationPicker,
    FilesView,
    DiffEditor,
    CodeEditor,
  ]
  const next = () => {
    const view = waiting.shift()
    // A failed load is retried, and reported, when the view is opened.
    if (view) requestIdleCallback(() => void view.preload().catch(() => undefined).then(next), { timeout: 2000 })
  }
  next()
}
