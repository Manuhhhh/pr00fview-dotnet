// The solutions of a folder and what their projects declare, read from their files. Nothing of
// MSBuild is evaluated: a value with `$(…)` or a condition is taken as written.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, posix } from 'node:path'

const SKIPPED = new Set(['bin', 'obj', 'node_modules', 'packages', 'artifacts'])
const DEPTH = 8
const MOST = 500
const PROJECT = /\.(?:cs|fs|vb)proj$/i
const WEB_PROJECT = '349c5851-65df-11da-9384-00065b846f21'
const WPF_PROJECT = '{60dc8134-eba5-43b8-bcc9-bb4bc16c2548}'

/** The text of a file without its mark of UTF-8, or empty when it cannot be read. */
export function read(file) {
  try {
    return readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  } catch {
    return ''
  }
}

const slashes = (path) => path.replace(/\\/g, '/')
const uncommented = (xml) => xml.replace(/<!--[\s\S]*?-->/g, '')
const unescaped = (text) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

function attribute(tag, name) {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
  return found ? unescaped(found[1] ?? found[2]) : undefined
}

function property(xml, name) {
  const found = new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(xml)
  return found ? unescaped(found[1].trim()) : ''
}

/** The items called `name`, each with its attributes and what it holds. */
function items(xml, name) {
  const all = new RegExp(`<${name}\\s((?:"[^"]*"|'[^']*'|[^>"'])*?)(?:/>|>([\\s\\S]*?)</${name}>)`, 'g')
  return [...xml.matchAll(all)].map(([, tag, body = '']) => ({ tag, body }))
}

/** Paths of the solutions and projects below `root`, with `/`: solutions first and, of
 * them, the ones closest to `root`. */
export function find(root) {
  const found = []
  const visit = (folder, depth) => {
    let entries
    try {
      entries = readdirSync(join(root, folder), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (found.length >= MOST) return
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isFile() && (/\.slnx?$/i.test(entry.name) || PROJECT.test(entry.name))) found.push(path)
      else if (entry.isDirectory() && depth < DEPTH) {
        if (!SKIPPED.has(entry.name) && !entry.name.startsWith('.')) visit(path, depth + 1)
      }
    }
  }
  visit('', 0)
  const depth = (path) => (PROJECT.test(path) ? 1_000 : path.split('/').length)
  return found.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
}

/** The projects of the text of a `.sln`, as `{path, folder}`, and its configurations. */
function oldSolution(text) {
  const entries = new Map()
  const line = /^Project\("[^"]*"\)\s*=\s*"([^"]*)",\s*"([^"]*)",\s*"([^"]*)"/gm
  for (const [, name, path, id] of text.matchAll(line)) entries.set(id.toUpperCase(), { name, path: slashes(path) })
  const parents = new Map()
  const nested = /GlobalSection\(NestedProjects\)[^\n]*\n([\s\S]*?)EndGlobalSection/.exec(text)?.[1] ?? ''
  for (const [, child, parent] of nested.matchAll(/(\{[^}]+\})\s*=\s*(\{[^}]+\})/g)) {
    parents.set(child.toUpperCase(), parent.toUpperCase())
  }
  const folder = (id) => {
    const names = []
    // A damaged file could name a folder as its own parent.
    for (let at = parents.get(id); at && names.length < 20; at = parents.get(at)) {
      names.unshift(entries.get(at)?.name ?? '')
    }
    return names.join('/')
  }
  const platforms = /GlobalSection\(SolutionConfigurationPlatforms\)[^\n]*\n([\s\S]*?)EndGlobalSection/.exec(text)
  const configurations = [...(platforms?.[1] ?? '').matchAll(/^\s*([^|=\r\n]+)\|/gm)].map((found) => found[1].trim())
  const projects = [...entries]
    .filter(([, { path }]) => PROJECT.test(path))
    .map(([id, { path }]) => ({ path, folder: folder(id) }))
  return { projects, configurations }
}

