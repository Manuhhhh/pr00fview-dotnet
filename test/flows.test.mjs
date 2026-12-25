import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { flows } from '../dotnet-solution/flows.mjs'
import { folder } from './folder.mjs'

const TOOLS = { msbuild: 'MSBuild.exe', vstest: 'vstest.exe', iis: 'iis.exe' }

/** The flows with a `step` that only writes down what it is asked. */
function recorded({ root = '/work', found = TOOLS, answer = () => '' } = {}) {
  const ran = []
  const step = async (program, args, options = {}) => {
    ran.push({ line: [program, ...args].join(' '), ...options })
    return answer(program, args)
  }
  return { ran, lines: () => ran.map(({ line }) => line), does: flows({ root, step, tools: async () => found, say: (_, en) => en }) }
}

const modern = { path: 'A/A.csproj', classic: false, tests: true, web: false }
const target = { path: 'S.slnx', solution: 'S.slnx', classic: false, projects: [modern] }
const old = { path: 'O/O.csproj', classic: true, tests: true, web: false }
const mixed = { path: 'S.sln', solution: 'S.sln', classic: true, projects: [modern, old] }

test('modern projects go through dotnet with the chosen configuration', async () => {
  const { does, lines } = recorded()
  await does.build(target, 'Release')
  await does.build(target, 'Release', true)
  await does.run(target, modern, 'Debug', { profile: 'http' })
  await does.run(target, modern, 'Debug', { watch: true })
  await does.publish(target, modern, 'Release', { runtime: 'linux-x64', single: true, folder: 'out' })
  assert.deepEqual(lines(), [
    'dotnet build S.slnx -c Release',
    'dotnet build S.slnx -c Release --no-incremental',
    'dotnet run --project A/A.csproj -c Debug --launch-profile http',
    'dotnet watch --non-interactive --project A/A.csproj run -c Debug',
    'dotnet publish A/A.csproj -c Release -r linux-x64 --no-self-contained -p:PublishSingleFile=true -o out',
  ])
})

test('a solution with classic projects is built by MSBuild and each test by its own tool', async () => {
  const { does, lines } = recorded({ answer: (_, args) => (args.some((one) => one.includes('TargetPath')) ? 'O.dll\r\n' : '') })
  await does.test(mixed, 'Debug')
  const short = lines().map((line) => line.replace(/ -p:SolutionDir=\S+| -nologo| -m| -nr:false| -v:minimal/g, ''))
  assert.deepEqual(short, [
    'MSBuild.exe S.sln -t:Restore -p:RestorePackagesConfig=true',
    'MSBuild.exe S.sln -t:Build -p:Configuration=Debug',
    'MSBuild.exe O/O.csproj -getProperty:TargetPath -p:Configuration=Debug',
    'dotnet test A/A.csproj -c Debug',
    'vstest.exe O.dll /Logger:console;verbosity=normal',
  ])
})

test('tests that fail in one project do not keep the others from running, and it still fails', async () => {
  const { does, lines } = recorded({
    answer(program, args) {
      if (args[0] === 'test') throw new Error('failed tests')
      return 'O.dll'
    },
  })
  await assert.rejects(does.test(mixed, 'Debug'), /failed tests/)
  assert.match(lines().at(-1), /^vstest\.exe/)
})

test('without Visual Studio a classic project says what is missing', async () => {
  const { does, ran } = recorded({ found: { msbuild: '', vstest: '', iis: '' } })
  await assert.rejects(does.build(mixed, 'Debug'), /need Windows with Visual Studio/)
  assert.equal(ran.length, 0)
})

const PACKAGES = (...all) => `<packages>${all.map(([id, version]) => `<package id="${id}" version="${version}" />`).join('')}</packages>`
const CLASSIC = (more = '', items = '') =>
  `<Project ToolsVersion="15.0"><PropertyGroup><TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion>${more}</PropertyGroup><ItemGroup>${items}</ItemGroup></Project>`

/** The flows of a system without Visual Studio, with a NuGet that downloads nothing: its cache is
 * the folder `cache`. `asked` is what it was asked for. */
