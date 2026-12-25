// Projects of .NET Framework in their old format where there is no Visual Studio: the MSBuild of the
// SDK compiles them with the assemblies that Microsoft publishes in NuGet, and Mono runs them.
import { accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { oldPackages, project } from './solution.mjs'

const REFERENCES = '1.0.3'
const RUNNER = { id: 'Microsoft.TestPlatform', version: '17.14.1' }
const VERSIONS = ['2.0', '3.5', '4.0', '4.5', '4.5.1', '4.5.2', '4.6', '4.6.1', '4.6.2', '4.7', '4.7.1', '4.7.2', '4.8', '4.8.1']

/** Where Mono is, or nothing. */
export function findMono(env = process.env) {
  for (const folder of (env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(folder)) continue
    const file = join(folder, 'mono')
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {
      // It is not in this one.
    }
  }
  return ''
}

/** The projects among `paths` and those they reference. */
function reached(root, paths) {
  const seen = new Map()
  const left = [...paths]
  while (left.length) {
    const path = left.pop()
    if (seen.has(path)) continue
    const one = project(root, path)
    seen.set(path, one)
    left.push(...one.references)
  }
  return [...seen.values()]
}

/** Has NuGet download exact packages, with the sources that apply in `from`, and gives the folders
 * where it keeps them. */
async function download(step, packages, from) {
  const versions = new Map()
  for (const { id, version } of packages) {
    const known = versions.get(id.toLowerCase()) ?? { id, all: new Set() }
    known.all.add(`[${version}]`)
    versions.set(id.toLowerCase(), known)
  }
  const asked = [...versions.values()].map(({ id, all }) => `<PackageDownload Include="${id}" Version="${[...all].join(';')}" />`)
  const place = mkdtempSync(join(tmpdir(), 'pr00fview-packages-'))
  try {
    const file = join(place, 'packages.csproj')
    writeFileSync(
      file,
      `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework></PropertyGroup><ItemGroup>${asked.join('')}</ItemGroup></Project>\n`,
    )
    // Empty, so that none is looked for in the folders above, which others may write in.
    for (const name of ['Directory.Build.props', 'Directory.Build.targets', 'Directory.Packages.props']) {
      writeFileSync(join(place, name), '<Project />\n')
    }
    await step('dotnet', ['restore', file, `-p:RestoreRootConfigDirectory=${from}`, '-nologo', '-v:minimal'])
    const { packageFolders } = JSON.parse(readFileSync(join(place, 'obj', 'project.assets.json'), 'utf8'))
    return Object.keys(packageFolders)
  } finally {
    rmSync(place, { recursive: true, force: true })
  }
}

/** The folder of a package where NuGet keeps it, `1.2.0.0` in `1.2.0`. */
function kept(caches, { id, version }, say) {
  const [numbers, ...label] = version.split('+')[0].split('-')
  const parts = numbers.split('.').map((one) => String(Number(one)))
  while (parts.length < 3) parts.push('0')
  if (parts.length === 4 && parts[3] === '0') parts.pop()
  const inside = join(id.toLowerCase(), [parts.join('.'), ...label].join('-').toLowerCase())
  const found = caches.map((cache) => join(cache, inside)).find(existsSync)
  if (!found) throw new Error(say(`NuGet no dejó el paquete ${id} ${version}.`, `NuGet did not leave the package ${id} ${version}.`))
  return found
}

/** What makes the MSBuild of the SDK read these projects, also when it builds nothing. */
export const SDK_ARGS = [
  `-p:CustomBeforeMicrosoftCommonTargets=${fileURLToPath(new URL('framework.targets', import.meta.url))}`,
  // Empty, web projects do not import what publishes them, which only Visual Studio has.
  '-p:VSToolsPath=',
]

/** What building these projects needs, already downloaded: packages of `packages.config` go to
 * `packages`, beside the solution, where the projects look for them. Gives the arguments of MSBuild
 * and whether it has something left to restore.
 * Throws when a project is of a kind that would be built wrong. */
export async function prepare({ root, step, say, solution, paths }) {
  const all = reached(root, paths)
  const projects = all.filter(({ classic }) => classic)
  const modern = projects.length < all.length
  for (const { name, wpf, path, packages } of projects) {
    if (wpf) throw new Error(say(`${name} es de WPF: solo se compila en Windows con Visual Studio.`, `${name} is a WPF project: it only builds on Windows with Visual Studio.`))
    if (packages.length > oldPackages(root, path).length) {
      throw new Error(
        say(
          `${name} usa PackageReference en el formato viejo: solo se compila en Windows con Visual Studio.`,
          `${name} uses PackageReference in the old format: it only builds on Windows with Visual Studio.`,
        ),
      )
    }
  }
  const beside = resolve(root, posix.dirname(solution))
  const listed = projects.flatMap(({ path }) => oldPackages(root, path))
  for (const { id, version } of listed) {
    // It becomes part of a path and of a project: nothing else may be read there.
    if (/^\w[\w.-]*$/.test(id) && /^\d[\w.+-]*$/.test(version)) continue
    throw new Error(say(`packages.config nombra un paquete que no se entiende: ${id} ${version}`, `packages.config names a package that cannot be read: ${id} ${version}`))
  }
  const frameworks = new Set(projects.map(({ framework }) => framework.replace('.NET Framework ', '')).filter((one) => VERSIONS.includes(one)))
  const references = [...frameworks].map((one) => ({ id: `Microsoft.NETFramework.ReferenceAssemblies.net${one.replace(/\./g, '')}`, version: REFERENCES }))
  if (!listed.length && !references.length) return { args: [], modern }
  const caches = await download(step, [...listed, ...references], beside)
  for (const one of listed) {
    const to = join(beside, 'packages', `${one.id}.${one.version}`)
    if (existsSync(to)) continue
    const from = kept(caches, one, say)
    // Under another name until it is whole: a folder that is there is taken as complete.
    const part = `${to}.part-${process.pid}`
    mkdirSync(join(beside, 'packages'), { recursive: true })
    try {
      cpSync(from, part, { recursive: true })
      renameSync(part, to)
    } finally {
      rmSync(part, { recursive: true, force: true })
    }
  }
  const holds = (cache) => existsSync(join(cache, references[0]?.id.toLowerCase() ?? ''))
  const cache = (caches.find(holds) ?? caches[0]).replace(/[\\/]$/, '')
  return { args: [`-p:Pr00fviewPackages=${cache}`, `-p:Pr00fviewReferences=${REFERENCES}`], modern }
}

/** The program that runs tests of .NET Framework, which Mono can start. */
export async function testRunner(step, from, say) {
  const caches = await download(step, [RUNNER], from)
  return join(kept(caches, RUNNER, say), 'tools', 'net462', 'Common7', 'IDE', 'Extensions', 'TestPlatform', 'vstest.console.exe')
}