/** The same of a `.slnx`. */
function newSolution(text) {
  const xml = uncommented(text)
  const projects = []
  let folder = ''
  for (const [, close, name, tag] of xml.matchAll(/<(\/?)(Folder|Project)\b((?:"[^"]*"|[^>"])*)>/g)) {
    if (name === 'Folder') folder = close || tag.endsWith('/') ? '' : (attribute(tag, 'Name') ?? '').replace(/^\/|\/$/g, '')
    else if (!close) {
      const path = slashes(attribute(tag, 'Path') ?? '')
      if (PROJECT.test(path)) projects.push({ path, folder })
    }
  }
  const configurations = items(xml, 'BuildType').flatMap(({ tag }) => attribute(tag, 'Name') ?? [])
  return { projects, configurations }
}

/** What a solution holds, or a project by itself: `{projects: [{path, folder}], configurations}`
 * with paths from `root`. */
export function solution(root, path) {
  if (PROJECT.test(path)) return { projects: [{ path, folder: '' }], configurations: ['Debug', 'Release'] }
  const text = read(join(root, path))
  const { projects, configurations } = path.toLowerCase().endsWith('x') ? newSolution(text) : oldSolution(text)
  const from = posix.dirname(path)
  return {
    projects: projects.map((project) => ({ ...project, path: posix.join(from, project.path) })),
    configurations: configurations.length ? [...new Set(configurations)] : ['Debug', 'Release'],
  }
}

/** Of what `find` gave, what is worth opening: the solutions, and the projects in none of them. */
export function openable(root, found) {
  const solutions = found.filter((path) => !PROJECT.test(path))
  // As Windows compares them: a solution may write a path with other capitals.
  const inside = new Set(solutions.flatMap((path) => solution(root, path).projects.map((one) => one.path.toLowerCase())))
  return found.filter((path) => !inside.has(path.toLowerCase()))
}

/** The text of the file `name` closest to `folder`, going up to `root`. */
function above(root, folder, name) {
  for (let at = folder; ; at = posix.dirname(at)) {
    const file = join(root, at, name)
    if (existsSync(file)) return uncommented(read(file))
    if (at === '.' || at === '/' || at.startsWith('..')) return ''
  }
}

/** The profiles that `dotnet run` can start, in the order they are written. */
function profiles(folder) {
  for (const place of ['Properties', 'My Project']) {
    const text = read(join(folder, place, 'launchSettings.json'))
    if (!text) continue
    try {
      const all = JSON.parse(text.replace(/^\s*\/\/.*$/gm, '')).profiles ?? {}
      return Object.keys(all).filter((name) => ['Project', 'Executable'].includes(all[name]?.commandName))
    } catch {
      return []
    }
  }
  return []
}

function published(folder) {
  for (const place of ['Properties', 'My Project']) {
    try {
      const files = readdirSync(join(folder, place, 'PublishProfiles'))
      return files.filter((file) => file.endsWith('.pubxml')).map((file) => basename(file, '.pubxml'))
    } catch {
      // This project has none there.
    }
  }
  return []
}

/** The packages that a project of the old format lists in `packages.config`. */
export function oldPackages(root, path) {
  const listed = uncommented(read(join(root, posix.dirname(path), 'packages.config')))
  return items(listed, 'package').flatMap(({ tag }) => {
    const id = attribute(tag, 'id')
    return id ? [{ id, version: attribute(tag, 'version') ?? '' }] : []
  })
}

/** The project of C# that `folder`, relative to `root`, belongs to: the closest above, or `''`. */
export function owner(root, folder) {
  if (/^(?:\.\.(?:\/|$)|\/)/.test(posix.normalize(folder || '.'))) return ''
  for (let at = posix.normalize(folder || '.'); ; at = posix.dirname(at)) {
    let files = []
    try {
      files = readdirSync(join(root, at)).filter((file) => /\.csproj$/i.test(file)).sort()
    } catch {
      // The folder may not be there yet.
    }
    if (files.length) return posix.join(at, files[0])
    if (at === '.') return ''
  }
}

