// The Solution Explorer: the solution as Visual Studio shows it, with the menu of each thing.
import { readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { kinds } from './code.mjs'

const MOST_ITEMS = 5_000
const SKIPPED = new Set(['bin', 'obj', 'node_modules'])
/** What a file goes under: the one that says what it is about. */
const NESTED = [
  [/^(.+\.(?:razor|xaml|cshtml|aspx|ascx|master))\.(?:cs|vb|css|js)$/i, (name) => [name]],
  [/^(appsettings)\..+\.json$/i, (name) => [`${name}.json`]],
  [/^(.+)\.designer\.(?:cs|vb)$/i, (name) => [`${name}.resx`, `${name}.cs`, `${name}.vb`]],
]

/** The folders and files in `folder`, relative to `root`, as the project has them by default.
 * `below` gives those that go under each file. */
export function contents(root, folder) {
  let entries = []
  try {
    entries = readdirSync(join(root, folder), { withFileTypes: true })
  } catch {
    // Deleted meanwhile: it holds nothing.
  }
  entries = entries.filter(({ name }) => !name.startsWith('.'))
  const names = (some) => some.map(({ name }) => name).sort((a, b) => a.localeCompare(b))
  const files = names(entries.filter((one) => one.isFile() && !/\.(?:\w+proj|slnx?|user|suo)$/i.test(one.name)))
  const known = new Map(files.map((name) => [name.toLowerCase(), name]))
  const below = new Map()
  const above = (name) => {
    for (const [pattern, parents] of NESTED) {
      const found = pattern.exec(name)
      const parent = found && parents(found[1]).map((one) => known.get(one.toLowerCase())).find((one) => one && one !== name)
      if (parent) return parent
    }
  }
  const top = files.filter((name) => {
    const parent = above(name)
    if (parent) below.set(parent, [...(below.get(parent) ?? []), name])
    return !parent
  })
  const folders = names(entries.filter((one) => one.isDirectory() && !SKIPPED.has(one.name.toLowerCase())))
  // The one with the settings of the project goes first.
  folders.sort((a, b) => (b === 'Properties') - (a === 'Properties'))
  return { folders, files: top, below }
}

/** The entries to create something in a project, the most general first. */
export function additions(one, tr) {
  const entries = {
    class: ['add-class', tr('Agregar clase…', 'Add Class…')],
    interface: ['add-interface', tr('Agregar interfaz…', 'Add Interface…')],
    controller: ['add-controller', tr('Agregar controlador…', 'Add Controller…')],
  }
  return kinds(one).map((kind) => entries[kind])
}

/** `shut` has the ids closed by the user among what starts open, and `spread` those opened among
 * the rest. Gives the items, their menus and, by the id of each item, what it is. */
export function explorer({ root, title, projects, folders, startup, focus, shut, spread, busy, files, missing, tr }) {
  const items = []
  const menus = {}
  const nodes = new Map()
  const entry = ([id, label, more = {}]) => ({ id, label, enabled: !busy, ...more })
  /** The name of a menu; the same thing with the same abilities shares it. */
  const menu = (name, groups) => {
    menus[name] ??= groups.map((group) => group.filter(Boolean).map(entry)).filter(({ length }) => length)
    return name
  }
  const always = { enabled: true }
  const nuget = ['nuget', tr('Administrar paquetes NuGet…', 'Manage NuGet Packages…'), always]
  const addReference = ['reference', tr('Agregar referencia de proyecto…', 'Add Project Reference…'), always]
  const add = (id, node, more) => {
    nodes.set(id, node)
    items.push({ id, selected: id === focus, ...more })
  }
  const shownFramework = new Set(projects.filter((one) => !one.missing).map(({ framework }) => framework)).size > 1

  function inside(one, folder, depth) {
    const { folders: within, files: names, below } = contents(root, folder)
    const place = [additions(one, tr)]
    const kind = kinds(one).join('-')
    for (const name of within) {
      const path = posix.join(folder, name)
      const id = `x:${one.path}|${path}`
      const open = spread.has(id)
      add(id, { kind: 'directory', one, path }, { label: name, depth, open, icon: 'folder', ...(kind && { menu: menu(`directory-${kind}`, place) }) })
      if (open) inside(one, path, depth + 1)
    }
    const file = (name, at) => {
      const path = posix.join(folder, name)
      const id = `y:${one.path}|${path}`
      const under = below.get(name)
      const open = under && spread.has(id)
      add(id, { kind: 'file', one, path }, { label: name, depth: at, ...(under && { open }), icon: 'file' })
      if (open) for (const other of under) file(other, at + 1)
    }
    for (const name of names) file(name, depth)
  }

  function dependencies(one, depth) {
    const id = `d:${one.path}`
    const open = spread.has(id)
    const able = !one.classic
    add(id, { kind: 'dependencies', one }, {
      label: one.classic ? tr('Referencias', 'References') : tr('Dependencias', 'Dependencies'),
      depth,
      open,
      icon: 'database',
      menu: menu(able ? 'dependencies' : 'dependencies-classic', [[able && addReference, nuget]]),
    })
    if (!open) return
    const group = (letter, label, list, leaf, entries) => {
      if (!list.length) return
      const at = `g:${letter}:${one.path}`
      const spreads = !shut.has(at)
      add(at, { kind: 'group', one }, { label, depth: depth + 1, open: spreads, icon: 'folder', ...(entries && { menu: menu(`group-${letter}`, [[entries]]) }) })
      if (spreads) list.forEach(leaf)
    }
    const confirm = tr('¿Quitarlo del proyecto?', 'Remove it from the project?')
    const remove = ['remove', tr('Quitar', 'Remove'), { confirm }]
    group('k', tr('Paquetes', 'Packages'), one.packages, ({ id: name, version }) => {
      const update = ['update', tr('Actualizar a la última versión', 'Update to the Latest Version')]
      add(`k:${one.path}:${name}`, { kind: 'package', one, name }, {
        label: name,
        detail: version,
        depth: depth + 2,
        icon: 'database',
        menu: able ? menu('package', [[update, remove], [nuget]]) : menu('package-classic', [[nuget]]),
      })
    }, nuget)
    group('r', tr('Proyectos', 'Projects'), one.references, (path) => {
      add(`r:${one.path}:${path}`, { kind: 'reference', one, name: path }, {
        label: posix.basename(path).replace(/\.\w+$/, ''),
        depth: depth + 2,
        icon: 'server',
        ...(able && { menu: menu('reference', [[remove]]) }),
      })
    }, able && addReference)
    group('a', tr('Ensamblados', 'Assemblies'), one.assemblies, (name) => {
      add(`a:${one.path}:${name}`, { kind: 'assembly', one, name }, { label: name, depth: depth + 2, icon: 'file', dim: true })
    })
  }

  function branch(one, depth) {
    const id = `p:${one.path}`
    const open = spread.has(id)
    const runs = one.runs && !missing(one)
    const tests = one.tests && !missing(one, 'test')
    const able = [runs && 'run', tests && 'test', one.classic && 'classic', one.missing && 'missing', ...kinds(one)]
    const act = (kind, label, icon) => ({ id: `${kind}:${one.path}`, label, icon, enabled: !busy })
    const build = [
      ['build', tr('Compilar', 'Build')],
      ['rebuild', tr('Recompilar', 'Rebuild')],
      ['clean', tr('Limpiar', 'Clean')],
    ]
    const groups = [
      build,
      [['publish', tr('Publicar…', 'Publish…'), always]],
      [...additions(one, tr), !one.classic && addReference],
      [nuget, !one.classic && ['secrets', tr('Administrar secretos de usuario', 'Manage User Secrets'), always]],
      [
        one.runs && ['startup', tr('Establecer como proyecto de inicio', 'Set as Startup Project'), always],
        runs && ['run', tr('Iniciar sin depurar', 'Start Without Debugging')],
        tests && ['test', tr('Ejecutar pruebas', 'Run Tests')],
      ],
      [files && ['edit', tr('Editar archivo de proyecto', 'Edit Project File'), always]],
    ]
    add(id, { kind: 'project', one }, {
      label: one.name,
      detail: one.missing ? tr('no se encontró', 'not found') : shownFramework ? one.framework : '',
      depth,
      open: one.missing ? undefined : open,
      strong: one.path === startup,
      dim: one.missing,
      icon: one.tests ? 'check' : one.web ? 'server' : one.runs ? 'console' : 'table',
      ...(!one.missing && { menu: menu(['project', ...able].filter(Boolean).join('-'), groups) }),
      actions: one.missing
        ? []
        : [
            ...(kinds(one).length ? [{ id: `new:${one.path}`, label: tr('Archivo nuevo', 'New file'), icon: 'add' }] : []),
            act('build', tr('Compilar', 'Build'), 'check'),
            ...(runs ? [act('run', tr('Ejecutar', 'Run'), 'play')] : []),
            ...(tests ? [act('test', tr('Probar', 'Test'), 'play')] : []),
          ],
    })
    if (!open || one.missing) return
    dependencies(one, depth + 1)
    if (files) inside(one, posix.dirname(one.path), depth + 1)
  }

  let base = 0
  if (title) {
    const there = projects.filter((one) => !one.missing).length
    const many = projects.length === 1 ? tr('proyecto', 'project') : tr('proyectos', 'projects')
    const of = there === projects.length ? `${there} ${many}` : tr(`${there} de ${projects.length}`, `${there} of ${projects.length}`)
    const groups = [
      [
        ['build', tr('Compilar solución', 'Build Solution')],
        ['rebuild', tr('Recompilar solución', 'Rebuild Solution')],
        ['clean', tr('Limpiar solución', 'Clean Solution')],
      ],
      [
        ['restore', tr('Restaurar paquetes NuGet', 'Restore NuGet Packages')],
        ['nuget', tr('Administrar paquetes NuGet para la solución…', 'Manage NuGet Packages for Solution…'), always],
      ],
      [['project', tr('Agregar nuevo proyecto…', 'Add New Project…'), always]],
      [['test', tr('Ejecutar todas las pruebas', 'Run All Tests')]],
      [files && ['edit', tr('Editar archivo de solución', 'Edit Solution File'), always]],
    ]
    const name = title.replace(/\.slnx?$/i, '')
    add('s:', { kind: 'solution' }, {
      label: `${tr('Solución', 'Solution')} '${posix.basename(name)}'`,
      detail: of,
      depth: 0,
      open: !shut.has('s:'),
      menu: menu('solution', groups),
    })
    if (shut.has('s:')) return { items, menus, nodes }
    base = 1
  }
  const folderOf = ({ path }) => folders.get(path) ?? ''
  const order = [...projects].sort((a, b) => folderOf(a).localeCompare(folderOf(b)) || a.name.localeCompare(b.name))
  const seen = new Set()
  for (const one of order) {
    const parts = folderOf(one).split('/').filter(Boolean)
    const parents = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
    parents.forEach((path, depth) => {
      if (seen.has(path) || parents.slice(0, depth).some((above) => shut.has(`f:${above}`))) return
      seen.add(path)
      const entries = [[['project', tr('Agregar nuevo proyecto…', 'Add New Project…'), always]]]
      add(`f:${path}`, { kind: 'folder' }, {
        label: posix.basename(path),
        depth: base + depth,
        open: !shut.has(`f:${path}`),
        icon: 'folder',
        menu: menu('folder', entries),
      })
    })
    if (!parents.some((path) => shut.has(`f:${path}`))) branch(one, base + parents.length)
  }
  return { items: items.slice(0, MOST_ITEMS), menus, nodes }
}
