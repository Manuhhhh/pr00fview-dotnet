import assert from 'node:assert/strict'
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
