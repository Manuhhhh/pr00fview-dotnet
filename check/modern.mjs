// Uses every button of the panel on a copy of a solution, with the real .NET SDK and NuGet:
//   node check/modern.mjs <folder of pr00fview-dotnet-demo>
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { Panel } from './driver.mjs'

const skipped = /^(?:bin|obj|published|\.git)$/
const CLI = 'src/Shop.Cli/Shop.Cli.csproj'
const CORE = 'src/Shop.Core/Shop.Core.csproj'
const settled = () => new Promise((done) => setTimeout(done, 50))

/** A part of the check, on a copy of its own so that all can go at the same time. */
async function part(body) {
  const root = mkdtempSync(join(tmpdir(), 'pr00fview-dotnet-modern-'))
  cpSync(process.argv[2], root, { recursive: true, filter: (path) => !skipped.test(path.split(sep).at(-1)) })
  const panel = new Panel(root)
  const ok = (what, holds = true) => {
    assert.ok(holds, `${what}\n${panel.words('main').slice(-3000)}`)
    console.log(`ok: ${what}`)
  }
  const selectProject = async (path) => {
    const before = panel.views.side.revision
    panel.event('side', 'tree', 'item', { item: `p:${path}` })
    await panel.until(path, () => panel.views.side.revision > before)
    await settled()
  }
  const choose = async (id, value) => {
    panel.event('side', id, 'choose', { value })
    await panel.until(id, () => panel.block('side', id)?.value === value)
    await settled()
  }
  const read = (path) => readFileSync(join(root, path), 'utf8')
  try {
    await panel.until('the solution', () => panel.block('side', 'tree'))
    await choose('solution', 'Shop.slnx')
    await body({ root, panel, ok, selectProject, choose, read })
    ok('it ends well', (await panel.close()) === 0)
  } finally {
    panel.child.kill()
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function running({ root, panel, ok, selectProject, choose }) {
  ok('it builds', (await panel.press('side', 'build')) === 'succeeded')
  await panel.show('errors')
  ok('its warning is listed', /CS0168/.test(panel.words('main')) && /0 errors, 3 warnings/.test(panel.words('main')))
  ok('it runs', (await panel.press('side', 'run')) === 'succeeded' && /Total +355\.00/.test(await panel.output()))
  await choose('profile', 'Members')
  await choose('configuration', 'Release')
  ok('it runs with the other profile and configuration', (await panel.press('side', 'run')) === 'succeeded' && /For members +319\.50/.test(await panel.output()))
  ok('its tests run and one fails', (await panel.press('side', 'test')) === 'failed' && /Failed: +1, Passed: +4, Skipped: +1/.test(await panel.output()))

  await selectProject(CLI)
  panel.event(panel.views.main ? 'main' : 'side', 'tab-secrets', 'press')
  await panel.until('the secrets', () => /Read the secrets: succeeded/.test(panel.words('side')) && panel.block('main', 'keep-secret')?.enabled)
  await settled()
  const [name, value] = panel.blocks('main').filter(({ kind }) => kind === 'input').map(({ id }) => id)
  const secret = 'only-for-the-check'
  ok('it keeps a secret', (await panel.press('main', 'keep-secret', { [name]: 'Payments:Key', [value]: secret })) === 'succeeded')
  ok('it lists only its name', panel.block('main', 'secrets').items[0].label === 'Payments:Key' && !JSON.stringify(panel.views).includes(secret))
  ok('the program finds it', (await panel.press('side', 'run')) === 'succeeded' && /Payments:Key is set/.test(await panel.output()))
  await panel.show('secrets')
  ok('it forgets it', (await panel.press('main', 'forget:Payments:Key')) === 'succeeded' && !panel.block('main', 'secrets'))

  await panel.show('publish')
  ok('it publishes with a profile', (await panel.press('main', 'publish-with:Folder')) === 'succeeded' && existsSync(join(root, 'published/cli/Shop.Cli.dll')))
}

async function packages({ panel, ok, selectProject, read }) {
  await selectProject(CORE)
  await panel.show('health')
  ok('it asks NuGet', (await panel.press('main', 'check')) === 'succeeded')
  const row = panel.block('main', 'health').items.find(({ label, actions }) => label === 'Newtonsoft.Json' && actions.length)
  ok('an old package is vulnerable and has an update', /12\.0\.1 → .*vulnerable \(High\)/.test(row.detail))
  ok('it updates it', (await panel.press('main', row.actions[0].id)) === 'succeeded' && !read(CORE).includes('12.0.1'))
  await panel.show('packages')
  ok('it searches', (await panel.press('main', 'search-now', { search: 'Humanizer.Core' })) === 'succeeded')
  ok('it adds one that it found', (await panel.press('main', 'add:Humanizer.Core')) === 'succeeded' && read(CORE).includes('Humanizer.Core'))
  await panel.show('packages')
  ok('it removes it', (await panel.press('main', 'remove:Humanizer.Core')) === 'succeeded' && !read(CORE).includes('Humanizer.Core'))

  await panel.show('references')
  const turn = async (on) => {
    const toggle = panel.blocks('main').find(({ id }) => id?.endsWith(':src/Shop.Pricing/Shop.Pricing.fsproj'))
    panel.event('main', toggle.id, 'turn', { value: on })
    await panel.until('the reference', () => read(CORE).includes('Shop.Pricing') === on && /: succeeded/.test(panel.words('side')))
    await settled()
  }
  await turn(true)
  await turn(false)
  ok('it adds and removes a reference')
}

async function creating({ panel, ok, choose, read }) {
  panel.event('side', `new:${CORE}`, 'press')
  await panel.until('the form of a file', () => panel.block('main', 'create-file'))
  await settled()
  panel.event('main', 'kind', 'choose', { value: 'interface' })
  await panel.until('interface', () => panel.block('main', 'kind').value === 'interface')
  await settled()
  const named = panel.blocks('main').find(({ id }) => id?.startsWith('file-name-')).id
  panel.event('main', 'create-file', 'press', { fields: { [named]: 'IChecked' } })
  await panel.until('the file', () => panel.notices.some((said) => said.startsWith('Created ')))
  ok('it creates an interface', read('src/Shop.Core/IChecked.cs').includes('public interface IChecked'))
  ok('and its project still builds', (await panel.press('side', `build:${CORE}`)) === 'succeeded')

  panel.event('side', 'tab-new', 'press')
  await panel.until('the templates', () => panel.block('main', 'create')?.enabled)
  await settled()
  panel.event('main', 'template', 'choose', { value: 'classlib' })
  await panel.until('its languages', () => panel.block('main', 'template').value === 'classlib')
  await settled()
  panel.event('main', 'language', 'choose', { value: 'F#' })
  await panel.until('F#', () => panel.block('main', 'language')?.value === 'F#')
  const field = panel.blocks('main').find(({ id }) => id?.startsWith('name-')).id
  ok('it creates a project', (await panel.press('main', 'create', { [field]: 'Shop.Extra' })) === 'succeeded')
  ok('and adds it to the solution', read('Shop.slnx').includes('src/Shop.Extra/Shop.Extra.fsproj') && /Shop\.Extra/.test(panel.words('side')))

  await choose('solution', 'broken/Broken/Broken.csproj')
  ok('one that does not build shows its errors', (await panel.press('side', 'build')) === 'failed' && /2 errors/.test(panel.words('main')) && /Program\.cs:2:/.test(panel.words('main')))
}

await Promise.all([running, packages, creating].map(part))
