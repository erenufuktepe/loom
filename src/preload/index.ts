import { contextBridge, ipcRenderer } from 'electron'
import { EVENT_CHANNEL, type InvokeChannel, type LoomApi } from '@shared/ipc'
import type { LoomEvent } from '@shared/models'

const invoke =
  <T>(channel: InvokeChannel) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args) as Promise<T>

const api: LoomApi = {
  auth: { check: invoke('auth.check') },
  projects: {
    list: invoke('projects.list'),
    add: invoke('projects.add'),
    remove: invoke('projects.remove'),
    linkRoot: invoke('projects.linkRoot'),
    unlinkRoot: invoke('projects.unlinkRoot'),
    rescan: invoke('projects.rescan'),
    showHidden: invoke('projects.showHidden'),
    repo: invoke('projects.repo'),
    changes: invoke('projects.changes'),
  },
  skills: { list: invoke('skills.list') },
  models: { list: invoke('models.list') },
  kerberos: {
    status: invoke('kerberos.status'),
    setup: invoke('kerberos.setup'),
    renew: invoke('kerberos.renew'),
    forget: invoke('kerberos.forget'),
  },
  kube: {
    list: invoke('kube.list'),
    addFolder: invoke('kube.addFolder'),
    removeFolder: invoke('kube.removeFolder'),
    save: invoke('kube.save'),
    localFile: invoke('kube.localFile'),
  },
  coder: { status: invoke('coder.status'), workspaces: invoke('coder.workspaces') },
  hosts: {
    list: invoke('hosts.list'),
    add: invoke('hosts.add'),
    connect: invoke('hosts.connect'),
    configured: invoke('hosts.configured'),
    pickKeyFile: invoke('hosts.pickKeyFile'),
    reconnect: invoke('hosts.reconnect'),
    remove: invoke('hosts.remove'),
    start: invoke('hosts.start'),
    browse: invoke('hosts.browse'),
  },
  jobs: {
    list: invoke('jobs.list'),
    create: invoke('jobs.create'),
    send: invoke('jobs.send'),
    image: invoke('jobs.image'),
    retry: invoke('jobs.retry'),
    stop: invoke('jobs.stop'),
    remove: invoke('jobs.remove'),
    setChoices: invoke('jobs.setChoices'),
    rename: invoke('jobs.rename'),
    markRead: invoke('jobs.markRead'),
    transcript: invoke('jobs.transcript'),
    search: invoke('jobs.search'),
    changes: invoke('jobs.changes'),
    openFolder: invoke('jobs.openFolder'),
    saveConversation: invoke('jobs.saveConversation'),
  },
  compare: { read: invoke('compare.read'), save: invoke('compare.save') },
  files: { list: invoke('files.list'), read: invoke('files.read'), write: invoke('files.write') },
  permissions: {
    pending: invoke('permissions.pending'),
    respond: invoke('permissions.respond'),
  },
  settings: { chatChoices: invoke('settings.chatChoices') },
  github: { pullRequests: invoke('github.pullRequests') },
  standup: { project: invoke('standup.project') },
  general: { project: invoke('general.project') },
  sessions: { list: invoke('sessions.list'), import: invoke('sessions.import') },
  jira: {
    status: invoke('jira.status'),
    connect: invoke('jira.connect'),
    cancelConnect: invoke('jira.cancelConnect'),
    selectSite: invoke('jira.selectSite'),
    disconnect: invoke('jira.disconnect'),
    cards: invoke('jira.cards'),
    moveToInProgress: invoke('jira.moveToInProgress'),
    moveTo: invoke('jira.moveTo'),
  },
  onEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: LoomEvent) => listener(payload)
    ipcRenderer.on(EVENT_CHANNEL, handler)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, handler)
  },
}

contextBridge.exposeInMainWorld('loom', api)
