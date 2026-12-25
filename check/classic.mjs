// Builds, tests, runs and publishes a solution of .NET Framework with the panel: node check/classic.mjs
// On Windows it needs Visual Studio. On other systems it builds with the .NET SDK, and runs and tests
// when Mono is installed.
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findMono } from '../dotnet-solution/framework.mjs'
import { Panel } from './driver.mjs'

const windows = process.platform === 'win32'
const starts = windows || Boolean(findMono())

// A space, as in the folders of many people.
const root = join(mkdtempSync(join(tmpdir(), 'pr00fview-classic-')), 'old code')
cpSync(fileURLToPath(new URL('classic', import.meta.url)), root, { recursive: true })
const panel = new Panel(root)
const ask = () => fetch('http://localhost:8099/Hello.ashx', { signal: AbortSignal.timeout(10_000) })
async function ok(what, holds) {
  if (!holds) {

    assert.fail(`${what}\n${(await panel.output()).slice(-6000)}`)
  }
  console.log(`ok: ${what}`)
}

try {
  await panel.until('the solution', () => panel.block('side', 'tree'))
  await ok('it opens the solution', panel.block('side', 'tree').items[0].label === "Solution 'Classic'")
  await ok('it restores packages.config and builds', (await panel.press('side', 'build')) === 'succeeded')
  await ok('the packages are beside the solution', existsSync(join(root, 'packages/Newtonsoft.Json.13.0.3')))
  if (!windows) {
    await ok('every project is built', ['App/bin/Debug/Classic.App.exe', 'Tests/bin/Debug/Classic.Tests.dll', 'Web/bin/Classic.Web.dll'].every((file) => existsSync(join(root, file))))
  }
  if (starts) {
    await ok('its tests run', (await panel.press('side', 'test')) === 'succeeded' && /Passed\s+Greets/.test(await panel.output()))
    await ok('the program runs', (await panel.press('side', 'run')) === 'succeeded' && /hello.*\.NET Framework 4/.test(await panel.output()))
  } else await ok('it says that Mono is missing', !panel.block('side', 'run').enabled && /install Mono/.test(panel.words('side')))
  await ok('a project alone builds again', (await panel.press('side', 'build:Tests/Tests.csproj')) === 'succeeded')
  await ok('it cleans', (await panel.press('side', 'clean')) === 'succeeded' && !existsSync(join(root, 'App/bin/Debug/Classic.App.exe')))

  if (windows) await site()
  await ok('it ends well', (await panel.close()) === 0)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  // Ending its input also ends what it started. Windows may keep the folder a little longer.
  await panel.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
}

/** Publishes the web project and serves it with IIS Express. */
async function site() {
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
}
