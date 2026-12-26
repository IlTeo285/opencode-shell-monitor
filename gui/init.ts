import plugin from '@opencode/plugin'
import ui from '@opencode/ui'
import monitor, { type Row } from './monitor'

function failed(r: Row) {
  return r.status === 'timeout' || (r.status === 'exited' && !!r.exit)
}
function duration(r: Row) {
  const end = r.status === 'running' ? Date.now() : r.time.completed
  if (!end) return '—'
  const seconds = Math.max(0, Math.floor((end - r.time.started) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

export default plugin.defineWindow((ctx) => {
  const layout = ctx.GetService('Layout'),
    sessions = ctx.GetService('Sessions'),
    api = ctx.GetService('Server')
  const tabs = ctx.GetService('Tabs'),
    system = ctx.GetService('System'),
    toast = ctx.GetService('Toast')
  const changed = ctx.CreateSignal(),
    redraw = () => changed.Fire()
  const i18n = ctx.GetService('I18n')
  const t = (key: string, args?: Record<string, number>) => i18n.T(key, args)
  const status = (r: Row) =>
    r.status === 'exited' ? (r.exit ? t('failed', { code: r.exit }) : t('finished')) : t(r.status)
  i18n.Changed.Connect(redraw)
  const filter = ctx.CreateEditor(),
    search = ctx.CreateEditor()
  filter.Changed.Connect(redraw)
  search.Changed.Connect(redraw)
  const folded = new Set<string>()
  const open = new Set<string>()
  const history = new Map<string, { rows: Row[]; query: string; scope: string; mode: string; filters: boolean }>()
  let paused: string | undefined, cached: { source: string; term: string; lines: string[] } | undefined
  let sessionId = ''
  let sort = 'new',
    filters = false,
    limit = 6
  let model: ReturnType<typeof monitor> | undefined,
    key = '',
    generation = 0,
    scope = 'all',
    mode = 'all'
  let follow = true,
    expanded = false,
    showCommand = false
  function clear(remember = false) {
    if (remember && model) {
      history.set(key, {
        rows: Array.from(model.state.rows.values()).slice(-100),
        query: filter.Text(),
        scope,
        mode,
        filters,
      })
      if (history.size > 4) history.delete(history.keys().next().value!)
    }
    paused = undefined
    cached = undefined
    sessionId = ''
    generation++
    key = ''
    model = undefined
    folded.clear()
    open.clear()
    scope = 'all'
    mode = 'all'
    limit = 6
    filters = false
    expanded = false
    showCommand = false
    follow = true
    filter.SetText('')
    search.SetText('')
    redraw()
  }
  function refresh() {
    const s = sessions.Routed()
    if (!s || layout.PanelState('shells', s.id) !== 'visible') {
      if (model) clear(true)
      return
    }
    const next = `${s.serverId}:${s.id}:${s.directory}`
    if (next !== key) {
      clear(true)
      key = next
      sessionId = s.id
      const version = generation
      model = monitor(ctx, s.serverId, s.directory, redraw, () => {
        const r = sessions.Routed()
        return (
          version === generation &&
          r?.serverId === s.serverId &&
          r.id === s.id &&
          r.directory === s.directory &&
          layout.PanelState('shells', s.id) === 'visible'
        )
      })
      const old = history.get(key)
      if (old) {
        history.delete(key)
        for (const row of old.rows) model.state.rows.set(row.id, row)
        scope = old.scope
        mode = old.mode
        filters = old.filters
        filter.SetText(old.query)
      }
    }
    task.spawn(model!.refresh)
  }
  function tick() {
    refresh()
    task.delay(2, tick)
  }
  function tail() {
    if (model?.state.log) task.spawn(model.output)
    task.delay(0.5, tail)
  }
  task.defer(tick)
  task.delay(0.5, tail)
  sessions.RoutedChanged.Connect(() => {
    clear(true)
    task.defer(refresh)
  })
  api.OnEvent('shell.').Connect((e) => model?.event(e))
  ctx.AddCommand({
    id: 'toggle',
    title: 'Shell Monitor',
    requiresSession: true,
    slash: { name: 'shells' },
    run: () => layout.TogglePanel('shells'),
  })
  ctx.AddPanel({
    id: 'shells',
    title: 'Shells',
    width: 540,
    launcher: true,
    onFocus: () => {
      task.defer(refresh)
    },
    onClose: (props) => {
      if (sessionId === props.sessionId) clear()
      for (const k of history.keys()) if (k.includes(`:${props.sessionId}:`)) history.delete(k)
    },
    render(view, props) {
      const session = sessions.Routed(),
        write = api.CanWrite(),
        m = model
      const q = filter.Text().trim().toLowerCase(),
        term = search.Text().trim().toLowerCase()
      const version = changed.Version()
      return view.Memo('shells', `${version}:${props.sessionId}:${props.width}:${props.height}:${write}`, () => {
        const weak = (text: string) =>
          ui.text(text, { color: 'text-weak', size: 12, mono: true, truncate: true, help: text })
        if (
          !m ||
          !session ||
          props.sessionId !== session.id ||
          key !== `${session.serverId}:${session.id}:${session.directory}`
        )
          return weak(t('loading'))
        const { rows, owners, log, stopping, warning, loading } = m.state
        const selected = log && rows.get(log.id)
        const compact = props.width < 400
        // Only branch headings are indented. Every card shares the same columns.
        const showAgent = props.width >= 410
        const showDuration = props.width >= 290
        const button = (
          label: string,
          icon: IconName | undefined,
          fn: () => void,
          disabled = false,
          pressed = false,
        ) =>
          ui.button({
            label,
            help: label,
            ...(icon ? { icon, w: 24, minW: 24, maxW: 24 } : { text: label }),
            h: 24,
            shrink: false,
            pressed,
            size: 'small',
            variant: icon === 'stop' ? 'danger' : 'ghost',
            disabled,
            onPress: view.Handler(() => {
              if (m === model) fn()
            }),
          })
        const all = Array.from(rows.values()).sort(
          (a, b) =>
            Number(b.status === 'running') - Number(a.status === 'running') ||
            (sort === 'old' ? 1 : -1) * (a.time.started - b.time.started),
        )
        const running = all.filter((r) => r.status === 'running').length
        const dirs = Array.from(new Set(all.map((r) => r.directory))).sort()
        const choose = (id: string) => {
          showCommand = false
          follow = true
          paused = undefined
          cached = undefined
          search.SetText('')
          if (!id) expanded = false
          m.select(id)
          if (id) task.spawn(m.output)
        }
        const nodes: UiNode[] = []
        const logOnly = expanded || props.height < 330
        const logHeight = logOnly
          ? props.height
          : Math.max(145, Math.floor(props.height * (filters ? 0.37 : 0.45)))
        if (!logOnly || !selected) {
          const errors = all.filter(failed).length
          const finishedCount = all.filter((r) => r.status !== 'running' && r.status !== 'unknown').length
          const summary = [
            t('activeCount', { count: running }),
            finishedCount && t('finishedCount', { count: finishedCount }),
            errors && t('errorCount', { count: errors }),
          ]
            .filter(Boolean)
            .join(' · ')
          const full = all.length > 0 && all.every((r) => open.has(r.id)) && !folded.size
          const hasFilter = !!q || scope !== 'all' || mode !== 'all'
          const controls = [
            button(
              t(filters ? 'filtersClose' : hasFilter ? 'filtersActive' : 'filters'),
              'sliders',
              () => {
                filters = !filters
                redraw()
              },
              false,
              filters || hasFilter,
            ),
            ui.select({
              key: 'order',
              label: t('order'),
              w: Math.min(118, Math.max(80, props.width - 90)),
              value: sort,
              options: [
                { value: 'new', label: t('newest') },
                { value: 'old', label: t('oldest') },
              ],
              onChange: view.Handler((e) => {
                sort = e.value || 'new'
                redraw()
              }),
            }),
            button(
              t(full ? 'collapseAll' : 'expandAll'),
              full ? 'review-collapse-lines' : 'review-expand-lines',
              () => {
                open.clear()
                folded.clear()
                limit = full ? 6 : all.length
                if (!full) for (const r of all) open.add(r.id)
                redraw()
              },
              !all.length,
            ),
          ]
          const narrow = props.width < 350
          nodes.push(
            ui.frame({ gap: 5, py: 5, border: 'border-weak', borderSides: [0, 0, 1, 0], w: 'full' }, [
              ui.row({ gap: 8, align: 'center', w: 'full' }, [
                ui.text('Shells', { mono: true, weight: 'semibold', size: 14, color: 'text-strong' }),
                ui.text(summary, {
                  size: 12,
                  mono: true,
                  color: 'text-weak',
                  grow: 1,
                  minW: 0,
                  truncate: true,
                  help: summary,
                }),
                ...(narrow ? [] : controls),
              ]),
              ...(narrow ? [ui.row({ w: 'full', align: 'center', gap: 4 }, controls)] : []),
            ]),
          )
          // Keep the filter toggle pinned. Fields scroll with the cards on short panels.
          const tree: UiNode[] = []
          const fields = props.height < 460 ? tree : nodes
          if (warning) fields.push(weak(t(warning)))
          if (filters)
            fields.push(
              ui.frame({ direction: props.width < 290 ? 'col' : 'row', gap: 6, w: 'full' }, [
                ui.select({
                  key: 'scope',
                  label: t('scope'),
                  ...(props.width < 290 ? { w: 'full' as const } : { grow: 1 }),
                  minW: 0,
                  value: scope,
                  options: [
                    { value: 'all', label: t('allSessions') },
                    { value: 'here', label: t('sessionTree') },
                    ...dirs.map((d) => ({ value: d, label: d })),
                  ],
                  onChange: view.Handler((e) => {
                    scope = e.value || 'all'
                    redraw()
                  }),
                }),
                ui.select({
                  key: 'status',
                  label: t('status'),
                  w: props.width < 290 ? 'full' : 128,
                  value: mode,
                  options: [
                    { value: 'all', label: t('allStates') },
                    { value: 'live', label: t('running') },
                    { value: 'past', label: t('past') },
                    { value: 'failed', label: t('errors') },
                  ],
                  onChange: view.Handler((e) => {
                    mode = e.value || 'all'
                    redraw()
                  }),
                }),
              ]),
              ui.row({ w: 'full', align: 'center' }, [
                ui.field({
                  key: 'filter',
                  grow: 1,
                  minW: 0,
                  editor: filter,
                  placeholder: t('search'),
                }),
                button(t('reset'), 'reset', () => {
                  scope = 'all'
                  mode = 'all'
                  filter.SetText('')
                  redraw()
                }),
                button(t('refresh'), 'refresh', refresh),
              ]),
            )
          type Branch = { children: Map<string, Branch>; shells: Row[] }
          const root: Branch = { children: new Map(), shells: [] }
          let finished = 0
          for (const r of all) {
            if (
              (mode === 'live' && r.status !== 'running') ||
              (mode === 'past' && (r.status === 'running' || r.status === 'unknown')) ||
              (mode === 'failed' && !failed(r))
            )
              continue
            const chain: string[] = []
            let id = r.owner
            while (id && chain.length < 32 && !chain.includes(id)) {
              chain.unshift(id)
              id = owners.get(id)?.parentID
            }
            if (scope === 'here' ? !chain.includes(session.id) : scope !== 'all' && r.directory !== scope) continue
            if (
              q &&
              ![
                r.command,
                r.cwd,
                r.directory,
                r.pid,
                ...chain.map((k) => `${owners.get(k)?.title} ${owners.get(k)?.agent}`),
              ]
                .join(' ')
                .toLowerCase()
                .includes(q)
            )
              continue
            if (r.status !== 'running' && ++finished > limit) continue
            let branch = root
            for (const k of chain.length ? chain : ['']) {
              if (!branch.children.has(k)) branch.children.set(k, { children: new Map(), shells: [] })
              branch = branch.children.get(k)!
            }
            branch.shells.push(r)
          }
          const prefix = tree.length
          function draw(branch: Branch, depth: number) {
            for (const [id, b] of branch.children) {
              const owner = owners.get(id),
                headingIndent = Math.min(Math.max(0, props.width - 225), Math.min(depth, 5) * (compact ? 8 : 13))
              const label = id ? owner?.title || id : t('unassigned')
              const navigate = () => {
                if (!tabs.Open({ server: session!.serverId, sessionId: id })) toast.Error(t('unavailable'))
              }
              tree.push(
                ui.row({ w: 'full', align: 'center', gap: 3, pl: headingIndent, py: 1 }, [
                  button(
                    t(folded.has(id) ? 'expandBranch' : 'collapseBranch'),
                    folded.has(id) ? 'chevron-right' : 'chevron-down',
                    () => {
                      if (folded.has(id)) folded.delete(id)
                      else folded.add(id)
                      redraw()
                    },
                  ),
                  ui.text(label, {
                    grow: 1,
                    minW: 0,
                    mono: true,
                    size: 12,
                    weight: 'semibold',
                    color: 'text-base',
                    truncate: true,
                    help: label,
                  }),
                  ...(id ? [button(t('openSession'), 'arrow-up-right', navigate)] : []),
                ]),
              )
              if (folded.has(id)) continue
              for (const r of b.shells) {
                const live = r.status === 'running',
                  long = live && Date.now() - r.time.started >= 300000
                const isOpen = open.has(r.id)
                const icon = failed(r) ? 'circle-x' : r.status === 'exited' ? 'circle-check' : 'circle-ban-sign'
                const toggle = () => {
                  if (model !== m) return
                  if (isOpen) open.delete(r.id)
                  else open.add(r.id)
                  redraw()
                }
                const agent = owner?.agent || (id ? t('agent') : 'shell')
                const elapsed = duration(r)
                const location = `${status(r)} · ${r.cwd}`
                tree.push(
                  ui.frame(
                    {
                      key: r.id,
                      w: 'full',
                      pr: 5,
                      radius: 8,
                      clip: true,
                      border: 'border-weak',
                      fill: r.id === selected?.id ? 'surface-selected' : 'surface-1',
                    },
                    [
                      ui.row({ w: 'full', align: 'center' }, [
                        ui.frame(
                          {
                            grow: 1,
                            minW: 0,
                            direction: 'row',
                            align: 'start',
                            hover: 'surface-hover',
                            gap: compact ? 4 : 7,
                            px: compact ? 5 : 9,
                            py: 8,
                            cursor: 'pointer',
                            label: t('details'),
                            onPress: view.Handler(toggle),
                          },
                          [
                            ui.icon(isOpen ? 'chevron-down' : 'chevron-right', { size: 14, color: 'icon-base' }),
                            live
                              ? ui.text('◉', {
                                  w: 14,
                                  textAlign: 'center',
                                  size: 13,
                                  color: long ? 'status-warning' : 'status-info',
                                })
                              : ui.icon(icon, {
                                  size: 14,
                                  color: failed(r)
                                    ? 'status-danger'
                                    : r.status === 'exited'
                                      ? 'status-success'
                                      : 'text-weak',
                                }),
                            ui.col({ grow: 1, minW: 0, gap: 4 }, [
                              ui.row({ w: 'full', gap: 6, align: 'center' }, [
                                ui.text(r.command.replace(/\s+/g, ' ').slice(0, 160), {
                                  grow: 1,
                                  minW: 0,
                                  mono: true,
                                  weight: 'semibold',
                                  size: 13,
                                  truncate: true,
                                }),
                                ...(showAgent
                                  ? [
                                      ui.frame(
                                        {
                                          border: 'border-base',
                                          radius: 3,
                                          px: 4,
                                          fill: 'surface-2',
                                          w: 86,
                                          shrink: false,
                                          clip: true,
                                        },
                                        [
                                          ui.text(agent, {
                                            w: 'full',
                                            textAlign: 'center',
                                            mono: true,
                                            size: 12,
                                            color: 'text-strong',
                                            truncate: true,
                                            help: agent,
                                          }),
                                        ],
                                      ),
                                    ]
                                  : []),
                                ...(showDuration
                                  ? [
                                      ui.text(elapsed, {
                                        w: 72,
                                        shrink: false,
                                        textAlign: 'end',
                                        mono: true,
                                        tabular: true,
                                        size: 12,
                                        color: 'text-base',
                                        truncate: true,
                                        help: elapsed,
                                      }),
                                    ]
                                  : []),
                              ]),
                              ui.text(
                                `${showDuration ? i18n.Date(r.time.started, 'monthDayTime') : elapsed}  ·  PID ${r.pid ?? '—'}`,
                                {
                                  size: 11,
                                  color: 'text-base',
                                  mono: true,
                                  truncate: true,
                                },
                              ),
                              ui.text(location, {
                                color: 'text-base',
                                size: 12,
                                mono: true,
                                truncate: true,
                                help: location,
                              }),
                            ]),
                          ],
                        ),
                        ui.col({ w: 24, minW: 24, shrink: false, gap: 4, align: 'center' }, [
                          button('Log', 'terminal', () => choose(r.id), false, selected?.id === r.id),
                          ...(live
                            ? [
                                button(
                                  t('stop'),
                                  'stop',
                                  () => {
                                    task.spawn(() => m!.stop(r))
                                  },
                                  !write || !!stopping,
                                ),
                              ]
                            : []),
                        ]),
                      ]),
                      ...(isOpen
                        ? [
                            ui.col({ px: 12, pb: 10, gap: 5 }, [
                              weak(`${agent} · ${owner?.model?.id || t('noModel')} · ${r.id}`),
                              ui.col({ maxH: 120, scrollY: true }, [
                                ui.text(r.command, { mono: true, wrap: true, selectable: true, size: 12 }),
                              ]),
                            ]),
                          ]
                        : []),
                    ],
                  ),
                )
              }
              draw(b, depth + 1)
            }
          }
          draw(root, 0)
          if (finished > limit)
            tree.push(
              ui.button({
                text: t('more', { count: finished - limit }),
                variant: 'outline',
                size: 'small',
                w: 'full',
                onPress: view.Handler(() => {
                  limit = finished
                  redraw()
                }),
              }),
            )
          if (tree.length === prefix) tree.push(weak(t(loading ? 'loading' : all.length ? 'noMatches' : 'empty')))
          nodes.push(
            ui.col(
              {
                key: fields === tree && filters ? 'shell-list-filters' : 'shell-list',
                w: 'full',
                grow: 1,
                minH: 0,
                scrollY: true,
                clip: true,
                gap: 7,
              },
              tree,
            ),
          )
        }
        if (log && selected) {
          const source = paused ?? log.text
          if (!cached || cached.source !== source || cached.term !== term) {
            const clean = source.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n?/g, '\n')
            cached = {
              source,
              term,
              lines: clean ? clean.split('\n').filter((l) => !term || l.toLowerCase().includes(term)) : [],
            }
          }
          const lines = cached.lines
          const info = !follow
            ? t('paused')
            : (log.error && t(log.error)) ||
              (log.done
                ? t('end')
                : log.reading && !source
                  ? t('reading')
                  : selected.status === 'running'
                    ? 'LIVE'
                    : 'Output')
          nodes.push(
            ui.col(
              {
                w: 'full',
                ...(logOnly ? { grow: 1, minH: 0 } : { h: logHeight }),
                clip: true,
                gap: 5,
              },
              [
                ui.row({ w: 'full', align: 'center', gap: 3 }, [
                  ui.text(`${info} · ${lines.length}${log.clipped ? ' · ' + t('tail') : ''}`, {
                    grow: 1,
                    minW: 0,
                    size: 11,
                    truncate: true,
                    help: info,
                  }),
                  button(t(follow ? 'pause' : 'follow'), undefined, () => {
                    paused = follow ? log.text : undefined
                    follow = !follow
                    redraw()
                  }),
                  button(
                    t('copy'),
                    'copy',
                    () => {
                      system.CopyText(lines.join('\n'))
                      toast.Info(t('copied'))
                    },
                    !lines.length,
                  ),
                  button(
                    t(expanded ? 'shrink' : 'expand'),
                    expanded ? 'collapse' : 'expand',
                    () => {
                      expanded = !expanded
                      redraw()
                    },
                    logOnly && !expanded,
                  ),
                  button(t('closeLog'), 'close', () => choose('')),
                ]),
                ui.row({ gap: 6, w: 'full', align: 'center' }, [
                  button(t(showCommand ? 'hideCommand' : 'showCommand'), 'code', () => {
                    showCommand = !showCommand
                    redraw()
                  }),
                  ui.text(`${status(selected)} · ${selected.cwd}`, {
                    grow: 1,
                    minW: 0,
                    truncate: true,
                    mono: true,
                    size: 12,
                    color: 'text-weak',
                    help: selected.cwd,
                  }),
                ]),
                ...(showCommand
                  ? [
                      ui.col(
                        {
                          maxH: Math.min(90, Math.max(22, logHeight - 158)),
                          scrollY: true,
                          clip: true,
                        },
                        [ui.text(selected.command, { mono: true, wrap: true, selectable: true, size: 12 })],
                      ),
                    ]
                  : []),
                ui.field({ key: 'find', w: 'full', editor: search, placeholder: t('filterOutput') }),
                ...(lines.length
                  ? [
                      ui.virtualList({
                        key: `output-${log.id}`,
                        w: 'full',
                        grow: 1,
                        minH: 0,
                        count: lines.length,
                        estimatedRowHeight: 17,
                        version: `${log.id}:${log.version}:${term}:${expanded}`,
                        scrollToIndex: follow ? lines.length - 1 : undefined,
                        renderRow: (i) =>
                          ui.text(lines[i] || ' ', {
                            mono: true,
                            selectable: true,
                            size: 12,
                            wrap: true,
                            color: /\b(error|failed|fatal|errore)\b/i.test(lines[i])
                              ? 'status-danger'
                              : 'text-base',
                          }),
                      }),
                    ]
                  : [weak(t(log.error || (source ? 'noMatches' : 'noOutput')))]),
              ],
            ),
          )
        }
        return ui.col({ w: 'full', h: 'full', pad: compact ? 6 : 10, gap: 6, clip: true }, nodes)
      })
    },
  })
})
