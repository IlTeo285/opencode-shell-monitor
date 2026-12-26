import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const compile = (name) =>
  ts.transpileModule(readFileSync(`gui/${name}.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText
const core = compile('monitor'),
  gui = compile('init')
const run = (code, env = {}) => {
  const exports = {}
  runInNewContext(code, { exports, ...env })
  return exports.default
}
const monitor = run(core)
const ok = (data) => ({ ok: true, status: 200, json: { data } })
const info = (id = 'sh_one', owner = 'ses_child') => ({
  id,
  status: 'running',
  command: 'npm test',
  time: { started: 1 },
  pid: 123,
  cwd: '/a',
  metadata: { sessionID: owner },
})
const job = {
  id: 'job1',
  kind: 'shell',
  status: 'running',
  sessionID: 'ses_child',
  shellID: 'sh_one',
  time: { started: 1 },
  command: 'npm test',
}

const catalogs = Object.fromEntries(
  ['it', 'en'].map((lang) => [lang, JSON.parse(readFileSync(`gui/locales/${lang}.json`, 'utf8'))]),
)
test('English and Italian catalogs expose matching keys and placeholders', () => {
  assert.deepEqual(Object.keys(catalogs.it).sort(), Object.keys(catalogs.en).sort())
  for (const [key, text] of Object.entries(catalogs.en)) {
    assert.ok(catalogs.it[key].trim() && text.trim())
    assert.deepEqual(catalogs.it[key].match(/{{\w+}}/g), text.match(/{{\w+}}/g), key)
  }
})
function setup() {
  const h = {
    lang: 'it',
    valid: true,
    canWrite: true,
    confirm: true,
    jobs: [],
    list: [info()],
    calls: [],
    errors: [],
    prompts: [],
    editors: [],
    pending: [],
    timers: {},
  }
  h.request = (method, path, opts) => {
    if (method !== 'GET') return { ok: true, status: 204 }
    if (path.includes('/job?')) return ok(h.jobs)
    if (path === '/api/session/active') return ok({ ses_child: { type: 'running' } })
    if (path.startsWith('/api/session/')) {
      const id = path.split('/').pop()
      return ok({
        id,
        parentID: id === 'ses_child' ? 'ses_main' : undefined,
        location: { directory: '/a' },
        title: id === 'ses_main' ? 'Parent' : 'Child',
        agent: 'build',
        model: { id: 'local' },
      })
    }
    if (path === '/api/shell') return ok(opts.directory === '/a' ? h.list : [])
    if (path.includes('output?'))
      return ok({ output: 'stdout\nerror: detail', cursor: 20, size: 20, truncated: false })
    if (path === '/api/shell/sh_one') return ok(h.detail || info())
    throw new Error(path)
  }
  const services = {
    I18n: {
      Changed: { Connect: (fn) => (h.languageChanged = fn) },
      Date: () => '12:34',
      T(key, args = {}) {
        const catalog = catalogs[h.lang] || catalogs.en
        const message = catalog[`${key}.${args.count === 1 ? 'one' : 'other'}`] ?? catalog[key]
        assert.ok(message, `Missing translation: ${key}`)
        return message.replace(/{{(\w+)}}/g, (_, name) => args[name])
      },
    },
    Server: {
      EncodeUri: encodeURIComponent,
      CanWrite: () => h.canWrite,
      OnEvent: () => ({ Connect: (fn) => (h.event = fn) }),
      RequestAsync: (method, path, body, opts) => {
        h.calls.push({ method, path, ...opts })
        return h.request(method, path, opts)
      },
    },
    Dialog: {
      ConfirmAsync: async (spec) => {
        h.prompts.push(spec)
        return typeof h.confirm === 'function' ? h.confirm() : h.confirm
      },
    },
    Toast: { Info() {}, Error: (msg) => h.errors.push(msg) },
    System: { CopyText: (text) => (h.copy = text) },
    Sessions: {
      Routed: () => ({ id: 'ses_main', directory: '/a', serverId: 'local' }),
      RoutedChanged: { Connect: (fn) => (h.change = fn) },
    },
    Layout: { PanelState: () => (h.valid ? 'visible' : 'closed'), TogglePanel: (id) => (h.open = id) },
    Tabs: { Open: (spec) => (h.tab = spec.sessionId) },
  }
  h.ctx = {
    GetService: (k) => services[k],
    CreateSignal: () => ({ Fire: () => h.version++, Version: () => h.version }),
    AddPanel: (p) => (h.panel = p),
    AddCommand: (c) => (h.command = c),
    CreateEditor: () => {
      let value = '',
        fn = () => {}
      const editor = {
        Text: () => value,
        SetText: (t) => {
          value = t
          fn()
        },
        Changed: { Connect: (f) => (fn = f) },
      }
      h.editors.push(editor)
      return editor
    },
  }
  h.version = 0
  h.m = monitor(
    h.ctx,
    'local',
    '/a',
    () => h.version++,
    () => h.valid,
  )
  h.writes = () => h.calls.filter((c) => c.method !== 'GET')
  h.stop = () => h.m.stop(h.m.state.rows.get('sh_one'))
  return h
}

test('sessione attiva e antenati, shell con PID, job deduplicato e server esplicito', async () => {
  const h = setup()
  h.jobs = [job]
  await h.m.refresh()
  const { rows, owners } = h.m.state
  assert.equal(rows.size, 1)
  assert.equal(rows.get('sh_one').pid, 123)
  assert.equal(owners.get('ses_child').parentID, 'ses_main')
  assert.equal(owners.get('ses_main').title, 'Parent')
  assert.ok(h.calls.every((c) => c.server === 'local' && c.timeout > 0))
  assert.equal(h.writes().length, 0)
})
test('job di un’altra directory e shell senza proprietario', async () => {
  const h = setup(),
    base = h.request
  h.jobs = [{ ...job, sessionID: 'ses_remote', shellID: 'sh_two' }]
  h.list = [info('sh_no', null)]
  h.request = (method, p, o) =>
    p.endsWith('ses_remote') ? ok({ id: 'ses_remote', location: { directory: '/b' } }) : base(method, p, o)
  await h.m.refresh()
  assert.equal(h.m.state.rows.get('sh_two').directory, '/b')
  assert.equal(h.m.state.rows.get('sh_no').owner, undefined)
  assert.ok(h.calls.some((c) => c.path === '/api/shell' && c.directory === '/b'))
})
test('output letto per cursore in byte, fine ed exit code', async () => {
  const h = setup(),
    base = h.request
  await h.m.refresh()
  h.m.select('sh_one')
  h.request = (m, p, o) =>
    p.includes('cursor=0&')
      ? ok({ cursor: 3, size: 3, output: '€' })
      : p.includes('cursor=3&')
        ? ok({ cursor: 4, size: 4, output: '!' })
        : base(m, p, o)
  await h.m.output()
  h.list = []
  h.detail = { ...info(), status: 'exited', exit: 2 }
  await h.m.refresh()
  await h.m.output()
  assert.equal(h.m.state.log.text, '€!')
  assert.equal(h.m.state.log.done, true)
  assert.equal(h.m.state.rows.get('sh_one').exit, 2)
})
test('output lento non si sovrappone e non invade una seconda selezione', async () => {
  const h = setup()
  h.list.push(info('sh_two'))
  await h.m.refresh()
  h.m.select('sh_one')
  const delayed = Promise.withResolvers()
  h.request = () => delayed.promise
  const read = h.m.output()
  await h.m.output()
  h.m.select('sh_two')
  delayed.resolve(ok({ output: 'stale', cursor: 5, size: 5 }))
  await read
  assert.equal(h.m.state.log.text, '')
  assert.equal(h.calls.filter((c) => c.path.includes('/output')).length, 1)
})
test('output voluminoso: passa alla coda e segnala il taglio', async () => {
  const h = setup()
  await h.m.refresh()
  h.m.select('sh_one')
  h.request = (_, p) => ok({ size: 99999, cursor: 99999, output: p.includes('cursor=67231') ? 'tail' : 'head' })
  await h.m.output()
  assert.equal(h.m.state.log.text, 'tail')
  assert.equal(h.m.state.log.clipped, true)
})
test('nessuna scrittura dopo annullamento, cambio sessione o sola lettura', async () => {
  const h = setup()
  await h.m.refresh()
  h.confirm = false
  await h.stop()
  assert.equal(h.prompts.length, 1)
  assert.match(h.prompts[0].body, /elimina/)
  h.canWrite = false
  await h.stop()
  assert.equal(h.prompts.length, 1)
  h.canWrite = true
  h.confirm = () => {
    h.valid = false
    return true
  }
  await h.stop()
  assert.equal(h.writes().length, 0)
  assert.equal(h.errors.length, 1)
})
test('cancellazione job dopo conferma senza DELETE', async () => {
  const h = setup()
  h.jobs = [job]
  await h.m.refresh()
  await h.stop()
  assert.equal(h.prompts[0].destructive, true)
  assert.deepEqual(
    h.writes().map((c) => [c.method, c.path]),
    [['POST', '/api/experimental/job/job1/cancel']],
  )
})
test('shell in primo piano: DELETE solo dopo controllo identità e avviso esplicito', async () => {
  const h = setup()
  await h.m.refresh()
  h.detail = { ...info(), time: { started: 50 } }
  await h.stop()
  assert.equal(h.writes().length, 0)
  h.detail = info()
  await h.stop()
  assert.deepEqual(
    h.writes().map((c) => [c.method, c.path, c.directory]),
    [['DELETE', '/api/shell/sh_one', '/a']],
  )
})
test('nessun ripiego distruttivo se il job sparisce o il servizio è offline', async () => {
  const h = setup()
  h.jobs = [job]
  await h.m.refresh()
  h.confirm = () => {
    h.jobs = []
    return true
  }
  await h.stop()
  h.request = () => ({ ok: false, status: 503 })
  await h.stop()
  assert.equal(h.writes().length, 0)
  assert.equal(h.errors.length, 2)
})
test('nessun DELETE se il job noto sparisce prima del dialogo', async () => {
  const h = setup()
  h.jobs = [job]
  await h.m.refresh()
  h.jobs = []
  await h.stop()
  assert.equal(h.writes().length, 0)
  assert.equal(h.prompts.length, 0)
  assert.equal(h.errors.length, 1)
})
test('stop annullato se l’identità del job cambia durante la conferma', async () => {
  const h = setup()
  h.jobs = [job]
  await h.m.refresh()
  h.confirm = () => {
    h.jobs = [{ ...job, id: 'job2' }]
    return true
  }
  await h.stop()
  assert.equal(h.writes().length, 0)
  assert.equal(h.errors.length, 1)
})
test('eventi: ignora altri server e conserva il termine di una shell breve', async () => {
  const h = setup(),
    event = { serverId: 'local', directory: '/a', type: 'shell.created', data: { info: info() } }
  h.m.event({ ...event, serverId: 'remote' })
  assert.equal(h.m.state.rows.size, 0)
  h.m.event(event)
  h.m.event({ ...event, type: 'shell.exited', data: { id: 'sh_one', status: 'exited', exit: 0 } })
  await h.m.refresh()
  assert.equal(h.m.state.rows.get('sh_one').status, 'exited')
})
test('pannello: /shells, albero, filtro, copia, apertura sessione e stop polling alla chiusura', async () => {
  const h = setup(),
    ui = Object.fromEntries(
      ['col', 'row', 'frame', 'text', 'field', 'button', 'select', 'badge', 'icon', 'virtualList'].map((k) => [
        k,
        (...args) => args,
      ]),
    )
  const spawn = (fn) => h.pending.push(Promise.resolve().then(fn))
  const flush = async () => {
    while (h.pending.length) await h.pending.shift()
  }
  run(gui, {
    require: (k) => ({
      default: k === '@opencode/ui' ? ui : k === './monitor' ? monitor : { defineWindow: (f) => f },
    }),
    task: { spawn, defer: spawn, delay: (s, f) => (h.timers[s] = f) },
  })(h.ctx)
  h.command.run()
  assert.equal(h.command.slash.name, 'shells')
  assert.equal(h.open, 'shells')
  await flush()
  const draw = (width = 460, height = 650) =>
    h.panel
      .render({ Handler: (f) => f, Memo: (_, v, f) => f() }, { height, width, sessionId: 'ses_main' })
      .flat(Infinity)
  const press = (t) =>
    draw()
      .find((i) => i.text === t || i.label === t)
      .onPress()
  assert.match(JSON.stringify(draw()), /Parent.*Child.*npm test/)
  press('Apri sessione')
  assert.equal(h.tab, 'ses_main')
  press('Espandi tutto')
  assert.match(JSON.stringify(draw()), /Riduci tutto/)
  press('Riduci tutto')
  press('Riduci ramo')
  assert.doesNotMatch(JSON.stringify(draw()), /npm test/)
  press('Espandi ramo')
  press('Log')
  await flush()
  draw(260, 400)
    .find((node) => node.label === 'Filtri')
    .onPress()
  for (const height of [330, 400, 424, 425, 460]) {
    const panel = draw(260, height)
    assert.ok(panel.some((node) => node.label === 'Chiudi filtri'))
    assert.ok(panel.some((node) => node.key === 'filter'))
    assert.ok(panel.some((node) => node.label === 'Chiudi log'))
  }
  for (const width of [240, 320, 425, 540]) {
    const controls = draw(width).filter((node) => node.icon && node.onPress)
    for (const label of [
      'Interrompi',
      'Log',
      'Copia',
      'Chiudi log',
      'Apri sessione',
      'Aggiorna',
      'Chiudi filtri',
    ]) {
      const control = controls.find((item) => item.label === label)
      assert.equal(control.help, label)
      assert.equal(control.w, 24)
      assert.equal(control.h, 24)
      assert.equal(control.text, undefined)
    }
  }
  assert.ok(!draw(260, 310).some((item) => item.label === 'Interrompi'))
  assert.ok(draw(260, 310).some((item) => item.label === 'Chiudi log'))
  press('Chiudi filtri')
  h.editors[1].SetText('error')
  press('Copia')
  assert.equal(h.copy, 'error: detail')
  press('Pausa')
  const normal = h.request
  h.request = (method, p, o) =>
    p.includes('/output') ? ok({ output: 'error: nuovo', cursor: 32, size: 32 }) : normal(method, p, o)
  h.timers[0.5]()
  await flush()
  press('Copia')
  assert.equal(h.copy, 'error: detail')
  press('Segui')
  press('Copia')
  assert.match(h.copy, /nuovo/)
  h.event({ serverId: 'local', type: 'shell.exited', data: { id: 'sh_one', status: 'exited', exit: 1 } })
  h.valid = false
  h.timers[2]()
  await flush()
  h.valid = true
  h.list = []
  h.timers[2]()
  await flush()
  assert.match(JSON.stringify(draw()), /Errore 1/)
  // The parent and child share card columns even exactly at the responsive breakpoints.
  h.list = [info('sh_parent', 'ses_main')]
  h.timers[2]()
  await flush()
  for (const width of [260, 289, 290, 409, 410, 540]) {
    const panel = draw(width)
    const cards = panel.filter((node) => node.key?.startsWith('sh_'))
    assert.equal(cards.length, 2)
    assert.ok(cards.every((card) => card.w === 'full' && !card.pl))
    assert.equal(panel.filter((node) => node.w === 86 && node.shrink === false).length, width >= 410 ? 2 : 0)
    assert.equal(panel.filter((node) => node.tabular && node.w === 72).length, width >= 290 ? 2 : 0)
    assert.equal(panel.filter((node) => node.pl > 0).length, 1, 'only the child heading is indented')
  }
  const before = h.version
  h.lang = 'en'
  h.languageChanged()
  assert.ok(h.version > before)
  assert.match(JSON.stringify(draw()), /1 finished.*1 error.*Error 1/)
  press('Log')
  await flush()
  assert.ok(draw().some((node) => node.label === 'Close log'))
  h.valid = false
  h.panel.onClose({ sessionId: 'ses_main' })
  const n = h.calls.length
  h.timers[2]()
  h.timers[0.5]()
  await flush()
  assert.equal(h.calls.length, n)
})

test('English confirmation warns about output deletion and preserves the command', async () => {
  const h = setup()
  h.lang = 'en'
  h.confirm = false
  await h.m.refresh()
  await h.stop()
  assert.equal(h.prompts[0].title, 'Stop this shell?')
  assert.match(h.prompts[0].body, /npm test[\s\S]*deletes the output/)
  assert.equal(h.writes().length, 0)
})
test('dopo 404 ferma la lettura del log e conserva la parte già letta', async () => {
  const h = setup()
  await h.m.refresh()
  h.m.select('sh_one')
  await h.m.output()
  h.request = () => ({ ok: false, status: 404 })
  await h.m.output()
  const count = h.calls.length
  await h.m.output()
  assert.equal(h.calls.length, count)
  assert.equal(h.m.state.log.done, true)
  assert.match(h.m.state.log.text, /stdout/)
})

test('mantiene in cache il padre inattivo senza shell', async () => {
  const h = setup()
  h.list = []
  await h.m.refresh()
  await h.m.refresh()
  assert.equal(h.calls.filter((c) => c.path === '/api/session/ses_main').length, 1)
})
