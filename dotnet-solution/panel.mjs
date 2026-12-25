#!/usr/bin/env node
// The .NET solution panel, with each thing where Visual Studio has it: the Solution Explorer at
// the side, the menus and what starts in the header, the errors and the output under the code and,
// over it, NuGet and the forms. Each message is one line of JSON. A Pr00fview that has no header or
// nothing under the code gets the same at the side and over it.
import { posix, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { kinds, source, typeName, write } from './code.mjs'
import { additions, explorer } from './explorer.mjs'
import { findMono } from './framework.mjs'
import { flows, obstacle, visualStudio } from './flows.mjs'
import { foundPackages, problems, secretNames, templates } from './output.mjs'
import { kill, start } from './runner.mjs'
import { find, openable, owner, project, solution } from './solution.mjs'

const windows = process.platform === 'win32'
const KEPT = 100_000
const MOST_ITEMS = 2_000
const MOST_ERRORS = 500
/** Lines at the end of a long output that are shown first. */
const LAST = 6
const RUNTIMES = ['win-x64', 'win-arm64', 'linux-x64', 'linux-arm64', 'linux-musl-x64', 'osx-x64', 'osx-arm64']

const state = {
  workspace: process.cwd(),
  spanish: false,
  /** Every solution and project found, those offered to open, and the one that is. */
  all: [],
  offered: [],
  open: '',
  projects: [],
  folders: new Map(),
  configurations: ['Debug', 'Release'],
  configuration: 'Debug',
  /** The project that starts, how, and the one selected in the tree. */
  startup: '',
  profile: '',
  watch: false,
  selected: '',
  /** The item chosen in the tree, and those closed or opened by the user. */
  focus: '',
  shut: new Set(),
  spread: new Set(),
  nodes: new Map(),
  /** What this Pr00fview can do beyond the first protocol. */
  features: new Set(),
  /** What runs or ran last. */
  job: null,
  errors: [],
  /** The tab over the code; empty while it is closed. */
  tab: '',
  /** What is under the code: `errors`, `output` or nothing. */
  below: '',
  found: null,
  health: null,
  secrets: null,
  templates: null,
  template: '',
  language: '',
  kind: 'class',
  single: false,
  own: false,
  /** Changes when the fields of a form have to start empty. */
  form: 0,
  /** The folder that the form of a file starts with. */
  place: '',
  turns: 0,
}
const revision = { side: 0, main: 0, header: 0, bottom: 0 }
/** What each place shows, to send only what changes: it would come over what the user went to. */
const sent = {}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const tr = (es, en) => (state.spanish ? es : en)
const notice = (text) => send({ type: 'notice', text })
const text = (words, tone = 'normal') => ({ kind: 'text', text: words, tone })
const busy = () => Boolean(state.job?.running)
const button = (id, label, more = {}) => ({ kind: 'button', id, label, enabled: !busy(), ...more })
const select = (id, label, options, value) => ({
  kind: 'select',
  id,
  label,
  options: options.map((one) => (typeof one === 'string' ? { value: one, label: one } : one)),
  value,
})
const byPath = (path) => state.projects.find((one) => one.path === path)
const selected = () => byPath(state.selected)
const isSolution = () => /\.slnx?$/i.test(state.open)

/** Draws a place. `same` is for what changes nothing that an event could refer to: a press on
 * its way when the output grows still counts. */
function render(place, view, same = false) {
  const now = JSON.stringify(view)
  if (state.features.size && sent[place] === now) return
  sent[place] = now
  if (!same) revision[place] += 1
  send({ type: 'render', place, revision: revision[place], ...view })
}

/** Leaves a place empty. */
function clear(place) {
  if (sent[place] === undefined) return
  delete sent[place]
  send({ type: 'render', place })
}

function draw() {
  side()
  header()
  main()
  bottom()
}

/** Shows `tab` where the errors and the output go. */
function showBelow(tab) {
  if (state.features.has('bottom')) state.below = tab
  else state.tab = tab
}
const belowShows = (tab) => (state.features.has('bottom') ? state.below : state.tab) === tab

// ---- The side ----

function status() {
  const { job } = state
  if (!job) return []
  if (job.running) return [text(`${job.title}…`, 'muted')]
  if (job.stopped) return [text(`${job.title}: ${tr('detenido', 'stopped')}`, 'muted')]
  if (job.failed) return [text(`${job.title}: ${tr('falló', 'failed')}`, 'bad')]
  return [text(`${job.title}: ${tr('terminó bien', 'succeeded')}`, 'good')]
}

// Said before it is pressed: nothing failed, a tool is missing.
function obstacles() {
  const mono = windows || findMono()
  return (one, what) => (windows || !one ? '' : obstacle(one, mono, tr, what))
}

function side() {
  const title = tr('Explorador de soluciones', 'Solution Explorer')
  const actions = [
    { id: 'tab-new', label: tr('Proyecto nuevo', 'New project'), icon: 'add' },
  ]
  if (!state.all.length) {
    const blocks = [
      text(tr('No hay soluciones ni proyectos de .NET acá.', 'No .NET solutions or projects here.'), 'muted'),
      { kind: 'button', id: 'start-new', label: tr('Crear un proyecto', 'Create a project'), primary: true },
    ]
    return render('side', { title, actions, blocks: [{ kind: 'center', blocks }] })
  }
  const missing = obstacles()
  const blocks = state.offered.length > 1 ? [select('solution', '', state.offered, state.open)] : []
  if (!state.features.has('header')) blocks.push(...controls(missing))
  const { items, menus, nodes } = explorer({
    root: state.workspace,
    title: isSolution() ? state.open : '',
    projects: state.projects,
    folders: state.folders,
    startup: state.startup,
    focus: state.focus,
    shut: state.shut,
    spread: state.spread,
    busy: busy(),
    files: state.features.has('open'),
    missing,
    tr,
  })
  state.nodes = nodes
  blocks.push({ kind: 'list', id: 'tree', items, menus })
  render('side', { title, actions, blocks })
}

/** What the header has, for a Pr00fview without one. */
function controls(missing) {
  const starts = state.projects.filter(({ runs }) => runs)
  const startup = byPath(state.startup)
  const tested = state.projects.filter(({ tests }) => tests)
  const untested = tested.length && tested.every((one) => missing(one, 'test')) ? missing(tested[0], 'test') : ''
  const unstarted = missing(startup)
  const row = (layout, blocks) => ({ kind: 'row', layout, blocks })
  // What runs takes the place of what would start: only one thing goes at a time.
  const first = busy()
    ? { kind: 'button', id: 'stop', label: tr('Detener', 'Stop'), icon: 'close', primary: true }
    : button('run', tr('Ejecutar', 'Run'), { icon: 'play', primary: !unstarted, ...(unstarted && { enabled: false }) })
  const blocks = [
    row('fill', [
      ...(startup || busy() ? [first] : []),
      button('build', tr('Compilar', 'Build'), { primary: (!startup || Boolean(unstarted)) && !busy() }),
      button('test', tr('Probar', 'Test'), untested ? { enabled: false } : {}),
    ]),
    row('quiet', [
      button('rebuild', tr('Recompilar', 'Rebuild')),
      button('clean', tr('Limpiar', 'Clean')),
      button('restore', tr('Restaurar', 'Restore')),
    ]),
  ]
  if (unstarted || untested) blocks.push(text(unstarted || untested, 'muted'))
  if (state.job) {
    blocks.push(
      row('quiet', [
        ...status(),
        // One of them, so that it all fits in a line: the other is a tab beside it.
        state.errors.length
          ? { kind: 'button', id: 'tab-errors', label: counted() }
          : { kind: 'button', id: 'tab-output', label: tr('Salida', 'Output') },
      ]),
    )
  }
  const settings = [select('configuration', tr('Configuración', 'Configuration'), state.configurations, state.configuration)]
  if (starts.length) settings.push(select('startup', tr('Proyecto de inicio', 'Startup project'), starting(starts), state.startup))
  if (startup?.profiles.length > 1) {
    settings.push(select('profile', tr('Perfil de inicio', 'Launch profile'), startup.profiles, state.profile))
  }
  if (startup && !startup.classic) {
    settings.push({ kind: 'toggle', id: 'watch', label: tr('Recarga en caliente', 'Hot reload'), on: state.watch })
  }
  return [...blocks, row('fields', settings)]
}

const starting = (starts) => starts.map(({ path, name }) => ({ value: path, label: name }))

// ---- The header ----

/** The menus of Visual Studio that Pr00fview does not have, and what starts and how. */
function header() {
  if (!state.features.has('header')) return
  if (!state.all.length) return clear('header')
  const missing = obstacles()
  const one = selected()
  const entry = (id, label, more = {}) => ({ id, label, enabled: !busy(), ...more })
  const always = { enabled: true }
  const menu = (id, label, groups) => ({ kind: 'menu', id, label, menu: groups.map((group) => group.filter(Boolean)).filter(({ length }) => length) })
  const whole = isSolution() ? tr(' solución', ' Solution') : ''
  const single = isSolution() && one && !one.missing
  const blocks = []
  if (one && !one.missing) {
    blocks.push(
      menu('menu-project', tr('Proyecto', 'Project'), [
        additions(one, tr).map(([id, label]) => entry(id, label, always)),
        [
          !one.classic && entry('reference', tr('Agregar referencia de proyecto…', 'Add Project Reference…'), always),
          entry('nuget', tr('Administrar paquetes NuGet…', 'Manage NuGet Packages…'), always),
          !one.classic && entry('secrets', tr('Administrar secretos de usuario', 'Manage User Secrets'), always),
        ],
        [one.runs && entry('startup', tr('Establecer como proyecto de inicio', 'Set as Startup Project'), always)],
      ]),
    )
  }
  blocks.push(
    menu('menu-build', tr('Compilar', 'Build'), [
      [
        entry('all-build', `${tr('Compilar', 'Build')}${whole}`),
        entry('all-rebuild', `${tr('Recompilar', 'Rebuild')}${whole}`),
        entry('all-clean', `${tr('Limpiar', 'Clean')}${whole}`),
      ],
      single
        ? [
            entry('build', `${tr('Compilar', 'Build')} ${one.name}`),
            entry('rebuild', `${tr('Recompilar', 'Rebuild')} ${one.name}`),
            entry('clean', `${tr('Limpiar', 'Clean')} ${one.name}`),
          ]
        : [],
      [one && entry('publish', tr(`Publicar ${one.name}…`, `Publish ${one.name}…`), always)],
    ]),
    menu('menu-test', tr('Prueba', 'Test'), [
      [entry('all-test', tr('Ejecutar todas las pruebas', 'Run All Tests'))],
      [one?.tests && !missing(one, 'test') && entry('test', tr(`Ejecutar las de ${one.name}`, `Run Tests of ${one.name}`))],
    ]),
    menu('menu-tools', tr('Herramientas', 'Tools'), [
      [
        entry('all-nuget', tr('Administrar paquetes NuGet para la solución…', 'Manage NuGet Packages for Solution…'), always),
        entry('all-restore', tr('Restaurar paquetes NuGet', 'Restore NuGet Packages')),
      ],
      [entry('errors', tr('Lista de errores', 'Error List'), always), entry('output', tr('Salida', 'Output'), always)],
    ]),
  )
  const starts = state.projects.filter(({ runs }) => runs)
  const startup = byPath(state.startup)
  blocks.push(select('configuration', '', state.configurations, state.configuration))
  if (starts.length > 1) blocks.push(select('startup', '', starting(starts), state.startup))
  if (startup?.profiles.length > 1) blocks.push(select('profile', '', startup.profiles, state.profile))
  if (busy()) blocks.push({ kind: 'button', id: 'stop', label: tr('Detener', 'Stop'), icon: 'close' })
  else if (startup) {
    const wrong = missing(startup)
    blocks.push(button('run', startup.name, { icon: 'play', ...(wrong && { enabled: false }) }))
    if (!startup.classic) {
      const label = tr('Recarga en caliente al iniciar', 'Hot Reload on start')
      blocks.push({ kind: 'button', id: 'hot', label, icon: 'refresh', compact: true, on: state.watch })
    }
    if (wrong) blocks.push(text(wrong, 'muted'))
  }
  render('header', { blocks })
}

/** How many errors and warnings there are, without the ones there are none of. */
function counted() {
  const wrong = state.errors.filter(({ error }) => error).length
  const warnings = state.errors.length - wrong
  const some = (count, one, many) => (count ? [`${count} ${count === 1 ? one : many}`] : [])
  return [
    ...some(wrong, 'error', tr('errores', 'errors')),
    ...some(warnings, tr('advertencia', 'warning'), tr('advertencias', 'warnings')),
  ].join(', ')
}

// ---- The main place ----

/** The tabs of the NuGet Package Manager. */
const NUGET = ['packages', 'installed', 'health']
const TABS = {
  output: () => tr('Salida', 'Output'),
  errors: () => tr('Errores', 'Errors'),
  packages: () => (state.features.size ? tr('Examinar', 'Browse') : tr('Paquetes', 'Packages')),
  installed: () => tr('Instalado', 'Installed'),
  health: () => tr('Actualizaciones', 'Updates'),
  references: () => tr('Referencias', 'References'),
  secrets: () => tr('Secretos', 'Secrets'),
  publish: () => tr('Publicar', 'Publish'),
  file: () => tr('Archivo nuevo', 'New file'),
  new: () => tr('Proyecto nuevo', 'New project'),
}

function main(same = false) {
  if (!state.tab) return clear('main')
  const views = { output, errors, packages, installed, health, references, secrets, publish, file: newFile, new: create }
  const alone = state.features.has('bottom')
  const nuget = NUGET.includes(state.tab)
  const all = Object.keys(TABS).filter((id) => (alone ? NUGET.includes(id) : id !== 'installed'))
  const tabs = all.map((id) => ({ kind: 'button', id: `tab-${id}`, label: TABS[id](), on: id === state.tab }))
  const row = { kind: 'row', layout: 'quiet', blocks: tabs }
  const name = selected()?.name
  if (!alone) {
    const about = ['packages', 'references', 'secrets', 'publish', 'file'].includes(state.tab) && name
    return render('main', { title: `${about ? `${name}: ` : ''}${TABS[state.tab]()}`, blocks: [row, ...views[state.tab]()] }, same)
  }
  const titles = {
    file: tr(`Agregar nuevo elemento: ${name}`, `Add New Item - ${name}`),
    new: tr('Crear un proyecto', 'Create a new project'),
    references: tr(`Administrador de referencias: ${name}`, `Reference Manager - ${name}`),
    secrets: tr(`Secretos de usuario: ${name}`, `User Secrets - ${name}`),
    publish: tr(`Publicar: ${name}`, `Publish - ${name}`),
  }
  const whole = tr('NuGet: Solución', 'NuGet - Solution')
  const title = nuget ? (state.tab === 'health' ? whole : `NuGet: ${name}`) : titles[state.tab]
  render('main', { title, blocks: [...(nuget ? [row] : []), ...views[state.tab]()] })
}

// ---- Under the code ----

function bottom() {
  if (!state.features.has('bottom')) return
  if (!state.below) return clear('bottom')
  const tab = (id, label, icon) => ({ id: `below-${id}`, label, icon, on: state.below === id })
  const actions = [
    tab('errors', `${tr('Lista de errores', 'Error List')}${state.errors.length ? ` (${state.errors.length})` : ''}`, 'check'),
    tab('output', tr('Salida', 'Output'), 'console'),
    ...(busy() ? [{ id: 'stop', label: tr('Detener', 'Stop'), icon: 'close', compact: true }] : []),
  ]
  const said = status()[0]?.text ?? ''
  const count = state.below === 'errors' && counted()
  const blocks = state.below === 'errors' ? errorList() : [printed()]
  // What grows does not change what a press refers to.
  render('bottom', { title: count ? `${count} · ${said}` : said, actions, blocks }, state.below === 'output' && busy())
}

const inWorkspace = (path) => Boolean(path) && !/^(?:\/|[A-Za-z]:|\.\.(?:\/|$))/.test(path)

function errorList() {
  if (!state.errors.length) return [text(tr('Sin errores ni advertencias.', 'No errors or warnings.'), 'muted')]
  const items = state.errors.slice(0, MOST_ERRORS).map(({ error, code, message, path, line }, at) => ({
    id: String(at),
    label: `${code}  ${message}`,
    detail: line ? `${path}:${line}` : path,
    icon: error ? 'close' : 'view',
    tone: error ? 'bad' : 'warning',
  }))
  return [{ kind: 'list', id: 'errors', items }]
}

function printed() {
  const said = spoken()
  return said ? { kind: 'text', text: said, code: true } : text(tr('Todavía no hay salida.', 'No output yet.'), 'muted')
}

/** The blocks of a tab about one project, or what is missing to show it. */
function about(blocks) {
  const one = selected()
  if (one) return blocks(one)
  return [text(tr('Elegí un proyecto en el árbol.', 'Choose a project in the tree.'), 'muted')]
}

/** What classic projects cannot do from here. */
const classicOnly = () =>
  text(
    tr(
      'Es un proyecto de .NET Framework en su formato viejo: sus paquetes y referencias se cambian en Visual Studio.',
      'This is a project of .NET Framework in its old format: change its packages and references in Visual Studio.',
    ),
    'muted',
  )

/** What was printed, with the paths from the project. */
const spoken = () => (state.job?.output.trim() ?? '').replaceAll(`${state.workspace}${sep}`, '')

function output() {
  const said = spoken()
  const code = (words) => ({ kind: 'text', text: words, code: true })
  if (!said) return [...status(), text(tr('Todavía no hay salida.', 'No output yet.'), 'muted')]
  // A long text is shown from its start, and what matters is usually at its end.
  const lines = said.split('\n')
  if (lines.length <= LAST) return [...status(), code(said)]
  return [
    ...status(),
    { kind: 'heading', text: tr('Lo último', 'Latest') },
    code(lines.slice(-LAST).join('\n')),
    { kind: 'heading', text: tr('Todo', 'Everything') },
    code(said),
  ]
}

function errors() {
  if (!state.errors.length) {
    return [text(tr('La última compilación no dejó errores ni advertencias.', 'The last build left no errors or warnings.'), 'muted')]
  }
  // One text each, and not a table, which would cut the messages.
  const listed = state.errors.slice(0, MOST_ERRORS).map(({ error, code, message, path, line, column }) => {
    const kind = error ? tr('Error', 'Error') : tr('Advertencia', 'Warning')
    return text(`${kind} ${code} · ${line ? `${path}:${line}:${column}` : path}\n${message}`, error ? 'bad' : 'normal')
  })
  return [
    { kind: 'heading', text: counted() },
    ...listed,
  ]
}

/** Which project NuGet is about, when there are several. */
function projectChoice() {
  const all = state.projects.filter(({ missing }) => !missing)
  if (!state.features.size || all.length < 2) return []
  return [select('project', tr('Proyecto', 'Project'), starting(all), state.selected)]
}

function installed() {
  return about((one) => {
    const listed = one.packages.map(({ id, version }) => ({
      id: `k:${id}`,
      label: id,
      detail: version,
      icon: 'database',
      actions: one.classic
        ? []
        : [
            {
              id: `remove:${id}`,
              label: tr('Quitar', 'Remove'),
              icon: 'trash',
              enabled: !busy(),
              confirm: tr(`¿Quitar ${id} de ${one.name}?`, `Remove ${id} from ${one.name}?`),
            },
          ],
    }))
    return [
      ...(one.classic ? [classicOnly()] : []),
      ...projectChoice(),
      ...(state.features.size ? [] : [{ kind: 'heading', text: tr('Instalados', 'Installed') }]),
      listed.length ? { kind: 'list', id: 'installed', items: listed } : text(tr('Ninguno.', 'None.'), 'muted'),
    ]
  })
}

function packages() {
  // Without tabs of its own, what is installed goes below what is found.
  const rest = state.features.size ? [] : installed()
  return about((one) => {
    if (one.classic) return state.features.size ? [classicOnly(), ...projectChoice()] : rest
    const blocks = [
      ...projectChoice(),
      {
        kind: 'input',
        id: 'search',
        label: tr('Buscar en NuGet', 'Search NuGet'),
        placeholder: tr('Nombre, o Nombre@versión para agregarlo', 'Name, or Name@version to add it'),
      },
      {
        kind: 'row',
        blocks: [
          button('search-now', tr('Buscar', 'Search'), { primary: true }),
          button('add-now', tr('Instalar ese', 'Install that one')),
        ],
      },
    ]
    if (state.found) {
      const has = new Set(one.packages.map(({ id }) => id.toLowerCase()))
      const items = state.found.map(({ id, version, downloads }) => {
        const there = has.has(id.toLowerCase())
        return {
          id: `n:${id}`,
          label: id,
          detail: `${there ? `${tr('instalado', 'installed')} · ` : ''}${version} · ${downloads.toLocaleString(tr('es', 'en'))} ${tr('descargas', 'downloads')}`,
          icon: 'database',
          actions: [{ id: `add:${id}`, label: there ? tr('Actualizar', 'Update') : tr('Instalar', 'Install'), icon: 'add', enabled: !busy() }],
        }
      })
      blocks.push({ kind: 'heading', text: tr('Resultados', 'Results') })
      blocks.push(items.length ? { kind: 'list', id: 'found', items } : text(tr('Nada con ese nombre.', 'Nothing with that name.'), 'muted'))
    }
    return [...blocks, ...rest]
  })
}

function health() {
  const about = tr(
    'Busca en toda la solución versiones nuevas, vulnerabilidades conocidas y paquetes abandonados. Consulta a NuGet.',
    'Looks in the whole solution for newer versions, known vulnerabilities and deprecated packages. It asks NuGet.',
  )
  const blocks = [text(about, 'muted'), { kind: 'row', blocks: [button('check', tr('Revisar', 'Check'), { primary: true })] }]
  if (state.projects.some(({ classic }) => classic)) {
    blocks.push(text(tr('Los proyectos de .NET Framework no se revisan.', 'Projects of .NET Framework are not checked.'), 'muted'))
  }
  if (!state.health) return blocks
  if (!state.health.length) return [...blocks, text(tr('Todo al día.', 'Everything is up to date.'), 'good')]
  const items = state.health.slice(0, MOST_ITEMS).map((entry, at) => {
    const said = [
      posix.basename(entry.project).replace(/\.\w+$/, ''),
      entry.latest ? `${entry.version} → ${entry.latest}` : entry.version,
      ...(entry.vulnerable ? [tr(`vulnerable (${entry.vulnerable}) ${entry.advisory}`, `vulnerable (${entry.vulnerable}) ${entry.advisory}`)] : []),
      ...(entry.deprecated ? [tr('abandonado', 'deprecated')] : []),
      ...(entry.direct ? [] : [tr('indirecto', 'transitive')]),
    ]
    const update = { id: `update:${at}`, label: tr('Actualizar', 'Update'), icon: 'add', enabled: !busy() }
    return {
      id: `h:${at}`,
      label: entry.id,
      detail: said.join(' · '),
      icon: entry.vulnerable ? 'close' : 'database',
      dim: !entry.direct && !entry.vulnerable,
      actions: entry.direct && entry.latest ? [update] : [],
    }
  })
  return [...blocks, { kind: 'list', id: 'health', items }]
}

function references() {
  return about((one) => {
    if (one.classic) return [classicOnly(), ...one.references.map((path) => text(path))]
    const others = state.projects.filter(({ path, missing }) => path !== one.path && !missing)
    if (!others.length) return [text(tr('No hay otros proyectos en la solución.', 'There are no other projects in the solution.'), 'muted')]
    return [
      text(tr('Proyectos que usa:', 'Projects it uses:'), 'muted'),
      ...others.map(({ path, name }) => ({ kind: 'toggle', id: `ref${state.turns}:${path}`, label: name, on: one.references.includes(path) })),
    ]
  })
}

function secrets() {
  return about((one) => {
    if (one.classic) {
      return [text(tr('Los proyectos de .NET Framework no tienen secretos de usuario.', 'Projects of .NET Framework have no user secrets.'), 'muted')]
    }
    const what = tr(
      'Valores de desarrollo que quedan fuera del proyecto, en tu carpeta de usuario y sin cifrar. Acá se ven solo sus nombres.',
      'Development values kept out of the project, in your user folder and not encrypted. Only their names are shown here.',
    )
    if (!one.secrets) return [text(what, 'muted'), { kind: 'row', blocks: [button('start-secrets', tr('Activar en este proyecto', 'Turn on in this project'), { primary: true })] }]
    const items = (state.secrets ?? []).map((name) => ({
      id: `s:${name}`,
      label: name,
      icon: 'key',
      actions: [
        {
          id: `forget:${name}`,
          label: tr('Borrar', 'Delete'),
          icon: 'trash',
          enabled: !busy(),
          confirm: tr(`¿Borrar el secreto ${name}?`, `Delete the secret ${name}?`),
        },
      ],
    }))
    return [
      text(what, 'muted'),
      { kind: 'input', id: `secret-name-${state.form}`, label: tr('Nombre', 'Name'), placeholder: 'ConnectionStrings:Main' },
      { kind: 'input', id: `secret-value-${state.form}`, label: tr('Valor', 'Value'), secret: true },
      { kind: 'row', blocks: [button('keep-secret', tr('Guardar', 'Save'), { primary: true })] },
      items.length ? { kind: 'list', id: 'secrets', items } : text(tr('Ninguno todavía.', 'None yet.'), 'muted'),
    ]
  })
}

function publish() {
  return about((one) => {
    if (one.classic && !windows) {
      return [text(tr('Publicar proyectos de .NET Framework necesita Windows con Visual Studio.', 'Publishing projects of .NET Framework needs Windows with Visual Studio.'), 'muted')]
    }
    if (one.classic && !one.web) {
      return [text(tr('De .NET Framework, desde acá se publican solo los proyectos web.', 'Of .NET Framework, only web projects are published from here.'), 'muted')]
    }
    const blocks = []
    if (one.publish.length) {
      blocks.push({ kind: 'heading', text: tr('Con un perfil del proyecto', 'With a profile of the project') })
      for (const name of one.publish) {
        const confirm = tr(`¿Publicar ${one.name} con ${name}? Puede enviarlo a un servidor.`, `Publish ${one.name} with ${name}? It may send it to a server.`)
        blocks.push({ kind: 'row', blocks: [button(`publish-with:${name}`, name, { confirm })] })
      }
    }
    blocks.push({ kind: 'heading', text: tr('En una carpeta', 'To a folder') })
    if (!one.classic) {
      const runtimes = [{ value: '', label: tr('Cualquiera', 'Any') }, ...RUNTIMES]
      blocks.push(
        select('runtime', tr('Sistema', 'System'), runtimes, ''),
        { kind: 'toggle', id: 'own', label: tr('Incluir .NET (necesita un sistema)', 'Include .NET (needs a system)'), on: state.own },
        { kind: 'toggle', id: 'single', label: tr('Un solo archivo (necesita un sistema)', 'A single file (needs a system)'), on: state.single },
      )
    }
    blocks.push(
      { kind: 'input', id: 'folder', label: tr('Carpeta', 'Folder'), value: '', placeholder: tr('La de siempre, dentro de bin', 'The usual one, inside bin') },
      { kind: 'row', blocks: [button('publish', tr('Publicar', 'Publish'), { primary: true })] },
      text(tr(`Usa la configuración elegida: ${state.configuration}.`, `It uses the chosen configuration: ${state.configuration}.`), 'muted'),
    )
    return blocks
  })
}

const KINDS = {
  class: () => tr('Clase', 'Class'),
  interface: () => tr('Interfaz', 'Interface'),
  controller: () => tr('Controlador', 'Controller'),
}
const kindFor = (one) => (kinds(one).includes(state.kind) ? state.kind : 'class')
/** Where a file goes when no folder is written, from its project. */
const usual = (kind) => (kind === 'controller' ? 'Controllers' : '')

function newFile() {
  return about((one) => {
    const able = kinds(one)
    if (!able.length) {
      return [text(tr('Desde acá se crean archivos solo en proyectos modernos de C#.', 'Files are created from here only in modern C# projects.'), 'muted')]
    }
    const kind = kindFor(one)
    return [
      select('kind', tr('Qué crear', 'What to create'), able.map((value) => ({ value, label: KINDS[value]() })), kind),
      {
        kind: 'input',
        id: `file-name-${state.form}`,
        label: tr('Nombre', 'Name'),
        placeholder: { class: 'Order', interface: 'IOrders', controller: 'Orders' }[kind],
      },
      {
        kind: 'input',
        id: `file-place-${state.form}`,
        label: tr('Carpeta dentro del proyecto', 'Folder inside the project'),
        value: state.place,
        placeholder: usual(kind) || tr('La del proyecto', 'That of the project'),
      },
      { kind: 'row', blocks: [button('create-file', tr('Crear', 'Create'), { primary: true })] },
    ]
  })
}

function create() {
  if (!state.templates) {
    return [
      text(tr('Las plantillas son las del SDK de .NET instalado.', 'The templates are those of the installed .NET SDK.'), 'muted'),
      { kind: 'row', blocks: [button('templates', tr('Ver plantillas', 'Show templates'), { primary: true })] },
    ]
  }
  const languages = state.templates.find(({ id }) => id === state.template)?.languages ?? []
  const options = state.templates.map(({ id, name }) => ({ value: id, label: name }))
  const blocks = [select('template', tr('Plantilla', 'Template'), options, state.template)]
  if (languages.length > 1) blocks.push(select('language', tr('Lenguaje', 'Language'), languages, state.language))
  const base = state.projects.some(({ path }) => path.startsWith('src/')) ? 'src/' : ''
  blocks.push(
    { kind: 'input', id: `name-${state.form}`, label: tr('Nombre', 'Name'), placeholder: 'Shop.Api' },
    {
      kind: 'input',
      id: `place-${state.form}`,
      label: tr('Carpeta', 'Folder'),
      placeholder: tr(`${base}Nombre`, `${base}Name`),
    },
    {
      kind: 'toggle',
      id: 'join',
      label: isSolution() ? tr(`Agregarlo a ${state.open}`, `Add it to ${state.open}`) : tr('Crear una solución para él', 'Create a solution for it'),
      on: true,
    },
    { kind: 'row', blocks: [button('create', tr('Crear', 'Create'), { primary: true })] },
  )
  return blocks
}

// ---- What runs ----

// Output comes in many small parts; it is drawn a few times per second.
let waiting = null
function drawOutput() {
  if (!belowShows('output')) return
  waiting ??= setTimeout(() => {
    waiting = null
    if (!belowShows('output')) return
    if (state.below) bottom()
    else main(true)
  }, 200)
}

async function step(program, args, { quiet = false, input = '' } = {}) {
  const { job } = state
  const fail = (words, stopped = false) => Object.assign(new Error(words), { stopped })
  if (job.stopped) throw fail('', true)
  const add = (part) => {
    job.output = (job.output + part).slice(-KEPT)
    drawOutput()
  }
  if (!quiet) add(`$ ${program} ${args.join(' ')}\n`)
  const { child, ended } = start(program, args, { cwd: state.workspace, input, print: quiet ? undefined : add })
  job.child = child
  const { code, text: said, missing } = await ended
  job.child = null
  if (!quiet) job.read += said
  if (job.stopped) throw fail('', true)
  if (missing) throw fail(tr(`No se encontró ${program}.`, `${program} was not found.`))
  if (code !== 0) {
    // What was asked in silence may hold values, except when it failed.
    if (quiet) add(said)
    throw fail(tr(`${program} terminó con ${code}.`, `${program} ended with ${code}.`))
  }
  return said
}

let studio = null
async function tools() {
  if (!windows) return { sdk: true, mono: findMono() }
  return (studio ??= await visualStudio(step))
}
let does = null

/** Runs one thing at a time. `then` gets its result. */
async function run(title, work, { show = true, builds = false, then = () => {} } = {}) {
  if (busy()) return
  const job = { title, output: '', read: '', child: null, running: true, stopped: false, failed: false }
  state.job = job
  if (show) showBelow('output')
  draw()
  try {
    const result = await work()
    job.running = false
    then(result)
  } catch (error) {
    job.failed = !job.stopped
    if (error.message) job.output += `\n${error.message}\n`
    if (job.failed && !show) {
      notice(`${title}: ${error.message}`)
    }
  }
  job.running = false
  if (builds) {
    state.errors = problems(job.read, state.workspace)
    if (job.failed && belowShows('output') && state.errors.some(({ error }) => error)) showBelow('errors')
  }
  load()
  draw()
}

function target(path = state.open) {
  const projects = path === state.open ? state.projects : [byPath(path)]
  return { path, solution: state.open, projects, classic: projects.some(({ classic }) => classic) }
}

const TITLES = {
  build: () => tr('Compilar', 'Build'),
  rebuild: () => tr('Recompilar', 'Rebuild'),
  clean: () => tr('Limpiar', 'Clean'),
  restore: () => tr('Restaurar', 'Restore'),
  test: () => tr('Probar', 'Test'),
  run: () => tr('Ejecutar', 'Run'),
}

function act(what, path = state.open) {
  if (busy()) return
  const { configuration } = state
  const on = target(path)
  const title = `${TITLES[what]()} ${path === state.open ? '' : byPath(path).name}`.trim()
  const work = {
    build: () => does.build(on, configuration),
    rebuild: () => does.build(on, configuration, true),
    clean: () => does.clean(on, configuration),
    restore: () => does.restore(on),
    test: () => does.test(on, configuration),
    run: () => does.run(on, byPath(path), configuration, { profile: path === state.startup ? state.profile : '', watch: state.watch && path === state.startup }),
  }
  return run(title, work[what], { builds: true })
}

// ---- What is read ----

/** Reads the open solution again; what was chosen stays when it is still there. */
function load() {
  const read = state.open ? solution(state.workspace, state.open) : { projects: [], configurations: ['Debug', 'Release'] }
  state.folders = new Map(read.projects.map(({ path, folder }) => [path, folder]))
  const known = new Set(state.all)
  state.projects = read.projects.map(({ path }) => {
    const one = project(state.workspace, path)
    // One that is neither classic nor has a framework could not be read, or is in another place.
    return { ...one, missing: !one.classic && !one.framework && !known.has(path) }
  })
  state.configurations = read.configurations
  if (!state.configurations.includes(state.configuration)) state.configuration = state.configurations[0]
  const starts = state.projects.filter(({ runs }) => runs)
  if (!starts.some(({ path }) => path === state.startup)) state.startup = starts[0]?.path ?? ''
  const profiles = byPath(state.startup)?.profiles ?? []
  if (!profiles.includes(state.profile)) state.profile = profiles[0] ?? ''
  if (!selected()) state.selected = state.startup || state.projects[0]?.path || ''
}

function look() {
  state.all = find(state.workspace)
  state.offered = openable(state.workspace, state.all)
  if (!state.offered.includes(state.open)) state.open = state.offered[0] ?? ''
  load()
}

function pick(path) {
  if (path !== state.selected) Object.assign(state, { secrets: null, place: '' })
  state.selected = path
}

function readSecrets() {
  const one = selected()
  if (state.tab !== 'secrets' || !one?.secrets || one.classic || state.secrets) return
  run(tr('Leer los secretos', 'Read the secrets'), () => does.secrets(one.path), {
    show: false,
    then: (said) => (state.secrets = secretNames(said)),
  })
}

function go(tab) {
  if (state.features.has('bottom') && ['output', 'errors'].includes(tab)) return goBelow(tab)
  state.tab = tab
  // Asked for, it comes over the code again even if it is as it was.
  delete sent.main
  draw()
  readSecrets()
  if (tab === 'new' && !state.templates) listTemplates()
}

function goBelow(tab) {
  state.below = tab
  delete sent.bottom
  draw()
}

/** Shows a file of the project in the editor. */
function openFile(path, line, column) {
  if (!state.features.has('open')) return
  if (!inWorkspace(path)) return notice(tr(`${path} está fuera de la carpeta abierta.`, `${path} is outside the open folder.`))
  send({ type: 'open', path, ...(line && { line, column: Math.max(column, 1) }) })
}

function pickTemplate(id) {
  const chosen = state.templates.find((one) => one.id === id)
  if (chosen) Object.assign(state, { template: id, language: chosen.languages[0] ?? '' })
}

function listTemplates() {
  run(tr('Leer las plantillas', 'Read the templates'), () => does.templates(), {
    show: false,
    then: (said) => {
      const all = templates(said).filter(({ languages }) => languages.length)
      if (!all.length) return
      state.templates = all
      pickTemplate(all.find(({ id }) => id === 'console')?.id ?? all[0].id)
    },
  })
}

// ---- What the user does ----

/** `Name` or `Name@version`; `null` when it is anything else, such as an option. */
function wanted(words) {
  const found = /^([A-Za-z0-9_][\w.-]*)(?:@([0-9][\w.+-]*))?$/.exec(words.trim())
  return found && { id: found[1], version: found[2] ?? '' }
}

function searchPackages(words) {
  const asked = words.trim()
  if (!asked || asked.startsWith('-')) return notice(tr('Escribí qué buscar.', 'Write what to look for.'))
  run(tr(`Buscar ${asked}`, `Search ${asked}`), () => does.search(asked), {
    show: false,
    then: (said) => (state.found = foundPackages(said)),
  })
}

function addPackage(words) {
  const asked = wanted(words)
  if (!asked) return notice(tr('Escribí Nombre o Nombre@versión.', 'Write Name or Name@version.'))
  const { path } = selected()
  state.health = null
  run(`${tr('Agregar', 'Add')} ${asked.id}`, () => does.addPackage(path, asked.id, asked.version), { builds: true })
}

/** A folder to write in, or `null`: never something the tools would take as an option. */
function folder(words) {
  const clean = words.trim().replace(/\\/g, '/')
  return clean.startsWith('-') || /["\0\r\n]/.test(clean) ? null : clean
}

/** The same inside another folder, or `null` when it leaves it. */
function within(words, usual) {
  const place = folder(words)
  const inside = posix.normalize(place || usual)
  return place === null || /^\.\.(?:\/|$)/.test(inside) || posix.isAbsolute(inside) || /^[A-Za-z]:/.test(inside) ? null : inside
}

/** Opens in the tree what is above a file of a project, and chooses it. */
function reveal(one, path) {
  state.spread.add(`p:${one.path}`)
  const home = posix.dirname(one.path)
  for (let at = posix.dirname(path); at !== home && at !== '.'; at = posix.dirname(at)) state.spread.add(`x:${one.path}|${at}`)
  state.focus = `y:${one.path}|${path}`
}

function makeFile(fields) {
  const one = selected()
  if (!one || !kinds(one).length) return
  const name = (fields[`file-name-${state.form}`] ?? '').trim()
  if (!typeName(name)) return notice(tr('Escribí un nombre: letras, números y guiones bajos.', 'Write a name: letters, digits and underscores.'))
  const kind = kindFor(one)
  const place = within(fields[`file-place-${state.form}`] ?? '', usual(kind))
  if (place === null) return notice(tr('La carpeta tiene que estar dentro del proyecto.', 'The folder has to be inside the project.'))
  const file = source(one, kind, name, place)
  try {
    write(state.workspace, file)
  } catch (error) {
    if (error.code === 'EEXIST') return notice(tr(`${file.path} ya existe.`, `${file.path} already exists.`))
    return notice(tr(`No se pudo crear ${file.path}: ${error.message}`, `${file.path} could not be created: ${error.message}`))
  }
  Object.assign(state, { form: state.form + 1, place: '' })
  reveal(one, file.path)
  if (state.features.has('open')) state.tab = ''
  draw()
  openFile(file.path)
  notice(tr(`Se creó ${file.path}.`, `Created ${file.path}.`))
}

/** A file asked for in the menu of the explorer, made in that very folder. */
function makeHere({ id: kind, revision, folder: place = '', name: written = '' }) {
  const answer = (problem) => send({ type: 'created', revision, problem })
  if (!Object.hasOwn(KINDS, kind)) return answer(tr('Eso no es algo que se cree desde acá.', 'That is not something created from here.'))
  const path = owner(state.workspace, place)
  if (!path) return answer(tr('Esta carpeta no está dentro de ningún proyecto de C#.', 'This folder is inside no C# project.'))
  const name = written.trim().replace(/\.cs$/i, '')
  if (!typeName(name)) return answer(tr('Escribí un nombre: letras, números y guiones bajos.', 'Write a name: letters, digits and underscores.'))
  const one = project(state.workspace, path)
  const able = kinds(one)
  if (!able.length) return answer(tr(`Solo en proyectos modernos de C#: ${one.name} es de .NET Framework.`, `Only in modern C# projects: ${one.name} is one of .NET Framework.`))
  if (!able.includes(kind)) return answer(tr(`Los controladores van en un proyecto de ASP.NET Core, y ${one.name} no lo es.`, `Controllers go in an ASP.NET Core project, and ${one.name} is not one.`))
  const file = source(one, kind, name, posix.relative(posix.dirname(path), place || '.'))
  try {
    write(state.workspace, file)
  } catch (error) {
    if (error.code === 'EEXIST') return answer(tr(`${file.path} ya existe.`, `${file.path} already exists.`))
    return answer(tr(`No se pudo crear ${file.path}: ${error.message}`, `${file.path} could not be created: ${error.message}`))
  }
  send({ type: 'created', revision, path: file.path })
  if (state.projects.some((other) => other.path === path)) side()
}

function makeProject(fields) {
  const name = (fields[`name-${state.form}`] ?? '').trim()
  if (!/^[A-Za-z_][\w.-]*$/.test(name)) return notice(tr('Escribí un nombre: letras, números, puntos y guiones.', 'Write a name: letters, digits, dots and dashes.'))
  const base = state.projects.some(({ path }) => path.startsWith('src/')) ? 'src/' : ''
  const inside = within(fields[`place-${state.form}`] ?? '', `${base}${name}`)
  if (inside === null) {
    return notice(tr('La carpeta tiene que estar dentro del proyecto abierto.', 'The folder has to be inside the open project.'))
  }
  const join = fields.join !== false
  const fresh = join && !isSolution() ? posix.basename(state.workspace.replace(/\\/g, '/')).replace(/[^\w.-]/g, '-').replace(/^-+/, '') || name : ''
  const asked = {
    template: state.template,
    language: state.language,
    name,
    folder: inside,
    solution: join && isSolution() ? state.open : '',
    fresh,
  }
  run(tr(`Crear ${name}`, `Create ${name}`), () => does.create(asked), {
    then: (made) => {
      state.form += 1
      if (made) state.open = made
      look()
    },
  })
}

function keepSecret(fields) {
  const name = (fields[`secret-name-${state.form}`] ?? '').trim()
  const value = fields[`secret-value-${state.form}`] ?? ''
  if (!name || !value) return notice(tr('Escribí el nombre y el valor.', 'Write the name and the value.'))
  const { path } = selected()
  run(tr(`Guardar ${name}`, `Save ${name}`), () => does.setSecret(path, name, value).then(() => does.secrets(path)), {
    show: false,
    then: (said) => {
      state.form += 1
      state.secrets = secretNames(said)
    },
  })
}

function publishTo(fields) {
  const one = selected()
  const place = folder(fields.folder ?? '')
  if (place === null) return notice(tr('Esa carpeta no sirve.', 'That folder cannot be used.'))
  const runtime = RUNTIMES.includes(fields.runtime) ? fields.runtime : ''
  if (!runtime && (fields.own || fields.single)) return notice(tr('Elegí un sistema.', 'Choose a system.'))
  Object.assign(state, { own: Boolean(fields.own), single: Boolean(fields.single) })
  const options = { runtime, own: state.own, single: state.single, folder: place }
  run(tr(`Publicar ${one.name}`, `Publish ${one.name}`), () => does.publish(target(), one, state.configuration, options), { builds: true })
}

/** The value of an id such as `add:Name`, when it is of that kind. */
const after = (id, kind) => (id.startsWith(`${kind}:`) ? id.slice(kind.length + 1) : null)

function press(id, fields) {
  if (id.startsWith('tab-')) {
    const tab = id.slice(4)
    return tab in TABS ? go(tab) : undefined
  }
  if (id === 'start-new') return go('new')
  if (id === 'hot') {
    state.watch = !state.watch
    return header()
  }
  if (id === 'below-errors' || id === 'below-output') return goBelow(id.slice(6))
  const home = after(id, 'new')
  if (home !== null) {
    if (!byPath(home)) return
    pick(home)
    return go('file')
  }
  if (id === 'stop') {
    if (!busy()) return
    state.job.stopped = true
    if (state.job.child) kill(state.job.child)
    return
  }
  // The rest starts something, and only one thing runs at a time.
  if (busy()) return
  if (id === 'run') return state.startup && act('run', state.startup)
  if (id in TITLES) return act(id)
  for (const what of ['build', 'run', 'test']) {
    const path = after(id, what)
    if (path !== null) return byPath(path) && act(what, path)
  }
  if (id === 'templates') return listTemplates()
  if (id === 'create') return makeProject(fields)
  if (id === 'create-file') return makeFile(fields)
  if (id === 'check') {
    return run(tr('Revisar los paquetes', 'Check the packages'), () => does.health(target()), {
      show: false,
      then: (found) => (state.health = found),
    })
  }
  const update = after(id, 'update')
  if (update !== null) {
    const entry = state.health?.[Number(update)]
    if (!entry) return
    return run(`${tr('Actualizar', 'Update')} ${entry.id}`, () => does.addPackage(entry.project, entry.id, entry.latest), {
      show: false,
      builds: true,
      then: () => (state.health = state.health.filter((other) => other !== entry)),
    })
  }
  const one = selected()
  if (!one) return
  if (id === 'search-now') return searchPackages(fields.search ?? '')
  if (id === 'add-now') return addPackage(fields.search ?? '')
  const add = after(id, 'add')
  if (add !== null) return addPackage(add)
  const remove = after(id, 'remove')
  if (remove !== null) return removePackage(one, remove)
  if (id === 'start-secrets') return run(tr('Activar los secretos', 'Turn on the secrets'), () => does.startSecrets(one.path), { show: false, then: () => (state.secrets = []) })
  if (id === 'keep-secret') return keepSecret(fields)
  const forget = after(id, 'forget')
  if (forget !== null) {
    return run(tr(`Borrar ${forget}`, `Delete ${forget}`), () => does.removeSecret(one.path, forget), {
      show: false,
      then: () => (state.secrets = state.secrets.filter((name) => name !== forget)),
    })
  }
  if (id === 'publish') return publishTo(fields)
  const profile = after(id, 'publish-with')
  if (profile !== null && one.publish.includes(profile)) {
    return run(tr(`Publicar ${one.name}`, `Publish ${one.name}`), () => does.publish(target(), one, state.configuration, { profile }), { builds: true })
  }
}

function choose(id, value) {
  if (id === 'solution' && state.offered.includes(value)) {
    state.open = value
    Object.assign(state, { selected: '', startup: '', focus: '', health: null, secrets: null })
    load()
  } else if (id === 'configuration' && state.configurations.includes(value)) state.configuration = value
  else if (id === 'startup' && byPath(value)) {
    state.startup = value
    state.profile = byPath(value).profiles[0] ?? ''
  } else if (id === 'profile') state.profile = value
  else if (id === 'project' && byPath(value)) pick(value)
  else if (id === 'kind' && value in KINDS) state.kind = value
  else if (id === 'template') {
    pickTemplate(value)
  } else if (id === 'language') state.language = value
  else return
  draw()
}

/** What starts open, and closes; the rest starts closed. */
const OPEN = new Set(['solution', 'folder', 'group'])

function item(id) {
  const node = state.nodes.get(id)
  if (!node) return
  const fresh = state.focus !== id
  state.focus = id
  if (node.one) pick(node.one.path)
  const set = OPEN.has(node.kind) ? state.shut : state.spread
  // The first press chooses what is already open; the next ones close and open it.
  const opened = OPEN.has(node.kind) ? !set.has(id) : set.has(id)
  if (!opened || !fresh || node.kind === 'folder' || node.kind === 'directory') {
    if (!set.delete(id)) set.add(id)
  }
  // A window about the project follows the choice, but nothing comes over a file just opened.
  if (node.kind === 'file') {
    side()
    header()
    return openFile(node.path)
  }
  draw()
  readSecrets()
}

/** An entry of a menu: that of an item of the tree or, without one, of the header. */
function command(entry, node) {
  const whole = entry.startsWith('all-') ? entry.slice(4) : null
  if (entry === 'errors' || entry === 'output') return goBelow(entry)
  const one = node ? node.one : whole === null ? selected() : undefined
  const what = whole ?? entry
  if (what === 'project') return go('new')
  if (!one) {
    if (what === 'nuget') return go('health')
    if (what === 'edit') return openFile(state.open)
    return what in TITLES && what !== 'run' ? act(what) : undefined
  }
  pick(one.path)
  if (node) state.focus = [...state.nodes].find(([, other]) => other === node)?.[0] ?? state.focus
  if (node?.kind === 'package' && !busy()) {
    if (what === 'remove') return removePackage(one, node.name)
    if (what === 'update') return addPackage(node.name)
  }
  if (node?.kind === 'reference' && what === 'remove' && !busy()) {
    return run(tr('Cambiar las referencias', 'Change the references'), () => does.removeReference(one.path, node.name), { show: false })
  }
  const kind = /^add-(\w+)$/.exec(what)?.[1]
  if (kind) {
    const place = node?.kind === 'directory' ? posix.relative(posix.dirname(one.path), node.path) : ''
    Object.assign(state, { kind, place, form: state.form + 1 })
    return go('file')
  }
  const windows = { nuget: 'packages', reference: 'references', secrets: 'secrets', publish: 'publish' }
  if (Object.hasOwn(windows, what)) return go(windows[what])
  if (what === 'edit') return openFile(one.path)
  if (what === 'startup') return choose('startup', one.path)
  if (['build', 'rebuild', 'clean', 'run', 'test'].includes(what)) return act(what, one.path)
}

function removePackage(one, id) {
  state.health = null
  return run(`${tr('Quitar', 'Remove')} ${id}`, () => does.removePackage(one.path, id), { show: false })
}

function turn(id, value) {
  if (id === 'watch') state.watch = value
  const to = after(id, `ref${state.turns}`)
  const one = selected()
  if (to === null || !one || !byPath(to)) return
  // A new name for each one, so that it shows what the project says if the change fails.
  state.turns += 1
  if (busy()) return main()
  const change = value ? does.addReference : does.removeReference
  run(tr('Cambiar las referencias', 'Change the references'), () => change(one.path, to), { show: false })
}

function on({ place, id = '', action, value, item: chosen, entry, fields = {} }) {
  if (action === 'close') {
    if (place === 'main') state.tab = ''
    if (place === 'bottom') state.below = ''
    delete sent[place]
    return
  }
  if (action === 'press') return press(id, fields)
  if (action === 'choose') return choose(id, value)
  if (action === 'turn') return turn(id, value)
  if (action === 'item' && id === 'tree') return item(chosen)
  if (action === 'item' && id === 'errors') {
    const { path, line, column } = state.errors[Number(chosen)] ?? {}
    return path && openFile(path, line, column)
  }
  if (action === 'menu') {
    const node = chosen === undefined ? undefined : state.nodes.get(chosen)
    return chosen === undefined || node ? command(entry, node) : undefined
  }
  if (action === 'submit') {
    if (busy()) return
    if (id === 'search') return searchPackages(fields.search ?? '')
    if (id.startsWith('secret-')) return keepSecret(fields)
    if (id.startsWith('file-')) return makeFile(fields)
    if (id.startsWith('name-') || id.startsWith('place-')) return makeProject(fields)
  }
}

function leave() {
  if (state.job?.child) kill(state.job.child)
  process.exit(0)
}
process.on('SIGTERM', leave)
process.on('SIGINT', leave)

createInterface({ input: process.stdin })
  .on('line', (line) => {
    const message = JSON.parse(line)
    if (message.type === 'open') {
      state.workspace = message.workspace
      state.spanish = message.language === 'es'
      does = flows({ root: state.workspace, step, tools, say: tr })
      state.features = new Set(message.features ?? [])
      look()
      draw()
    } else if (message.type === 'event') {
      if (message.action === 'create') return makeHere(message)
      // An event about a view that is no longer there says nothing about this one.
      if (message.action === 'close' || message.revision === revision[message.place]) on(message)
    }
  })
  .on('close', leave)