function sdk(t, files, { mono = '/bin/mono', fail = () => false } = {}) {
  const root = folder(t, files)
  const asked = []
  const answer = (_, args) => {
    if (fail(args)) throw new Error('failed')
    if (args[0] === 'restore' && args[1].endsWith('packages.csproj')) {
      asked.push(readFileSync(args[1], 'utf8'))
      // Nothing of the folders above can change what is downloaded.
      for (const name of ['Directory.Build.props', 'Directory.Build.targets', 'Directory.Packages.props']) {
        assert.ok(existsSync(join(dirname(args[1]), name)), name)
      }
      const place = join(dirname(args[1]), 'obj')
      mkdirSync(place)
      writeFileSync(join(place, 'project.assets.json'), JSON.stringify({ packageFolders: { [`${join(root, 'cache')}/`]: {}, [join(root, 'fallback')]: {} } }))
    }
    return args.includes('-getProperty:TargetPath') ? '/work/O.exe\n' : ''
  }
  return { ...recorded({ root, found: { sdk: true, mono }, answer }), root, asked }
}
const OLD = {
  'sln/S.sln': '',
  'sln/O/O.csproj': CLASSIC('', '<ProjectReference Include="..\\L\\L.csproj" />'),
  'sln/O/packages.config': PACKAGES(['One.Pkg', '1.2.0.0']),
  'sln/L/L.csproj': CLASSIC(),
  'sln/L/packages.config': PACKAGES(['One.Pkg', '2.0.0']),
  'cache/microsoft.testplatform/17.14.1/a': '',
  'cache/one.pkg/1.2.0/lib/One.dll': 'one',
  'cache/one.pkg/2.0.0/lib/One.dll': 'two',
}
const project = { path: 'sln/O/O.csproj', name: 'O', classic: true, tests: true, web: false }
const alone = { path: project.path, solution: 'sln/S.sln', classic: true, projects: [project] }

