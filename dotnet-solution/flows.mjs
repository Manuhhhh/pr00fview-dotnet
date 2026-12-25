// What each button does, as steps that `step(program, args, options)` runs one after another. A
// step gives what it printed and throws when it fails. Paths are relative to the workspace.
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { prepare, SDK_ARGS, testRunner } from './framework.mjs'
import { packageHealth, json } from './output.mjs'

const dotnet = 'dotnet'

/** Where Visual Studio, or its Build Tools, put what classic projects need. Windows only. */
export async function visualStudio(step, env = process.env) {
  const installer = join(env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer')
  const vswhere = join(installer, 'vswhere.exe')
  if (!existsSync(vswhere)) return { msbuild: '', vstest: '', iis: '' }
  const first = async (pattern) => {
    const args = ['-latest', '-products', '*', '-utf8', '-find', pattern]
    const said = await step(vswhere, args, { quiet: true })
    return said.split(/\r?\n/).find((line) => line.trim())?.trim() ?? ''
  }
  const iis = join(env.ProgramFiles ?? 'C:\\Program Files', 'IIS Express', 'iisexpress.exe')
  return {
    msbuild: await first('MSBuild\\**\\Bin\\MSBuild.exe'),
    vstest: await first('Common7\\IDE\\Extensions\\TestPlatform\\vstest.console.exe'),
    iis: existsSync(iis) ? iis : '',
  }
}

/** What keeps a project from starting, or its tests from running, where there is no Visual Studio;
 * nothing when it can. */
export function obstacle(project, mono, say, what = 'run') {
  if (!project.classic) return ''
  if (what === 'run' && project.web) {
    return say(
      `${project.name} es un sitio de .NET Framework: ejecutarlo necesita Windows con IIS Express. Acá se puede compilar.`,
      `${project.name} is a site of .NET Framework: running it needs Windows with IIS Express. It can be built here.`,
    )
  }
  if (mono) return ''
  return say(
    `${project.name} es de .NET Framework: para ejecutarlo o probarlo acá, instalá Mono. Compilar no lo necesita.`,
    `${project.name} is of .NET Framework: to run or test it here, install Mono. Building does not need it.`,
  )
}

/** The flows for a workspace. `tools` are those of `visualStudio` or, on other systems,
 * `{sdk: true, mono}`; `say` puts a sentence in the language of the user. */
export function flows({ root, step, tools, say }) {
  const need = async (name) => {
    const found = (await tools())[name]
    if (found) return found
    const missing = {
      msbuild: say(
        'Los proyectos de .NET Framework necesitan Windows con Visual Studio o sus Build Tools.',
        'Projects of .NET Framework need Windows with Visual Studio or its Build Tools.',
      ),
      vstest: say('Falta vstest.console.exe, de Visual Studio.', 'vstest.console.exe, of Visual Studio, is missing.'),
      iis: say('Falta IIS Express, de Visual Studio.', 'IIS Express, of Visual Studio, is missing.'),
    }
    throw new Error(missing[name])
  }
  /** Old packages are looked for beside the solution, also when only a project is built. */
  const beside = (target) => `${resolve(root, posix.dirname(target.solution))}${process.platform === 'win32' ? '\\' : '/'}`
  const elsewhere = async () => (await tools()).sdk
  /** MSBuild with its first arguments. */
  const builder = async () => ((await elsewhere()) ? [dotnet, 'msbuild', ...SDK_ARGS] : [await need('msbuild')])
  const msbuild = async (target, goals, more = [], options) => {
    const [program, ...first] = await builder()
    return step(
      program,
      [...first, target.path, `-t:${goals}`, `-p:SolutionDir=${beside(target)}`, '-nologo', '-m', '-nr:false', '-v:minimal', ...more],
      options,
    )
  }
  /** Gets what the build needs, and gives the arguments with which it finds it. */
  async function restoreClassic(target) {
    if (!(await elsewhere())) {
      await msbuild(target, 'Restore', ['-p:RestorePackagesConfig=true'])
      return []
    }
    const paths = target.path === target.solution ? target.projects.map(({ path }) => path) : [target.path]
    const more = await prepare({ root, step, say, solution: target.solution, paths })
    // Only the modern ones have something left to restore.
    if (target.projects.some(({ classic }) => !classic)) await msbuild(target, 'Restore')
    return more
  }
  const chosen = (configuration) => ['-c', configuration]

  /** The program or library that a classic project builds. */
  async function builtBy(target, project, configuration) {
    const args = [project.path, '-getProperty:TargetPath', `-p:Configuration=${configuration}`]
    const [program, ...first] = await builder()
    const said = await step(program, [...first, ...args, `-p:SolutionDir=${beside(target)}`, '-nologo'], { quiet: true })
    return said.trim()
  }

  // A target is `{path, solution, classic, projects}`: a solution, or one project of it.
  async function build(target, configuration, again = false) {
    if (!target.classic) {
      return step(dotnet, ['build', target.path, ...chosen(configuration), ...(again ? ['--no-incremental'] : [])])
    }
    const more = await restoreClassic(target)
    return msbuild(target, again ? 'Rebuild' : 'Build', [`-p:Configuration=${configuration}`, ...more])
  }

  async function classicTests(target, project, built) {
    const args = [...built, '/Logger:console;verbosity=normal']
    const { sdk, mono } = await tools()
    if (!sdk) return [await need('vstest'), args]
    const missing = obstacle(project, mono, say, 'test')
    if (missing) throw new Error(missing)
    return [mono, [await testRunner(step, beside(target)), ...args]]
  }

  return {
    build,
    clean: (target, configuration) =>
      target.classic
        ? msbuild(target, 'Clean', [`-p:Configuration=${configuration}`])
        : step(dotnet, ['clean', target.path, ...chosen(configuration)]),
    restore: (target) => (target.classic ? restoreClassic(target) : step(dotnet, ['restore', target.path])),

    async test(target, configuration) {
      if (!target.classic) return step(dotnet, ['test', target.path, ...chosen(configuration)])
      await build(target, configuration)
      const tests = target.projects.filter((project) => project.tests)
      const old = []
      for (const project of tests.filter(({ classic }) => classic)) old.push(await builtBy(target, project, configuration))
      // One that fails does not keep the others from running.
      const failed = []
      const all = tests.filter(({ classic }) => !classic).map(({ path }) => [dotnet, ['test', path, ...chosen(configuration)]])
      const classic = tests.find((project) => project.classic)
      if (classic) all.push(null)
      for (const one of all) {
        try {
          const [program, args] = one ?? (await classicTests(target, classic, old))
          await step(program, args)
        } catch (error) {
          if (error.stopped) throw error
          failed.push(error)
        }
      }
      if (failed.length) throw failed[0]
      if (!all.length) throw new Error(say('No hay proyectos de tests.', 'There are no test projects.'))
    },

    async run(target, project, configuration, { profile = '', watch = false } = {}) {
      if (!project.classic) {
        const more = [...chosen(configuration), ...(profile ? ['--launch-profile', profile] : [])]
        if (watch) return step(dotnet, ['watch', '--non-interactive', '--project', project.path, 'run', ...more])
        return step(dotnet, ['run', '--project', project.path, ...more])
      }
      const { sdk, mono } = await tools()
      const missing = sdk && obstacle(project, mono, say)
      if (missing) throw new Error(missing)
      await build({ ...target, path: project.path, projects: [project] }, configuration)
      if (!project.web) {
        const program = await builtBy(target, project, configuration)
        return sdk ? step(mono, [program]) : step(program, [])
      }
      // IIS finds nothing below a short name, such as `C:\Users\SOMEON~1`.
      const folder = realpathSync.native(resolve(root, posix.dirname(project.path)))
      return step(await need('iis'), [`/path:${folder}`, `/port:${project.port || '8080'}`, '/systray:false'])
    },

    async publish(target, project, configuration, { profile = '', runtime = '', own = false, single = false, folder = '' }) {
      if (project.classic) {
        if (await elsewhere()) {
          throw new Error(say('Publicar proyectos de .NET Framework necesita Windows con Visual Studio.', 'Publishing projects of .NET Framework needs Windows with Visual Studio.'))
        }
        const own_folder = resolve(root, folder || posix.join(posix.dirname(project.path), 'bin', 'publish'))
        const place = profile
          ? [`-p:PublishProfile=${profile}`]
          : ['-p:WebPublishMethod=FileSystem', '-p:DeployDefaultTarget=WebPublish', `-p:publishUrl=${own_folder}`]
        await restoreClassic({ ...target, path: project.path })
        return msbuild({ ...target, path: project.path }, 'Build', [
          `-p:Configuration=${configuration}`,
          '-p:DeployOnBuild=true',
          ...place,
        ])
      }
      const args = ['publish', project.path, ...chosen(configuration)]
      if (profile) return step(dotnet, [...args, `-p:PublishProfile=${profile}`])
      if (runtime) args.push('-r', runtime, own ? '--self-contained' : '--no-self-contained')
      if (runtime && single) args.push('-p:PublishSingleFile=true')
      if (folder) args.push('-o', folder)
      return step(dotnet, args)
    },

    addPackage: (project, id, version = '') =>
      step(dotnet, ['add', project, 'package', id, ...(version ? ['--version', version] : [])]),
    removePackage: (project, id) => step(dotnet, ['remove', project, 'package', id]),
    addReference: (project, to) => step(dotnet, ['add', project, 'reference', to]),
    removeReference: (project, to) => step(dotnet, ['remove', project, 'reference', to]),

    /** Asks the sources of NuGet about the packages of the projects it can: not the classic ones. */
    async health(target) {
      const modern = target.projects.filter(({ classic }) => !classic).map(({ path }) => path)
      const reports = []
      for (const path of target.classic ? modern : [target.path]) {
        await step(dotnet, ['restore', path])
        for (const asked of [['--outdated'], ['--vulnerable', '--include-transitive'], ['--deprecated']]) {
          const said = await step(dotnet, ['list', path, 'package', ...asked, '--format', 'json'], { quiet: true })
          const report = json(said)
          if (!report) throw new Error(said.trim() || say('NuGet no respondió.', 'NuGet did not answer.'))
          reports.push(report)
        }
      }
      return packageHealth(reports)
    },
    search: (text) =>
      step(dotnet, ['package', 'search', text, '--take', '30', '--format', 'json'], { quiet: true }),

    templates: () => step(dotnet, ['new', 'list', '--type', 'project', '--columns-all'], { quiet: true }),
    /** Creates a project and adds it to a solution, which is created when there is none. */
    async create({ template, language, name, folder, solution, fresh }) {
      const place = join(root, folder)
      if (existsSync(place) && readdirSync(place).length) {
        throw new Error(say(`La carpeta ${folder} no está vacía.`, `The folder ${folder} is not empty.`))
      }
      await step(dotnet, ['new', template, '-n', name, '-o', folder, ...(language ? ['--language', language] : [])])
      const made = readdirSync(place).find((file) => /\.(?:cs|fs|vb)proj$/.test(file))
      if (!made || !(solution || fresh)) return ''
      let to = solution
      if (!to) {
        await step(dotnet, ['new', 'sln', '-n', fresh])
        to = readdirSync(root).find((file) => file === `${fresh}.slnx` || file === `${fresh}.sln`)
      }
      await step(dotnet, ['sln', to, 'add', posix.join(folder, made)])
      return to
    },

    startSecrets: (project) => step(dotnet, ['user-secrets', 'init', '--project', project]),
    secrets: (project) => step(dotnet, ['user-secrets', 'list', '--json', '--project', project], { quiet: true }),
    // Through its input: other programs can read the arguments of a command.
    setSecret: (project, name, value) =>
      step(dotnet, ['user-secrets', 'set', '--project', project], { input: JSON.stringify({ [name]: value }) }),
    removeSecret: (project, name) => step(dotnet, ['user-secrets', 'remove', name, '--project', project]),
  }
}
