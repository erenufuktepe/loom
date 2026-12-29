import { useState, type ReactNode } from 'react'
import { startRepos } from '../state/home'
import { useLoom } from '../state/store'
import { readStored, writeStored } from '../state/storage'
import { CheckIcon } from './Icons'

/** Home before the first job: add repos, start something, connect what you use. Done steps say so. */
export function HomeStart() {
  const projects = useLoom((s) => s.projects)
  const showLocationPicker = useLoom((s) => s.showLocationPicker)
  const newGeneralChat = useLoom((s) => s.newGeneralChat)
  const showNewJob = useLoom((s) => s.showNewJob)
  const linked = projects.length > 0
  return (
    <ol className="home-start">
      <Step title="Add your repos" number={1} done={linked}>
        <p>
          {linked
            ? startRepos(projects.map((project) => project.name))
            : 'A workspace is a folder that holds your repos, on this computer or a server. Loom lists every one inside, new ones too.'}
        </p>
        <div className="row">
          <button className={linked ? undefined : 'primary'} onClick={() => showLocationPicker('root')}>
            {linked ? 'Add another workspace' : 'Add a workspace'}
          </button>
          <button className={linked ? 'ghost' : undefined} onClick={() => showLocationPicker('project')}>
            Add one repo
          </button>
        </div>
      </Step>
      <Step title="Start something" number={2}>
        <p>A chat can ask about all your repos at once. A job changes one repo, on its own branch if you like.</p>
        <div className="row">
          <button className={linked ? 'primary' : undefined} onClick={newGeneralChat}>
            Start a chat
          </button>
          {linked && <button onClick={() => showNewJob(null)}>Set up a job</button>}
        </div>
      </Step>
      <JiraStep />
      <GitHubStep />
    </ol>
  )
}

function Step(props: { title: string; number: number; done?: boolean; optional?: boolean; children: ReactNode }) {
  return (
    <li className={`home-step${props.done ? ' done' : ''}`}>
      {props.done ? (
        <span className="home-step-mark" role="img" aria-label="Done">
          <CheckIcon size={14} />
        </span>
      ) : (
        <span className="home-step-mark" aria-hidden>
          {props.number}
        </span>
      )}
      <div className="home-step-body">
        <h2>
          {props.title}
          {props.optional && !props.done && <span className="home-meta"> · optional</span>}
        </h2>
        {props.children}
      </div>
    </li>
  )
}

function JiraStep() {
  const jira = useLoom((s) => s.jira)
  return (
    <Step title="Connect Jira" number={3} done={jira?.state === 'connected'} optional>
      {jira?.state === 'connected' ? <p>Connected to {jira.site.name}.</p> : <JiraConnect />}
    </Step>
  )
}

function GitHubStep() {
  const pullRequests = useLoom((s) => s.pullRequests)
  return (
    <Step title="See your pull requests" number={4} done={pullRequests?.state === 'ok'} optional>
      {pullRequests?.state === 'ok' ? <p>GitHub is connected.</p> : <GitHubConnect />}
    </Step>
  )
}

/** Connecting Jira, wherever that is: the offer, waiting for the browser, or which site. */
function JiraConnect({ later }: { later?: ReactNode }) {
  const jira = useLoom((s) => s.jira)
  const connectJira = useLoom((s) => s.connectJira)
  const cancelJira = useLoom((s) => s.cancelJira)
  const selectJiraSite = useLoom((s) => s.selectJiraSite)
  if (jira?.state === 'connecting') {
    return (
      <>
        <p role="status">Finish signing in to Atlassian in your browser.</p>
        <button onClick={() => void cancelJira()}>Cancel</button>
      </>
    )
  }
  if (jira?.state === 'choose-site') {
    return (
      <>
        <p>Which Jira site should Loom use?</p>
        <div className="row">
          {jira.sites.map((site) => (
            <button key={site.id} onClick={() => void selectJiraSite(site.id)} title={new URL(site.url).host}>
              {site.name}
            </button>
          ))}
        </div>
      </>
    )
  }
  return (
    <>
      <p>{(jira?.state === 'disconnected' && jira.message) || 'See your Jira cards here and start jobs from them.'}</p>
      <div className="row">
        <button onClick={() => void connectJira()} disabled={!jira}>
          Connect Jira
        </button>
        {later}
      </div>
    </>
  )
}

function GitHubConnect({ later }: { later?: ReactNode }) {
  const pullRequests = useLoom((s) => s.pullRequests)
  const busy = useLoom((s) => s.pullRequestsBusy)
  const loadPullRequests = useLoom((s) => s.loadPullRequests)
  const reason = pullRequests?.state === 'unavailable' ? pullRequests.reason : null
  return (
    <>
      <p>
        {reason === 'error' && pullRequests?.state === 'unavailable' ? (
          pullRequests.message
        ) : (
          <>
            To see your pull requests here, {reason === 'gh-missing' ? 'install the GitHub CLI, then run ' : 'run '}
            <code>gh auth login</code> in a terminal.
          </>
        )}
      </p>
      <div className="row">
        <button onClick={() => void loadPullRequests()} disabled={busy}>
          {busy ? 'Checking…' : 'Check again'}
        </button>
        {later}
      </div>
    </>
  )
}

const JIRA_LATER_KEY = 'loom.home.jiraLater'
const GITHUB_LATER_KEY = 'loom.home.githubLater'

/** Once there are jobs: what isn't connected yet, one line each at the bottom, until you say not now. */
export function HomeOffers() {
  const jira = useLoom((s) => s.jira)
  const pullRequests = useLoom((s) => s.pullRequests)
  const [hidden, setHidden] = useState(() => [JIRA_LATER_KEY, GITHUB_LATER_KEY].filter((key) => readStored(key) !== null))
  // Under way, or a sign-in that ended: that has to show, also after "Not now" (the Board connects too).
  const jiraNews = jira?.state === 'connecting' || jira?.state === 'choose-site' || (jira?.state === 'disconnected' && Boolean(jira.message))
  const offersJira = jiraNews || (jira?.state === 'disconnected' && !hidden.includes(JIRA_LATER_KEY))
  const offersGitHub =
    pullRequests?.state === 'unavailable' && pullRequests.reason !== 'error' && !hidden.includes(GITHUB_LATER_KEY)
  if (!offersJira && !offersGitHub) return null

  const later = (key: string, name: string) => (
    <button
      className="ghost"
      aria-label={`Not now: ${name}`}
      onClick={() => {
        writeStored(key, 'yes')
        setHidden([...hidden, key])
      }}
    >
      Not now
    </button>
  )
  return (
    <div className="home-offers">
      {offersJira && (
        <div className="home-offer">
          <JiraConnect later={!jiraNews && later(JIRA_LATER_KEY, 'Jira')} />
        </div>
      )}
      {offersGitHub && (
        <div className="home-offer">
          <GitHubConnect later={later(GITHUB_LATER_KEY, 'GitHub')} />
        </div>
      )}
    </div>
  )
}