test('without Visual Studio the SDK builds a classic project with the packages of all it references', async (t) => {
  const { does, lines, root, asked } = sdk(t, OLD)
  await does.build(alone, 'Release')
  assert.equal(readFileSync(join(root, 'sln/packages/One.Pkg.1.2.0.0/lib/One.dll'), 'utf8'), 'one')
  assert.equal(readFileSync(join(root, 'sln/packages/One.Pkg.2.0.0/lib/One.dll'), 'utf8'), 'two')
  assert.match(asked[0], /Include="One\.Pkg" Version="(\[2\.0\.0\];\[1\.2\.0\.0\]|\[1\.2\.0\.0\];\[2\.0\.0\])"/)
  assert.match(asked[0], /ReferenceAssemblies\.net472"/)
  const [restore, build, ...rest] = lines()
  assert.ok(restore.includes(`-p:RestoreRootConfigDirectory=${join(root, 'sln')}`))
  assert.ok(!existsSync(restore.split(' ')[2]), 'the project of the download is left')
  assert.match(build, /^dotnet msbuild .*framework\.targets .*sln\/O\/O\.csproj -t:Build .*-p:Configuration=Release/)
  assert.ok(build.includes(`-p:Pr00fviewPackages=${join(root, 'cache')} `))
  assert.deepEqual(rest, [])
})

test('no use of MSBuild imports the files of Visual Studio that web projects name', async (t) => {
  const { does, lines } = sdk(t, OLD)
  await does.clean(alone, 'Debug')
  await does.run(alone, project, 'Debug')
  const uses = lines().filter((line) => line.startsWith('dotnet msbuild'))
  assert.equal(uses.length, 3)
  for (const line of uses) assert.match(line, / -p:VSToolsPath= /)
})

test('packages that are there are left as they are', async (t) => {
  const { does, root } = sdk(t, { ...OLD, 'sln/packages/One.Pkg.2.0.0/lib/One.dll': 'mine' })
  await does.restore(alone)
  assert.equal(readFileSync(join(root, 'sln/packages/One.Pkg.2.0.0/lib/One.dll'), 'utf8'), 'mine')
})

test('a package is also taken from the other folders of NuGet, and one that is not there is named', async (t) => {
  const more = { ...OLD, 'sln/L/packages.config': PACKAGES(['Else', '1.0.0']) }
  const { does, root } = sdk(t, { ...more, 'fallback/else/1.0.0/lib/E.dll': 'else' })
  await does.restore(alone)
  assert.equal(readFileSync(join(root, 'sln/packages/Else.1.0.0/lib/E.dll'), 'utf8'), 'else')
  await assert.rejects(sdk(t, more).does.restore(alone), /Else 1\.0\.0/)
})

test('a package whose name or version leads elsewhere is never copied', async (t) => {
  for (const bad of [['../../secret', '1.0.0'], ['..', '1.0.0'], ['One', '1.0/../../x'], ['One', '']]) {
    const { does, lines, root } = sdk(t, { ...OLD, 'sln/O/packages.config': PACKAGES(bad), 'secret/1.0.0/a': 'x' })
    await assert.rejects(does.restore(alone), /packages\.config/)
    assert.deepEqual(lines(), [])
    assert.ok(!existsSync(join(root, 'sln/packages')))
  }
})

test('a modern project that a classic one uses is restored before it runs', async (t) => {
  const { does, lines } = sdk(t, { ...OLD, 'sln/L/L.csproj': '<Project Sdk="Microsoft.NET.Sdk" />' })
  await does.run(alone, project, 'Debug')
  assert.deepEqual(lines().flatMap((line) => / -t:(\w+)/.exec(line)?.[1] ?? []), ['Restore', 'Build'])
})

test('Mono starts a classic program and runs its tests', async (t) => {
  const { does, lines } = sdk(t, OLD)
  await does.run(alone, project, 'Debug')
  assert.equal(lines().at(-1), '/bin/mono /work/O.exe')
  await does.test(alone, 'Debug')
  assert.match(lines().at(-1).replace(/\\/g, '/'), /^\/bin\/mono .*microsoft\.testplatform\/[\d.]+\/tools\/.*vstest\.console\.exe \/work\/O\.exe \/Logger/)
})

test('without Mono nothing is built to run it, and the modern tests still run', async (t) => {
  const { does, lines } = sdk(t, { ...OLD, 'A/A.csproj': '<Project Sdk="Microsoft.NET.Sdk" />' }, { mono: '' })
  await assert.rejects(does.run(alone, project, 'Debug'), /install Mono/)
  assert.deepEqual(lines(), [])
  await assert.rejects(does.test({ ...alone, path: 'sln/S.sln', projects: [modern, project] }, 'Debug'), /install Mono/)
  assert.equal(lines().at(-1), 'dotnet test A/A.csproj -c Debug')
})

test('what the SDK would build wrong is refused with its reason', async (t) => {
  const wpf = '<ProjectTypeGuids>{60DC8134-EBA5-43B8-BCC9-BB4BC16C2548}</ProjectTypeGuids>'
  for (const [xml, why] of [
    [CLASSIC(wpf), /WPF/],
    [CLASSIC('', '<PackageReference Include="One"><Version>1.0</Version></PackageReference>'), /PackageReference/],
  ]) {
    const { does, lines } = sdk(t, { ...OLD, 'sln/L/L.csproj': xml })
    await assert.rejects(does.build(alone, 'Debug'), why)
    assert.deepEqual(lines(), [])
  }
  const { does, lines } = sdk(t, OLD)
  await assert.rejects(does.publish(alone, { ...project, web: true }, 'Debug', {}), /needs Windows/)
  assert.deepEqual(lines(), [])
})

test('a secret goes through the input, never as an argument', async () => {
  const { does, ran } = recorded()
  await does.setSecret('A.csproj', 'Key', 'hidden')
  assert.equal(ran[0].line, 'dotnet user-secrets set --project A.csproj')
  assert.deepEqual(JSON.parse(ran[0].input), { Key: 'hidden' })
})

test('a new project never goes over files that are there', async (t) => {
  const root = folder(t, { 'src/New/notes.txt': 'mine' })
  const { does, ran } = recorded({ root })
  const asked = { template: 'console', language: '', name: 'New', folder: 'src/New', solution: '', fresh: 'S' }
  await assert.rejects(does.create(asked), /is not empty/)
  assert.equal(ran.length, 0)
})
