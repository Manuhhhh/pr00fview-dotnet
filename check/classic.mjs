// Builds, tests, runs and publishes a solution of .NET Framework with the panel. Needs Windows
// with Visual Studio: node check/classic.mjs
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Panel } from './driver.mjs'

// A space, as in the folders of many people.
const root = join(mkdtempSync(join(tmpdir(), 'pr00fview-classic-')), 'old code')
cpSync(fileURLToPath(new URL('classic', import.meta.url)), root, { recursive: true })
const panel = new Panel(root)
const ask = () => fetch('http://localhost:8099/Hello.ashx', { signal: AbortSignal.timeout(10_000) })
async function ok(what, holds) {
  if (!holds) {
    await panel.show('output')
    assert.fail(`${what}\n${panel.blocks('main').find(({ code }) => code).text.slice(-6000)}`)
  }
  console.log(`ok: ${what}`)
}

try {
  await panel.until('the solution', () => panel.block('side', 'tree'))
  await ok('it opens the solution', panel.block('side', 'solution').value === 'Classic.sln')
  await ok('it restores packages.config and builds', (await panel.press('side', 'build')) === 'succeeded')
  await ok('the packages are beside the solution', existsSync(join(root, 'packages/Newtonsoft.Json.13.0.3')))
  await ok('its tests run', (await panel.press('side', 'test')) === 'succeeded' && /Passed\s+Greets/.test(await panel.output()))
  await ok('the program runs', (await panel.press('side', 'run')) === 'succeeded' && /hello.*\.NET Framework 4/.test(await panel.output()))
  await ok('a project alone builds again', (await panel.press('side', 'build:Tests/Tests.csproj')) === 'succeeded')

  panel.event('side', 'tree', 'item', { item: 'p:Web/Web.vbproj' })
  await panel.until('Web', () => panel.block('side', 'tree').items.some(({ label, selected }) => selected && label === 'Web'))
  await new Promise((done) => setTimeout(done, 100))
  await panel.show('publish')
  await ok('it publishes the web project with its profile', (await panel.press('main', 'publish-with:Folder')) === 'succeeded')
  await ok('what it published is there', existsSync(join(root, 'published/Hello.ashx')) && existsSync(join(root, 'published/bin/Classic.Web.dll')))
  await panel.show('publish')
  await ok('it publishes it to a folder', (await panel.press('main', 'publish', { folder: 'other' })) === 'succeeded' && existsSync(join(root, 'other/Hello.ashx')))

  panel.event('side', 'run:Web/Web.vbproj', 'press')
  let said = ''
  for (let tries = 0; tries < 60 && !said.startsWith('hello'); tries += 1) {
    await new Promise((done) => setTimeout(done, 1000))
    said = await ask().then((answer) => answer.text(), () => '')
  }
  await ok('IIS Express serves it', said === 'hello from ASP.NET 4')
  panel.event('side', 'stop', 'press')
  await panel.until('stop', () => /: stopped"/.test(panel.words('side')), 20_000)
  await new Promise((done) => setTimeout(done, 500))
  await ok('and stops', (await ask().then(() => 'up', () => 'down')) === 'down')
  await ok('it ends well', (await panel.close()) === 0)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  // Ending its input also ends what it started. Windows may keep the folder a little longer.
  await panel.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
}
