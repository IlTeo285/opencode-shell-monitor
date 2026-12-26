type State = 'running' | 'exited' | 'timeout' | 'killed' | 'unknown'
type Info = {
  id: string
  command: string
  cwd: string
  pid?: number
  status: State
  exit?: number
  metadata?: { sessionID?: string }
  time: { started: number; completed?: number }
}
type Job = {
  id: string
  kind: string
  status: string
  shellID: string
  sessionID: string
  command: string
  time: Info['time']
}
type Owner = {
  id: string
  parentID?: string
  title?: string
  agent?: string
  model?: { id: string; providerID: string }
  location: { directory: string }
}
type Page = { output: string; cursor: number; size: number; truncated: boolean }
export type Row = Info & { directory: string; owner?: string; job?: string; uncertain?: boolean }
export type Log = {
  id: string
  text: string
  cursor: number
  clipped: boolean
  error: string
  reading: boolean
  done: boolean
  version: number
  retry?: number
}

async function pool<T>(values: T[], fn: (value: T) => Promise<void>) {
  let pos = 0
  async function worker() {
    while (pos < values.length) await fn(values[pos++])
  }
  await Promise.all(values.slice(0, 4).map(() => worker()))
}

export default function monitor(
  ctx: WindowContext,
  server: string,
  directory: string,
  redraw: () => void,
  valid: () => boolean,
) {
  const api = ctx.GetService('Server'),
    dialog = ctx.GetService('Dialog'),
    toast = ctx.GetService('Toast')
  const rows = new Map<string, Row>(),
    owners = new Map<string, Owner>()
  const expires = new Map<string, number>()
  const state = { rows, owners, loading: true, warning: '', stopping: '', log: undefined as Log | undefined }
  const eventDirs = new Set<string>()
  const jobsPath = '/api/experimental/job?kind=shell&status=running'
  const path = (id: string) => `/api/shell/${api.EncodeUri(id)}`
  let fetching = false
  async function get<T>(url: string, dir?: string): Promise<T> {
    if (!valid()) throw new Error('Pannello chiuso')
    const r = await api.RequestAsync<{ data: T }>('GET', url, undefined, { server, directory: dir, timeout: 6 })
    if (!r.ok || r.json?.data == null) throw new Error('Lettura non disponibile')
    return r.json.data
  }
  function put(info: Info, dir: string, job?: Job) {
    if (!info.id?.startsWith('sh_') || !info.time || !valid()) return
    const prev = rows.get(info.id)
    if (prev && prev.status !== 'running' && prev.status !== 'unknown' && info.status === 'running') return
    const owner = info.metadata?.sessionID || job?.sessionID || prev?.owner
    const { id, command, cwd, pid, status, exit, time } = info
    rows.set(id, { id, command, cwd, pid, status, exit, time, directory: dir, owner, job: job?.id })
    if (status !== 'running' && state.log?.id === id && prev?.status === 'running') state.log.done = false
  }
  async function resolve(ids: string[]) {
    const seen = new Set<string>()
    let todo = ids
    for (let depth = 0; depth < 32 && todo.length && valid(); depth++) {
      const batch = Array.from(new Set(todo)).filter((id) => !seen.has(id))
      todo = []
      await pool(batch, async (id) => {
        seen.add(id)
        let s = owners.get(id)
        if (!s || (expires.get(id) || 0) <= Date.now()) {
          try {
            const o = await get<Owner>(`/api/session/${api.EncodeUri(id)}`)
            if (!valid() || o.id !== id || !o.location?.directory) return
            s = { id, parentID: o.parentID, title: o.title, model: o.model, agent: o.agent, location: o.location }
            owners.set(id, s)
            expires.set(id, Date.now() + 30000)
          } catch {
            if (!s) return
          }
        }
        if (s.parentID) todo.push(s.parentID)
      })
    }
    return seen
  }
  async function refresh() {
    if (!valid() || fetching) return
    fetching = true
    let partial = false
    try {
      const [jobs, live] = await Promise.all([
        get<Job[]>(jobsPath).catch(() => {
          partial = true
          return []
        }),
        get<Record<string, unknown>>('/api/session/active').catch(() => {
          partial = true
          return {}
        }),
      ])
      if (!valid()) return
      const jobMap = new Map(
        jobs.filter((j) => j.kind === 'shell' && j.status === 'running').map((j) => [j.shellID, j]),
      )
      const ids = [...Object.keys(live), ...jobs.map((j) => j.sessionID)]
      const ancestors = await resolve(ids)
      const dirs = new Set([directory, ...eventDirs])
      eventDirs.clear()
      for (const id of ids) {
        const dir = owners.get(id)?.location.directory
        if (dir) dirs.add(dir)
        else partial = true
      }
      const before = Array.from(rows.values()).filter((r) => r.status === 'running' || r.uncertain)
      for (const r of before) dirs.add(r.directory)
      const found = new Set<string>()
      await pool(Array.from(dirs), async (dir) => {
        try {
          const list = await get<Info[]>('/api/shell', dir)
          for (const info of list) {
            put(info, dir, jobMap.get(info.id))
            found.add(info.id)
          }
        } catch {
          partial = true
        }
      })
      if (!valid()) return
      for (const job of jobMap.values()) {
        if (found.has(job.shellID)) continue
        const dir = owners.get(job.sessionID)?.location.directory
        if (!dir) {
          partial = true
          continue
        }
        found.add(job.shellID)
        put({ id: job.shellID, command: job.command, cwd: dir, time: job.time, status: 'running' }, dir, job)
      }
      await pool(
        before.filter((r) => !found.has(r.id)),
        async (row) => {
          try {
            const r = await api.RequestAsync<{ data: Info }>('GET', path(row.id), undefined, {
              server,
              directory: row.directory,
              timeout: 6,
            })
            if (!valid() || rows.get(row.id) !== row) return
            if (r.ok && r.json?.data) put(r.json.data, row.directory)
            else if (r.status === 404) rows.set(row.id, { ...row, status: 'unknown', uncertain: false })
            else throw new Error()
          } catch {
            partial = true
            if (rows.get(row.id) === row) rows.set(row.id, { ...row, status: 'unknown', uncertain: true })
          }
        },
      )
      if (!valid()) return
      const ended = Array.from(rows.values()).filter(
        (r) => r.status !== 'running' && !r.uncertain && r.id !== state.log?.id,
      )
      ended.sort((a, b) => b.time.started - a.time.started)
      for (const r of ended.slice(50)) rows.delete(r.id)
      const used = await resolve(
        Array.from(rows.values())
          .map((r) => r.owner || '')
          .filter(Boolean),
      )
      for (const id of owners.keys())
        if (!used.has(id) && !ancestors.has(id)) {
          owners.delete(id)
          expires.delete(id)
        }
      state.warning = partial ? 'Elenco parziale · riprovo automaticamente' : ''
    } catch {
      state.warning = 'Elenco non aggiornato · riprovo automaticamente'
    } finally {
      fetching = false
      state.loading = false
      if (valid()) redraw()
    }
  }
  function event(e: ServerEvent) {
    if (!valid() || e.serverId !== server) return
    if (e.directory) eventDirs.add(e.directory)
    if (e.type === 'shell.created' && e.directory && e.data?.info) put(e.data.info, e.directory)
    const old = rows.get(e.data?.id)
    if (old && e.type === 'shell.exited')
      put(
        { ...old, status: e.data.status, exit: e.data.exit, time: { ...old.time, completed: Date.now() } },
        old.directory,
      )
    if (old && e.type === 'shell.deleted' && old.status === 'running')
      rows.set(old.id, { ...old, status: 'unknown' })
    redraw()
  }
  function select(id: string) {
    state.log = id
      ? { id, text: '', cursor: 0, clipped: false, error: '', reading: false, done: false, version: 0 }
      : undefined
    redraw()
  }
  async function output() {
    const log = state.log,
      row = log && rows.get(log.id)
    if (!valid() || !row || !log || log.done || log.reading || (log.retry || 0) > Date.now()) return
    log.reading = true
    const ended = row.status !== 'running' && !row.uncertain
    try {
      const read = async (offset: number) => {
        const result = await api.RequestAsync<{ data: Page }>(
          'GET',
          `${path(row.id)}/output?cursor=${offset}&limit=32768`,
          undefined,
          { server, directory: row.directory, timeout: 6 },
        )
        if (result.status === 404) {
          log.done = true
          throw new Error('Output rimosso')
        }
        if (!result.ok || !result.json?.data) throw new Error('Output non disponibile')
        return result.json.data
      }
      let offset = log.cursor
      let p = await read(offset)
      if (!valid() || state.log !== log) return
      if (p.size < offset || p.size - offset > 65536) {
        offset = Math.max(0, p.size - 32768)
        p = await read(offset)
        if (!valid() || state.log !== log) return
        log.text = ''
        log.clipped = offset > 0
      }
      if (p.output || log.error || p.cursor !== log.cursor) {
        const text = log.text + p.output
        log.clipped = log.clipped || p.truncated || text.length > 65536
        log.text = text.slice(-65536)
        log.cursor = p.cursor
        log.error = ''
        log.version++
        redraw()
      }
      log.done = ended && p.cursor >= p.size
    } catch {
      if (valid() && state.log === log) {
        log.retry = Date.now() + 4000
        log.error = log.done ? 'Output rimosso' : 'Output non disponibile'
        redraw()
      }
    } finally {
      log.reading = false
    }
  }
  async function stop(row: Row) {
    if (!valid() || state.stopping || row.status !== 'running' || !api.CanWrite()) return
    state.stopping = row.id
    redraw()
    const current = () => valid() && rows.get(row.id)?.status === 'running' && api.CanWrite()
    const getJob = async () =>
      (await get<Job[]>(jobsPath)).find(
        (j) => j.kind === 'shell' && j.shellID === row.id && j.status === 'running',
      )
    try {
      const job = await getJob()
      if (!current()) {
        toast.Error('Arresto non inviato', 'Lo stato della shell è cambiato.')
        return
      }
      if ((row.job && row.job !== job?.id) || (job && row.owner && row.owner !== job.sessionID)) throw new Error()
      const ok = await dialog.ConfirmAsync({
        title: 'Interrompere questa shell?',
        destructive: true,
        confirmLabel: 'Interrompi',
        cancelLabel: 'Annulla',
        body: `${row.command.slice(0, 400)}\n${row.cwd}\n${row.id}${job ? '' : '\nLa rimozione elimina anche l’output conservato dal server.'}`,
      })
      if (!ok) return
      if (!current()) {
        toast.Error('Arresto non inviato', 'Lo stato della shell è cambiato.')
        return
      }
      const latest = await getJob()
      if (!current() || latest?.id !== job?.id || latest?.sessionID !== job?.sessionID) throw new Error()
      if (!job) {
        const info = await get<Info>(path(row.id), row.directory)
        if (
          !current() ||
          info.id !== row.id ||
          info.status !== 'running' ||
          info.time.started !== row.time.started ||
          info.command !== row.command
        )
          throw new Error()
      }
      const r = job
        ? await api.RequestAsync('POST', `/api/experimental/job/${api.EncodeUri(job.id)}/cancel`, undefined, {
            server,
            timeout: 8,
          })
        : await api.RequestAsync('DELETE', path(row.id), undefined, {
            server,
            directory: row.directory,
            timeout: 8,
          })
      if (!r.ok) throw new Error()
      if (!job && valid()) {
        rows.set(row.id, { ...row, status: 'killed', time: { ...row.time, completed: Date.now() } })
        if (state.log?.id === row.id) {
          state.log.done = true
          state.log.error = 'Output rimosso'
        }
      }
      toast.Info('Arresto richiesto')
      if (valid()) await refresh()
    } catch {
      toast.Error('Arresto non confermato', 'Aggiorna e verifica lo stato della shell.')
    } finally {
      state.stopping = ''
      if (valid()) redraw()
    }
  }
  return { state, refresh, output, select, stop, event }
}
