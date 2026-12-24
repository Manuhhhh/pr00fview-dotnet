import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Panel } from '../check/driver.mjs'
import { folder } from './folder.mjs'

const PROJECT = (more = '') => `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework>${more}</PropertyGroup>
<ItemGroup><PackageReference Include="One" Version="1.0" /></ItemGroup></Project>`
const FILES = {
  'S.slnx': '<Solution><Folder Name="/src/"><Project Path="src/App.csproj" /><Project Path="src/Lib.fsproj" /><Project Path="src/Gone.csproj" /></Folder></Solution>',
  'src/App.csproj': PROJECT('<OutputType>Exe</OutputType>'),
  'src/Lib.fsproj': PROJECT(),
}

async function opened(t, files, language) {
  // Before the folder is removed: Windows keeps the one where a program runs.
  t.after(async () => {
    panel.child.kill()
    await panel.ended
  })
  const panel = new Panel(folder(t, files), language)
  await panel.until('the side', () => panel.views.side, 10_000)
  return panel
}
const labels = (panel) => panel.block('side', 'tree').items.map(({ label }) => label)
const pressed = async (panel, place, id, action, more) => {
  const before = panel.views.side.revision
  panel.event(place, id, action, more)
  await panel.until(id, () => panel.views.side.revision > before, 10_000)
}

test('shows the solution as a tree that opens and closes', async (t) => {
  const panel = await opened(t, FILES)
  assert.deepEqual(labels(panel), ['src', 'App', 'Gone', 'Lib'])
  assert.equal(panel.block('side', 'startup').value, 'src/App.csproj')
  assert.equal(panel.block('side', 'tree').items[2].detail, 'not found')
  await pressed(panel, 'side', 'tree', 'item', { item: 'p:src/Lib.fsproj' })
  assert.deepEqual(labels(panel), ['src', 'App', 'Gone', 'Lib', 'One'])
  await pressed(panel, 'side', 'tree', 'item', { item: 'f:src' })
  assert.deepEqual(labels(panel), ['src'])
  assert.equal(await panel.close(), 0)
})

test('refuses what could be read as an option or leaves the folder', async (t) => {
  const panel = await opened(t, FILES)
  await panel.show('packages')
  const say = async (id, fields) => {
    const before = panel.notices.length
    panel.event('main', id, 'press', { fields })
    await panel.until('a notice', () => panel.notices.length > before, 10_000)
  }
  await say('add-now', { search: '--source=https://example.org' })
  await say('search-now', { search: '--source' })
  await panel.show('publish')
  await say('publish', { folder: '--os' })
  await say('publish', { own: true, runtime: '' })
  assert.ok(!panel.words('side').includes('succeeded') && !panel.block('side', 'tab-output'))
})

test('classic projects say they need Visual Studio, and only show their packages', { skip: process.platform === 'win32' }, async (t) => {
  const panel = await opened(t, {
    'O.csproj': '<Project ToolsVersion="15.0"><PropertyGroup><OutputType>Exe</OutputType><TargetFrameworkVersion>v4.8</TargetFrameworkVersion></PropertyGroup></Project>',
    'packages.config': '<packages><package id="Old" version="2.0" /></packages>',
  })
  assert.equal(await panel.press('side', 'build'), 'failed')
  assert.match(await panel.output(), /need Windows with Visual Studio/)
  await panel.show('packages')
  assert.ok(!panel.block('main', 'search'))
  assert.deepEqual(panel.block('main', 'installed').items[0].actions, [])
})

test('an empty folder offers to create a project, in Spanish too', async (t) => {
  const panel = await opened(t, {}, 'es')
  assert.match(panel.words('side'), /Crear un proyecto/)
})

test('the icon is one that Pr00fview takes', async () => {
  const { icon } = JSON.parse(readFileSync(new URL('../dotnet-solution/pr00fview-extension.json', import.meta.url), 'utf8'))
  for (const line of icon) {
    assert.ok(line.length > 1)
    assert.ok(line.flat().every((at) => Number.isInteger(at) && at >= 0 && at <= 16))
  }
})
