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

/** The classic projects among `paths` and those they reference. */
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
  return [...seen.values()].filter(({ classic }) => classic)
}

/** Has NuGet download exact packages, with the sources that apply in `from`, and gives the folder
 * where it keeps them. */
async function download(step, packages, from) {
  const versions = new Map()
  for (const { id, version } of packages) {
    // Anything else could be read as something of MSBuild.
    if (!/^[\w.-]+$/.test(id) || !/^\d[\w.+-]*$/.test(version)) continue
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
    await step('dotnet', ['restore', file, `-p:RestoreRootConfigDirectory=${from}`, '-nologo', '-v:minimal'])
    const { packageFolders } = JSON.parse(readFileSync(join(place, 'obj', 'project.assets.json'), 'utf8'))
    return Object.keys(packageFolders)[0]
  } finally {
    rmSync(place, { recursive: true, force: true })
  }
}

/** The folder of a package where NuGet keeps it: `1.2.0.0` is in `1.2.0`. */
function kept(cache, { id, version }) {
  const [numbers, ...label] = version.split('+')[0].split('-')
  const parts = numbers.split('.').map((one) => String(Number(one)))
  while (parts.length < 3) parts.push('0')
  if (parts.length === 4 && parts[3] === '0') parts.pop()
  return join(cache, id.toLowerCase(), [parts.join('.'), ...label].join('-').toLowerCase())
}

/** What makes the MSBuild of the SDK read these projects, also when it builds nothing. */
export const SDK_ARGS = [
  `-p:CustomBeforeMicrosoftCommonTargets=${fileURLToPath(new URL('framework.targets', import.meta.url))}`,
  // Empty, web projects do not import what publishes them, which only Visual Studio has.
  '-p:VSToolsPath=',
]

/** What building these projects needs, already downloaded: packages of `packages.config` go to
 * `packages`, beside the solution, where the projects look for them. Gives the arguments of MSBuild.
 * Throws when a project is of a kind that would be built wrong. */
export async function prepare({ root, step, say, solution, paths }) {
  const projects = reached(root, paths)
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
  const frameworks = new Set(projects.map(({ framework }) => framework.replace('.NET Framework ', '')).filter((one) => VERSIONS.includes(one)))
  const references = [...frameworks].map((one) => ({ id: `Microsoft.NETFramework.ReferenceAssemblies.net${one.replace(/\./g, '')}`, version: REFERENCES }))
  if (!listed.length && !references.length) return []
  const cache = await download(step, [...listed, ...references], beside)
  for (const one of listed) {
    const from = kept(cache, one)
    const to = join(beside, 'packages', `${one.id}.${one.version}`)
    if (existsSync(to) || !existsSync(from)) continue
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
  return [
    `-p:Pr00fviewPackages=${cache.replace(/[\\/]$/, '')}`,
    `-p:Pr00fviewReferences=${REFERENCES}`,
  ]
}

/** The program that runs tests of .NET Framework, which Mono can start. */
export async function testRunner(step, from) {
  const cache = await download(step, [RUNNER], from)
  return join(kept(cache, RUNNER), 'tools', 'net462', 'Common7', 'IDE', 'Extensions', 'TestPlatform', 'vstest.console.exe')
}
