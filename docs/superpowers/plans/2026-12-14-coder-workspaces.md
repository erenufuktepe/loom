# Coder Workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Projects, linked folders, jobs, Explorer, Source Control, diffs and worktrees work on folders inside Coder workspaces, with Claude Code running inside the workspace.

**Architecture:** Every file and command operation in main goes through a `Machine` (`LocalMachine` = today's behaviour; `CoderMachine` = one `ssh2` connection over `coder ssh --stdio`). A `MachineRegistry` hands each project the tools bound to its machine. Remote jobs pass the SDK a `spawnClaudeCodeProcess` that starts `claude` in the workspace.

**Tech Stack:** Electron 45 main, `ssh2` (new runtime dependency), Coder CLI, Claude Agent SDK `spawnClaudeCodeProcess`, React 19 + Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-coder-workspaces-design.md`

## Global Constraints

- No work content in the repo: no Coder URLs, workspace, owner or org names in code, tests, fixtures or docs. Test names use `alice/dev`-style made-up values.
- Remote paths are POSIX and only ever handled with `path.posix`; local paths keep `node:path`.
- Never forwarded to a remote `claude`: `ANTHROPIC_*`, `CLAUDE_CONFIG_DIR`, `PATH`, `HOME`, anything not `CLAUDE_CODE_*` / `CLAUDE_AGENT_SDK_*`.
- Minimum remote Claude Code version: `2.1.326`. Loom never installs or updates Claude in a workspace.
- A stopped workspace is never started without the user clicking Start; focus rescans skip stopped or unreachable workspaces.
- Connection idle close: 10 minutes with no open job session (same as `JobManager`'s idle close).
- VPN/network failure copy: `Can't reach Coder. Are you connected to the VPN?` followed by the CLI's message. Not logged in copy: `Run \`coder login <your Coder URL>\` in a terminal, then try again.`
- Remote worktrees: `<remote home>/.loom/worktrees/<repo>/<branch>`. Remote pid files: `<remote home>/.loom/run/<jobId>.pid`.
- Existing behaviour for local projects must not change: the whole existing suite stays green after every task.
- Style: single quotes, no semicolons, ~120 cols; tests mirror `src/` under `tests/`.

## Review Focus

- A remote path that contains spaces, quotes or `$`: every exec must quote arguments (Task 4 `shellQuote` tests with `it's $HOME "x"`).
- The VPN dropping while a job runs: the turn fails with `Lost the connection to <workspace>`, the next message resumes and kills the stale process first (Task 7 test: a session closed by connection loss, then resumed).
- A workspace stopped by its autostop schedule while Loom shows its projects: Explorer/Source Control/job actions surface the Start prompt, never a raw SSH error (Task 5 registry test: stopped → `WorkspaceStoppedError`; Task 6 service test; Task 9 banner).
- Two projects with the same path on different machines (`/home/coder/app` locally in WSL and remotely): two projects, no unique-constraint error (Task 3 test).
- A saved file on a remote project that Claude edited meanwhile: the mtime guard must use the remote mtime, not a local clock (Task 4 `stat` mapping test; Task 6 save-conflict test on a remote-host project).

---

### Task 1: Spike against a real workspace (run by the owner)

**Files:**
- Create: `scripts/coder-spike.mjs`

**Interfaces:**
- Produces: a printed report the owner pastes back; no app code depends on it.

- [ ] **Step 1: Write the script.** Node ESM, no app imports. Arguments: `<owner/workspace>`. In order, printing PASS/FAIL per line:
  1. `coder whoami` succeeds.
  2. `coder list -o json` parses; print the target workspace's `latest_build.status`, agent names, and `latest_build.deadline`.
  3. Spawn `coder ssh --stdio <target>`; connect an `ssh2` `Client` with `sock` = a Duplex over the child's stdout/stdin, `username: 'coder'`, no key (try `authHandler: ['none']`).
  4. Exec `bash -lc 'claude --version'`; print it.
  5. SFTP `readdir` of the home folder; print the count.
  6. Keep the connection open 5 minutes with an exec of `sleep 300`; re-read `latest_build.deadline` via `coder list -o json`; print whether it moved later.
- [ ] **Step 2: Hand to the owner.** Ledger the instruction: run `npm i --no-save ssh2 && node scripts/coder-spike.mjs <owner/workspace>` on the machine with VPN, paste the output. **This is an external step: continue with Tasks 2–3 (they don't depend on it); before Task 5, read the owner's report. If step 3 fails, rule on key-based auth before Task 5 (generate an ed25519 key in Loom's data folder and pass it; Coder accepts the user's own keys via `coder publickey`).**
- [ ] **Step 3: Commit** `git add scripts/coder-spike.mjs && git commit -m "Add a spike script for Coder workspaces"`

### Task 2: Machine and LocalMachine; tools take a Machine

**Files:**
- Create: `src/main/machines/Machine.ts`, `src/main/machines/LocalMachine.ts`
- Modify: `src/main/git/Git.ts`, `src/main/files/FileService.ts`, `src/main/git/WorktreeManager.ts`, `src/main/projects/RepoScanner.ts`, `src/main/index.ts`, `src/main/LoomServices.ts`, tests that construct these
- Test: `tests/main/machines/LocalMachine.test.ts`

**Interfaces:**
- Produces (`Machine.ts`):
  ```ts
  export interface DirEntry { name: string; kind: 'file' | 'dir' | 'other' }
  export interface FileInfo { size: number; mtimeMs: number; isDirectory: boolean }
  export interface MachineSpawnOptions { cwd?: string; env: Record<string, string | undefined>; signal?: AbortSignal }
  export interface Machine {
    /** Host id; null for this computer. */
    readonly hostId: string | null
    readonly path: typeof import('node:path').posix
    exec(command: string, args: string[], cwd?: string): Promise<string> // CommandError on failure, like runCommand
    readFile(path: string): Promise<Buffer>
    writeFile(path: string, text: string): Promise<void>
    stat(path: string): Promise<FileInfo | null> // null when missing
    readdir(path: string): Promise<DirEntry[]>
    homeDir(): Promise<string>
    spawn(command: string, args: string[], options: MachineSpawnOptions): import('@anthropic-ai/claude-agent-sdk').SpawnedProcess
  }
  ```
- `LocalMachine implements Machine` (`hostId = null`, `path = node:path` default export typed as above, `exec` = `runCommand`, `spawn` = `child_process.spawn` with `stdio: 'pipe'`, `windowsHide`).
- Constructors become: `new Git(machine, binary = 'git')` (`run(cwd, args)` unchanged); `new FileService(machine, git, limits?)`; `new WorktreeManager(machine, git, baseDir, maxOriginalBytes?)`; `new RepoScanner(machine)`. All `node:fs`/`node:path` use inside them goes through `machine` / `machine.path`.

- [ ] **Step 1: Write `LocalMachine.test.ts`** (temp folder): `stat` of a missing file is `null`; `readdir` kinds for a file and a folder; `writeFile` then `readFile` round-trip; `exec('git', ['--version'])` contains `git version`; a failing `exec` rejects with `CommandError` with a numeric `exitCode`.
- [ ] **Step 2: Run** `npx vitest run tests/main/machines` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `Machine.ts` and `LocalMachine.ts`.
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Refactor** `Git`, `FileService`, `WorktreeManager`, `RepoScanner` to take a `Machine` as above; update every constructor call in `src/` and `tests/` (pass `new LocalMachine()`).
- [ ] **Step 6: Run** `npm test && npm run typecheck` — Expected: all existing tests PASS unchanged in behaviour.
- [ ] **Step 7: Commit** `git commit -m "Route files and commands through a Machine"`

### Task 3: Hosts and host-aware projects

**Files:**
- Create: `src/main/machines/HostStore.ts`
- Modify: `src/main/db/LoomDatabase.ts`, `src/main/projects/ProjectStore.ts`, `src/shared/models.ts`
- Test: `tests/main/machines/HostStore.test.ts`, `tests/main/projects/ProjectStore.test.ts`, `tests/main/db/LoomDatabase.test.ts`

**Interfaces:**
- Migration 6: `CREATE TABLE hosts (id TEXT PRIMARY KEY, kind TEXT NOT NULL, workspace TEXT NOT NULL, agent TEXT, label TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (kind, workspace, agent))`; rebuild `projects` with `host_id TEXT REFERENCES hosts(id)` and `UNIQUE (host_id, path)` replacing `path UNIQUE` (create new table, copy, drop, rename, inside the migration; keep `root_id`, `hidden`); `ALTER TABLE project_roots ADD COLUMN host_id TEXT REFERENCES hosts(id)`; replace its `path UNIQUE` the same way with `UNIQUE (host_id, path)`. Note SQLite treats NULLs as distinct in UNIQUE: lookups by path must use `host_id IS ?`.
- `models.ts`: `export interface Host { id: string; kind: 'coder'; workspace: string; agent: string | null; label: string }`; `Project.hostId: string | null`; `ProjectRoot.hostId: string | null`.
- `HostStore`: `list(): Host[]`, `get(id): Host | null`, `add(input: { workspace: string; agent: string | null }): Host` (existing for same workspace+agent returned; `label` = workspace name after `/`, plus `.agent` when set), `remove(id): void` (throws `This workspace still has projects` when any project or root uses it).
- `ProjectStore`: `add(path, hostId: string | null = null)`, `addRoot(path, hostId: string | null = null)`; `sync` unchanged in signature (paths are within the root's host); all path lookups use `host_id IS ?`.

- [ ] **Step 1: Write failing tests:** HostStore add-once / label / remove refused with projects; ProjectStore `add('/home/coder/app', null)` and `add('/home/coder/app', host.id)` give two projects; `addRoot` same path on two hosts gives two roots; migration test expects `user_version` 6 and that a version-5 database keeps its projects (with `hostId: null`) and roots.
- [ ] **Step 2: Run** `npx vitest run tests/main/machines tests/main/projects tests/main/db` — Expected: FAIL.
- [ ] **Step 3: Implement** migration, `HostStore`, ProjectStore changes; `toProject` maps `host_id`.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS (update `Project` literals in tests with `hostId: null`).
- [ ] **Step 5: Commit** `git commit -m "Store Coder workspaces as hosts of projects"`

### Task 4: CoderCli, shell quoting and CoderMachine

**Files:**
- Create: `src/main/machines/CoderCli.ts`, `src/main/machines/shellQuote.ts`, `src/main/machines/CoderMachine.ts`, `src/main/machines/SshSession.ts`
- Modify: `package.json` (add `ssh2` and `@types/ssh2`)
- Test: `tests/main/machines/CoderCli.test.ts`, `tests/main/machines/shellQuote.test.ts`, `tests/main/machines/CoderMachine.test.ts`

**Interfaces:**
- `shellQuote(args: string[]): string` — POSIX single-quote each arg (`'` → `'\''`), joined by spaces.
- `CoderCli`:
  - `constructor(run: (args: string[]) => Promise<string> = (args) => runCommand(binary, args), binary = 'coder')`
  - `status(): Promise<CoderStatus>` with `export type CoderStatus = { state: 'ready'; url: string; username: string } | { state: 'missing' } | { state: 'logged-out' } | { state: 'unreachable'; message: string }` (from `coder whoami -o json`; CommandError `missing` → missing; stderr matching `/not logged in|session token|401/i` → logged-out; matching `/dial|timeout|no such host|connection refused|ECONN|network/i` → unreachable).
  - `workspaces(): Promise<CoderWorkspace[]>` with `export interface CoderWorkspace { workspace: string /* owner/name */; status: 'running' | 'stopped' | 'starting' | 'stopping' | 'failed' | 'other'; agents: string[] }` parsed by exported pure `parseWorkspaces(json: string): CoderWorkspace[]` from `coder list -o json` (`owner_name`, `name`, `latest_build.status`, `latest_build.resources[].agents[].name`).
  - `start(workspace: string): Promise<void>` (`coder start <workspace> --yes`).
  - `stdioTarget(host: Host): string` (`owner/name` or `owner/name.agent`); `openStdio(target): ChildProcess` spawns `coder ssh --stdio <target>`.
  - Errors from any call are rethrown with the Global Constraints copy for unreachable / logged-out.
- `SshSession` (the seam tests fake): `exec(command: string): Promise<SshExec>` where `SshExec = { stdout: Readable; stderr: Readable; stdin: Writable; exit: Promise<{ code: number | null; signal: string | null }>; close(): void }`; `sftp(): Promise<SftpLike>` with the five ssh2 SFTP calls used (`readFile`, `writeFile`, `stat`, `readdir`, `realpath`) promisified; `close(): void`; `onClose(listener: () => void): void`. `connectSsh(sock: Duplex): Promise<SshSession>` adapts an `ssh2` `Client` (username `coder`, `authHandler: ['none']` unless Task 1 ruled otherwise, `keepaliveInterval: 15000`).
- `CoderMachine implements Machine`: `constructor(host: Host, session: SshSession)`; `path = node:path posix`; `exec` = `session.exec('cd ' + shellQuote([cwd]) + ' && ' + shellQuote([command, ...args]))` (no `cd` without cwd), collects stdout, non-zero code → `CommandError(stderr || message, code)`; files via SFTP, `stat` maps `mtime` seconds → `mtimeMs`, `ENOENT`/code 2 → `null`; `homeDir()` = SFTP `realpath('.')`, cached. `spawn` arrives in Task 7: until then the class implements `Omit<Machine, 'spawn'>` (no stub that throws).

- [ ] **Step 1: Write failing tests:** `shellQuote(["it's", '$HOME', '"x"', 'a b'])` → `'it'\''s' '$HOME' '"x"' 'a b'`; `parseWorkspaces` on a made-up `coder list -o json` fixture (two workspaces, one with two agents, one stopped); `CoderCli.status` maps each stderr class (inject `run`); `CoderMachine` with a fake `SshSession`: `exec` builds `cd '/w s' && 'git' 'status'`, exit 1 → `CommandError` with `exitCode` 1 and the stderr text; `stat` missing → `null`; `stat` mtime 1700000000 → `mtimeMs` 1700000000000; `readdir` kinds; `homeDir` cached (one `realpath` call for two `homeDir()`).
- [ ] **Step 2: Run** `npx vitest run tests/main/machines` — Expected: FAIL.
- [ ] **Step 3: Implement** the four modules; `npm i ssh2 && npm i -D @types/ssh2`.
- [ ] **Step 4: Run** `npx vitest run tests/main/machines && npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Add the Coder CLI wrapper and an SSH-backed CoderMachine"`

### Task 5: MachineRegistry and connections

**Files:**
- Create: `src/main/machines/MachineRegistry.ts`
- Modify: `src/shared/models.ts`
- Test: `tests/main/machines/MachineRegistry.test.ts`

**Interfaces:**
- Consumes: Task 1 report (auth ruling), `CoderCli`, `connectSsh`, `CoderMachine`, `HostStore`, `LocalMachine`, Task 2 constructors.
- Produces:
  - `export class WorkspaceStoppedError extends Error { constructor(readonly hostId: string, workspace: string) }` — message `<workspace> is stopped.`
  - `models.ts`: `export type HostConnection = 'idle' | 'connecting' | 'connected' | 'stopped' | 'starting' | 'unreachable'`; `export interface HostState { hostId: string; connection: HostConnection; message: string | null }`; `LoomEvent` gains `{ type: 'host'; state: HostState }`.
  - `export interface MachineTools { machine: Machine; git: Git; files: FileService; worktrees: WorktreeManager; scanner: RepoScanner }`
  - `MachineRegistry`: `constructor(deps: { hosts: HostStore; cli: CoderCli; local: MachineTools; connect?: (host: Host) => Promise<SshSession>; connectTools?: (host: Host) => Promise<MachineTools>; emit: (state: HostState) => void; now?: () => number; idleMs?: number })` — `connectTools`, when given, replaces the SSH path entirely (tests and the dev switch in Task 6 use it to stand a local folder in for a workspace); `tools(hostId: string | null): Promise<MachineTools>` (local → `local`; remote → checks `cli.workspaces()` status first: `stopped` → emit + throw `WorkspaceStoppedError`; unreachable → emit + rethrow; else connect once, build tools with `worktrees` base `<home>/.loom/worktrees`, cache); `connected(hostId): boolean` (no network); `start(hostId): Promise<void>` (emit `starting`, `cli.start`, poll `workspaces()` every 3 s up to 5 min until `running`, emit `idle`); `hold(hostId): () => void` (a job session keeps the connection; returns release); idle close after `idleMs` (default 600000) with no holds; on SSH close → drop cache, emit `unreachable` with `Lost the connection to <workspace>`; `states(): HostState[]`; `closeAll()`.

- [ ] **Step 1: Write failing tests** with a fake `CoderCli` (subclass, canned `workspaces()`), fake `connect` returning a fake `SshSession`, injected `now`/timers: local tools returned without network; stopped → `WorkspaceStoppedError` and a `stopped` state; two concurrent `tools(id)` calls connect once; idle close after 600000 ms without holds and not while held; session `onClose` → next `tools` reconnects and an `unreachable` state was emitted; `start` polls until running.
- [ ] **Step 2: Run** `npx vitest run tests/main/machines/MachineRegistry.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same and `npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Connect to Coder workspaces on demand and keep one connection each"`

### Task 6: Services use each project's machine

**Files:**
- Modify: `src/main/LoomServices.ts`, `src/main/index.ts`, `src/shared/ipc.ts`, `src/preload/index.ts`
- Test: `tests/main/LoomServices.test.ts`

**Interfaces:**
- Consumes: `MachineRegistry.tools`, `HostStore`, `CoderCli`.
- Produces:
  - `LoomServicesOptions`: replace `worktrees`, `files`, `scanner` with `machines: MachineRegistry`. Tests build a registry whose `local` is real `LocalMachine` tools and whose `connectTools` returns a second local `MachineTools` rooted in a temp folder for the test host.
  - Every handler that touches a project, job or root resolves `await this.machines.tools(project.hostId)` and uses its `git/files/worktrees/scanner`; `filesRoot`, `compareBase`, `compareRead`, `saveIn`, `repoInfo`, `changes`, `createJob` (worktree), `removeJob`, `removeProject`, `rescan`/`syncRoot` all follow. `rescan` skips roots whose host is not `connected` (no network, no start).
  - IPC: `coder.status(): Promise<CoderStatus>`, `coder.workspaces(): Promise<CoderWorkspace[]>`, `hosts.list(): Promise<{ hosts: Host[]; states: HostState[] }>`, `hosts.add(input: { workspace: string; agent: string | null }): Promise<Host>`, `hosts.remove(hostId)`, `hosts.start(hostId)`, `hosts.browse(hostId: string, path: string | null): Promise<{ path: string; parent: string | null; folders: string[] }>` (null path = home; folders sorted, no dot folders), `projects.add(target?: { hostId: string; path: string })` and `projects.linkRoot(target?: { hostId: string; path: string })` (no target = today's local dialog).
  - `jobs.openFolder` on a remote job: `host.openExternal('vscode://coder.coder-remote/open?owner=<o>&workspace=<w>&folder=<urlencoded path>')`; add `openExternal(url)` to `ServiceHost` (index.ts: `shell.openExternal`, only for that scheme).
  - `index.ts`: build `CoderCli`, `HostStore`, `MachineRegistry` (emit → `{ type: 'host', state }`), `closeAll()` on quit. Dev-only switch (ignored when `app.isPackaged`): `LOOM_FAKE_CODER_ROOT=<folder>` makes `CoderCli.workspaces()` return one made-up running workspace `test/fake` and `connectTools` return local tools whose home is that folder, so the remote UI can be driven without Coder.

- [ ] **Step 1: Write failing tests** in a new describe `LoomServices with a remote host` using a test host whose tools are a second local `MachineTools` over a temp repo: adding a project with `{ hostId, path }` stores `hostId`; Explorer list/read/save on it read that repo; Source Control changes come from that repo; a save conflict on it is reported as `{ ok: false, reason: 'conflict' }`; a stopped host (registry throws `WorkspaceStoppedError`) makes `files.list` reject with `is stopped`; `rescan` skips a not-connected host's root; `jobs.openFolder` on a remote job opens the `vscode://coder.coder-remote/open` URL with the encoded folder.
- [ ] **Step 2: Run** `npx vitest run tests/main/LoomServices.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the wiring and IPC.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: main PASS (renderer type errors are fixed in Task 9; continue if only `src/renderer` fails).
- [ ] **Step 5: Commit** `git commit -m "Run project files, git and worktrees on the project's machine"`

### Task 7: Remote Claude sessions

**Files:**
- Create: `src/main/machines/remoteClaude.ts`
- Modify: `src/main/machines/CoderMachine.ts` (add `spawn`), `src/main/agent/AgentSession.ts`, `src/main/agent/ClaudeProbe.ts`, `src/main/jobs/JobManager.ts`, `src/main/LoomServices.ts`, `src/shared/ipc.ts`
- Test: `tests/main/machines/remoteClaude.test.ts`, `tests/main/agent/AgentSession.test.ts`, `tests/main/jobs/JobManager.test.ts`, `tests/main/LoomServices.test.ts`

**Interfaces:**
- `remoteClaude.ts` (pure where possible):
  - `remoteEnv(env: Record<string, string | undefined>): Record<string, string>` — keeps only `CLAUDE_CODE_*` and `CLAUDE_AGENT_SDK_*` with defined values.
  - `parseClaudeVersion(output: string): string | null` (first `\d+\.\d+\.\d+`); `isSupportedVersion(version: string, minimum = '2.1.326'): boolean`.
  - `checkRemoteClaude(machine: Machine, label: string): Promise<string>` — runs `bash -lc 'claude --version'`; missing → `Claude Code isn't installed in <label>.`; too old → `Claude Code <v> in <label> is too old for Loom; update it there to 2.1.326 or newer.`; returns the version; result cached per host id by the caller.
  - `launcherScript(jobId: string): string` — bash that `mkdir -p ~/.loom/run`, runs `setsid` so `claude` leads its own process group, writes `$$`-group pid to `~/.loom/run/<jobId>.pid`, `exec claude "$@"`, and removes the pid file on exit (trap).
  - `killStale(machine: Machine, jobId: string): Promise<void>` — if the pid file exists, `kill -TERM -<pgid>` then remove the file; never throws for a missing file or process.
  - `remoteSpawner(machine: Machine, jobId: string): (options: SpawnOptions) => SpawnedProcess` — ignores `options.command` (local CLI path); runs `bash -lc <launcherScript> claude <options.args…>` with `cwd = options.cwd`, `env = remoteEnv(options.env)`, forwarding `options.signal` (abort → `killStale` and channel close).
- `CoderMachine.spawn` returns a `SpawnedProcess` over an exec channel (stdin/stdout/stderr, `killed`, `exitCode`, `kill(signal)` → sends the signal on the channel then closes it, `on('exit'|'error')`, `once`, `off`).
- `SessionConfig` gains `spawn?: (options: SpawnOptions) => SpawnedProcess`; `AgentSession.options` sets `spawnClaudeCodeProcess: config.spawn` when present and drops `pathToClaudeCodeExecutable` then.
- `JobManagerDeps` gains `sessionContext(job: Job, project: Project): Promise<{ cwd: string; spawn?: SessionConfig['spawn']; release?: () => void }>`; `JobManager` awaits it before `createSession` (send queues text while it resolves), and calls `release` when the session closes. `LoomServices` implements it: local → `{ cwd }`; remote → `registry.tools` + `checkRemoteClaude` (cached) + `killStale` + `registry.hold` + `remoteSpawner`. A failure becomes the job's `error` item and a `failed` outcome with the message.
- Connection loss: when the registry reports a session close for a host, every open session on it gets `{ type: 'error', message: 'Lost the connection to <label>' }` then `closed` (JobManager already resumes by `sessionId` on the next message).
- `ClaudeProbe`: `probe(cwd, { fresh, spawn? })`, cache key `<hostId ?? 'local'>:<cwd>`; `auth(cwd, env, spawn?)`; `skills(cwd, spawn?)`. IPC `auth.check(hostId?: string | null)`; `skills.list(projectId)` probes on the project's machine.

- [ ] **Step 1: Write failing tests:** `remoteEnv` keeps `CLAUDE_CODE_ENTRYPOINT`, drops `ANTHROPIC_API_KEY`, `CLAUDE_CONFIG_DIR`, `PATH`, `HOME`; `parseClaudeVersion('2.1.340 (Claude Code)')` → `2.1.340`; `isSupportedVersion('2.1.325')` false, `('2.1.326')` true, `('2.2.0')` true; `checkRemoteClaude` with a fake machine: exec fails with exit 127 → not-installed copy, `2.1.300` → too-old copy; `remoteSpawner` with a fake machine records `bash -lc <script> claude --foo` and the filtered env, ignoring `options.command`; `AgentSession.options` with `spawn` sets `spawnClaudeCodeProcess` and no `pathToClaudeCodeExecutable`; JobManager: `sessionContext` rejection → job `failed` with that message and an `error` item; JobManager: a session closed by connection loss then a new message opens a new session with `resume` = the job's `sessionId`.
- [ ] **Step 2: Run** `npx vitest run tests/main/machines tests/main/agent tests/main/jobs` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: main PASS.
- [ ] **Step 5: Commit** `git commit -m "Run Claude Code inside the workspace for remote jobs"`

### Task 8: Renderer state for hosts and per-machine login

**Files:**
- Modify: `src/renderer/src/state/store.ts`, `src/renderer/src/components/StatusBar.tsx`, `src/renderer/src/components/JobView.tsx`, `src/renderer/src/components/AuthScreen.tsx` (only if it reads `auth`)
- Test: `tests/renderer/hosts.test.ts` (pure helpers)

**Interfaces:**
- Store: `hosts: Host[]`, `hostStates: Record<string, HostState>`, `coder: CoderStatus | null`, `auths: Record<string /* hostId or 'local' */, AuthView>` (`auth` stays as the local one for the login screen); actions `loadHosts()`, `checkHostAuth(hostId: string)`, `startHost(hostId)`, `removeHost(hostId)`; `apply` handles `host` events.
- Pure helpers in `src/renderer/src/state/hosts.ts`: `costVisibleFor(auth: AuthView | undefined): boolean` (hidden only for `ok` + `subscription`); `hostLabel(hosts: Host[], hostId: string | null): string` ('This computer' for null); `isStopped(states, hostId): boolean`.
- `useCostVisible()` becomes `useCostVisible(hostId: string | null)`; JobView passes its project's host; the status bar total sums only jobs on machines where cost is visible.

- [ ] **Step 1: Write failing tests** for the three helpers.
- [ ] **Step 2: Run** `npx vitest run tests/renderer/hosts.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** helpers and store changes; fix renderer type errors from Tasks 6–7.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Track workspaces, their connections and logins in the renderer"`

### Task 9: UI — add from a workspace, browse, sections, Start prompt

**Files:**
- Create: `src/renderer/src/components/LocationPicker.tsx`, `src/renderer/src/components/RemoteFolderBrowser.tsx`, `src/renderer/src/components/StoppedBanner.tsx`
- Modify: `src/renderer/src/components/JobsView.tsx`, `src/renderer/src/components/StatusBar.tsx`, `src/renderer/src/components/ExplorerView.tsx`, `src/renderer/src/components/SourceControlView.tsx`, `src/renderer/src/components/JobView.tsx`, `src/renderer/src/components/EditorArea.tsx` (picker tab), `src/renderer/src/state/editors.ts` (`{ kind: 'location-picker'; mode: 'project' | 'root' }` tab), `src/renderer/src/styles/app.css`, `AGENTS.md`

**Interfaces:**
- Consumes: Task 6 IPC, Task 8 store.
- The Jobs header's add and link buttons open the `location-picker` tab: "This computer" (today's dialog) or the Coder list (`coder.workspaces()`; `coder.status()` copy for missing / logged-out / unreachable; stopped rows have a Start button; a workspace with several agents asks which). Choosing a workspace shows `RemoteFolderBrowser` (`hosts.browse`; breadcrumb of the path, folder list, "Use this folder") then calls `projects.add({ hostId, path })` or `projects.linkRoot({ hostId, path })` (calling `hosts.add` first) and closes the tab.
- Jobs view: projects/roots grouped under one section per host (label + connection dot + state text); local first, unlabeled as today.
- `StoppedBanner` (`<label> is stopped. [Start]`) shows at the top of Explorer, Source Control and JobView when their machine's state is `stopped`; Start calls `startHost` and then retries the view's load.
- Status bar: one item per host with a non-`idle` state.

- [ ] **Step 1: Implement** the tab kind (extend `tabKey`/tests in `tests/renderer/editors.test.ts` first: `tabKey({ kind: 'location-picker', mode: 'root' })` is `location-picker:root` — RED then GREEN).
- [ ] **Step 2: Implement** the picker, browser, banner, sections and status bar items; `npm run typecheck && npm run lint` — Expected: PASS.
- [ ] **Step 3: Verify in the app** with the scratch driver against a local stand-in: start the app with `LOOM_FAKE_CODER_ROOT=<temp dir holding a repo>` (Task 6); add a project from it through the picker; open Explorer and a diff; set the fake to stopped and see the banner. Ledger what was checked.
- [ ] **Step 4: Update AGENTS.md** with one bullet on Machines/hosts/registry/remote sessions and the `LOOM_FAKE_CODER_ROOT` dev switch.
- [ ] **Step 5: Run** `npm run typecheck && npm run lint && npm test && npm run build` — Expected: all pass.
- [ ] **Step 6: Commit** `git commit -m "Add projects from Coder workspaces and show their state"`

### Task 10: Opt-in smoke test against real Coder

**Files:**
- Create: `tests/smoke/coder.smoke.ts`

**Interfaces:**
- Consumes: everything above; runs only when `LOOM_SMOKE=1` and `LOOM_CODER_WORKSPACE=<owner/name>` and `LOOM_CODER_FOLDER=<remote repo path>` are set (no values in the repo).

- [ ] **Step 1: Write the smoke test:** status ready → registry tools for a temporary host → `files.list` of the folder → `worktrees.projectChanges` → `checkRemoteClaude` version → a job that runs `pwd` via Bash and replies with it, asserting the reply is the remote folder → `killStale` leaves no pid file.
- [ ] **Step 2: Hand to the owner** (VPN needed): `LOOM_CODER_WORKSPACE=… LOOM_CODER_FOLDER=… npm run test:smoke -- coder`. Ledger it as pending until they report.
- [ ] **Step 3: Commit** `git commit -m "Add an opt-in smoke test for Coder workspaces"`