/** What a project declares. `classic` is one of .NET Framework in its old format, for which the
 * SDK alone is not enough. */
export function project(root, path) {
  const folder = posix.dirname(path)
  const xml = uncommented(read(join(root, path)))
  const common = above(root, folder, 'Directory.Build.props')
  const value = (name) => property(xml, name) || property(common, name)
  const opening = /<Project\b([^>]*)>/.exec(xml)?.[1] ?? ''
  const sdk =
    attribute(opening, 'Sdk') ??
    /<(?:Sdk\s[^>]*?Name|Import\s[^>]*?Sdk)="([^"]+)"/.exec(xml)?.[1]
  const classic = sdk === undefined && xml !== ''

  const central = new Map()
  for (const { tag } of items(above(root, folder, 'Directory.Packages.props'), 'PackageVersion')) {
    central.set((attribute(tag, 'Include') ?? '').toLowerCase(), attribute(tag, 'Version') ?? '')
  }
  const packages = items(xml, 'PackageReference').flatMap(({ tag, body }) => {
    const id = attribute(tag, 'Include')
    if (!id) return []
    const version = attribute(tag, 'VersionOverride') ?? attribute(tag, 'Version') ?? property(body, 'Version')
    return [{ id, version: version || central.get(id.toLowerCase()) || '' }]
  })
  packages.push(...oldPackages(root, path))

  const assemblies = items(xml, 'Reference').flatMap(({ tag }) => attribute(tag, 'Include')?.split(',')[0] ?? [])
  const named = [...packages.map(({ id }) => id), ...assemblies, sdk ?? ''].join('\n')
  const web = classic
    ? value('ProjectTypeGuids').toLowerCase().includes(WEB_PROJECT)
    : /^Microsoft\.NET\.Sdk\.(?:Web|BlazorWebAssembly)\b/.test(sdk ?? '')
  const program = /^(?:win)?exe$/i.test(value('OutputType')) || /^Microsoft\.NET\.Sdk\.Worker\b/.test(sdk ?? '')
  const tests =
    /^true$/i.test(value('IsTestProject')) ||
    /^(?:Microsoft\.NET\.Test\.Sdk|MSTest(?:\.Sdk(?:\/.*)?|\.TestFramework)?|NUnit(?:\.Framework)?|xunit(?:\.v3|\.core)?|Microsoft\.VisualStudio\.(?:QualityTools\.UnitTestFramework|TestPlatform\.TestFramework))$/im.test(named)
  const written = value('TargetFramework') || value('TargetFrameworks') || value('TargetFrameworkVersion')
  return {
    path,
    name: basename(path).replace(PROJECT, ''),
    classic,
    framework: classic ? `.NET Framework ${written.replace(/^v/, '')}`.trim() : written.replace(/;/g, ', '),
    many: !classic && !value('TargetFramework') && value('TargetFrameworks').includes(';'),
    web,
    wpf: classic && value('ProjectTypeGuids').toLowerCase().includes(WPF_PROJECT),
    /** One that can have controllers. */
    server: !classic && /^Microsoft\.NET\.Sdk\.Web\b/.test(sdk ?? ''),
    namespace: value('RootNamespace'),
    languageVersion: value('LangVersion'),
    tests,
    runs: web || (program && !(classic && tests)),
    port: /^\d+$/.exec(value('DevelopmentServerPort'))?.[0] || /:(\d+)/.exec(value('IISUrl'))?.[1] || '',
    secrets: value('UserSecretsId') !== '',
    references: items(xml, 'ProjectReference').flatMap(({ tag }) => {
      const to = attribute(tag, 'Include')
      return to ? [posix.join(folder, slashes(to))] : []
    }),
    assemblies: classic ? assemblies : [],
    packages,
    profiles: profiles(join(root, folder)),
    publish: published(join(root, folder)),
  }
}


