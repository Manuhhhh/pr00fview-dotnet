import assert from 'node:assert/strict'
import { chmodSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
  // Made after the hook above: Windows does not remove the folder of a program that is running.
  const root = folder(t, files)
  const panel = Object.assign(new Panel(root, language), { root })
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

test('only solutions and what is in none are offered to open', async (t) => {
  const old = '\nProject("{F}") = "Two", "Two\\TWO.csproj", "{A}"\nEndProject\n'
  const panel = await opened(t, { ...FILES, 'old/Old.sln': old, 'old/Two/Two.csproj': PROJECT(), 'loose/Loose.csproj': PROJECT() })
  const offered = panel.block('side', 'solution').options.map(({ value }) => value)
  assert.deepEqual(offered, ['S.slnx', 'old/Old.sln', 'loose/Loose.csproj'])
  await pressed(panel, 'side', 'solution', 'choose', { value: 'loose/Loose.csproj' })
  assert.deepEqual(labels(panel).slice(0, 1), ['Loose'])
  // One of a solution is reached through it.
  panel.event('side', 'solution', 'choose', { value: 'src/App.csproj' })
  await pressed(panel, 'side', 'solution', 'choose', { value: 'S.slnx' })
  assert.deepEqual(labels(panel), ['src', 'App', 'Gone', 'Lib'])
})

test('with a single one to open there is nothing to choose', async (t) => {
  const panel = await opened(t, FILES)
  assert.equal(panel.block('side', 'solution'), undefined)
  assert.deepEqual(panel.views.side.blocks[0], { kind: 'text', text: 'S.slnx', tone: 'muted' })
})

test('running comes first, and settings and secondary actions step back', async (t) => {
  const panel = await opened(t, FILES)
  const rows = Object.fromEntries(panel.views.side.blocks.filter(({ layout }) => layout).map((one) => [one.layout, one.blocks]))
  assert.deepEqual(rows.fill.map(({ id, primary }) => [id, Boolean(primary)]), [['run', true], ['build', false], ['test', false]])
  assert.deepEqual(rows.quiet.map(({ id }) => id), ['rebuild', 'clean', 'restore'])
  assert.deepEqual(rows.fields.map(({ id }) => id).slice(0, 2), ['configuration', 'startup'])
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

const SDK = (sdk, framework, more = '') =>
  `<Project Sdk="${sdk}"><PropertyGroup><TargetFramework>${framework}</TargetFramework>${more}</PropertyGroup></Project>`

/** Opens the form of a project and gives what creates a file with it and what it says. */
async function form(t, files, path) {
  const panel = await opened(t, files)
  const { root } = panel
  await pressed(panel, 'side', `new:${path}`, 'press')
  await panel.until('the form', () => panel.views.main)
  const create = async (kind, name, place = '') => {
    if (panel.block('main', 'kind').value !== kind) {
      await pressed(panel, 'main', 'kind', 'choose', { value: kind })
      await panel.until(kind, () => panel.block('main', 'kind').value === kind)
    }
    const [named, placed] = panel.blocks('main').filter((one) => one.kind === 'input').map(({ id }) => id)
    const before = panel.notices.length
    panel.event('main', 'create-file', 'press', { fields: { [named]: name, [placed]: place } })
    await panel.until('a notice', () => panel.notices.length > before, 10_000)
    return panel.notices.at(-1)
  }
  return { panel, create, read: (file) => readFileSync(join(root, file), 'utf8'), has: (file) => existsSync(join(root, file)) }
}

test('creates a class, an interface and a controller in the namespace of their folder', async (t) => {
  const web = SDK('Microsoft.NET.Sdk.Web', 'net10.0', '<RootNamespace>Shop.Api</RootNamespace>')
  const { panel, create, read } = await form(t, { 'src/Web.csproj': web }, 'src/Web.csproj')
  assert.deepEqual(panel.block('main', 'kind').options.map(({ value }) => value), ['class', 'interface', 'controller'])
  assert.match(await create('class', 'Order', 'Models/2024 old'), /src\/Models\/2024 old\/Order\.cs/)
  assert.equal(read('src/Models/2024 old/Order.cs'), 'namespace Shop.Api.Models._2024_old;\n\npublic class Order\n{\n}\n')
  await create('interface', 'IOrders')
  assert.equal(read('src/IOrders.cs'), 'namespace Shop.Api;\n\npublic interface IOrders\n{\n}\n')
  await create('controller', 'Orders')
  assert.equal(
    read('src/Controllers/OrdersController.cs'),
    'using Microsoft.AspNetCore.Mvc;\n\nnamespace Shop.Api.Controllers;\n\n[ApiController]\n[Route("api/[controller]")]\npublic class OrdersController : ControllerBase\n{\n}\n',
  )
})

test('an older C# gets a namespace with braces, and a library no controllers', async (t) => {
  const { panel, create, read } = await form(t, { 'My-Lib.csproj': SDK('Microsoft.NET.Sdk', 'netstandard2.0') }, 'My-Lib.csproj')
  assert.deepEqual(panel.block('main', 'kind').options.map(({ value }) => value), ['class', 'interface'])
  await create('class', 'Order')
  assert.equal(read('Order.cs'), 'namespace My_Lib\n{\n    public class Order\n    {\n    }\n}\n')
})

test('the explorer asks for a file and gets its place or why there is none', async (t) => {
  const web = SDK('Microsoft.NET.Sdk.Web', 'net10.0', '<RootNamespace>Shop.Api</RootNamespace>')
  const files = {
    'S.slnx': '<Solution></Solution>',
    'src/Api/Api.csproj': web,
    'src/Lib/Lib.csproj': SDK('Microsoft.NET.Sdk', 'net10.0'),
    'src/Api/Order.cs': 'mine',
    'old/Old.csproj': '<Project ToolsVersion="15.0"><PropertyGroup><TargetFrameworkVersion>v4.8</TargetFrameworkVersion></PropertyGroup></Project>',
  }
  const panel = await opened(t, files)
  const ask = async (id, folder, name) => {
    const before = panel.created.length
    panel.event('side', id, 'create', { revision: 40 + before, folder, name })
    await panel.until('an answer', () => panel.created.length > before, 10_000)
    const { revision, path, problem } = panel.created.at(-1)
    assert.equal(revision, 40 + before)
    return path ?? problem
  }
  const read = (file) => readFileSync(join(panel.root, file), 'utf8')
  // In the namespace of the folder, whichever solution is open, with the ending or without it.
  assert.equal(await ask('interface', 'src/Api/Models', 'IOrders.cs'), 'src/Api/Models/IOrders.cs')
  assert.equal(read('src/Api/Models/IOrders.cs'), 'namespace Shop.Api.Models;\n\npublic interface IOrders\n{\n}\n')
  // Where it was asked for, not where controllers usually go.
  assert.equal(await ask('controller', 'src/Api', 'Orders'), 'src/Api/OrdersController.cs')
  assert.equal(await ask('class', 'src/Lib', 'Price'), 'src/Lib/Price.cs')
  assert.match(await ask('class', 'src/Api', 'Order'), /already exists/)
  assert.equal(read('src/Api/Order.cs'), 'mine')
  assert.match(await ask('controller', 'src/Lib', 'Orders'), /ASP\.NET Core/)
  assert.match(await ask('class', 'old', 'Order'), /modern C#/)
  assert.match(await ask('class', 'src', 'Order'), /inside no C# project/)
  assert.match(await ask('class', '../out', 'Order'), /inside no C# project/)
  assert.match(await ask('class', 'src/Api', '2nd'), /Write a name/)
  assert.match(await ask('record', 'src/Api', 'Order'), /not something/)
  assert.ok(!panel.views.main && !panel.notices.length)
})

test('a new file never replaces another, leaves its project or has a wrong name', async (t) => {
  const { create, read, has } = await form(t, { 'src/A.csproj': SDK('Microsoft.NET.Sdk', 'net10.0'), 'src/Order.cs': 'mine' }, 'src/A.csproj')
  assert.match(await create('class', 'Order'), /already exists/)
  assert.equal(read('src/Order.cs'), 'mine')
  assert.match(await create('class', 'Out', '../..'), /inside the project/)
  assert.match(await create('class', 'Out', '..'), /inside the project/)
  assert.ok(!has('Out.cs'))
  for (const name of ['', '../Out', '2nd', 'class', 'A.B']) assert.match(await create('class', name), /Write a name/)
})

test('only modern C# projects offer new files', async (t) => {
  const panel = await opened(t, FILES)
  const offers = panel.block('side', 'tree').items.filter(({ actions = [] }) => actions.some(({ id }) => id.startsWith('new:')))
  assert.deepEqual(offers.map(({ label }) => label), ['App'])
  await pressed(panel, 'side', 'tree', 'item', { item: 'p:src/Lib.fsproj' })
  await panel.show('file')
  assert.ok(!panel.block('main', 'kind'))
})

const CLASSIC = (more = '') =>
  `<Project ToolsVersion="15.0"><PropertyGroup><OutputType>Exe</OutputType><TargetFrameworkVersion>v4.8</TargetFrameworkVersion>${more}</PropertyGroup></Project>`

/** Opens a folder with Mono, which does nothing, or without it. */
async function withMono(t, mono, files) {
  const tools = folder(t, { mono: '#!/bin/sh\n' })
  chmodSync(join(tools, 'mono'), 0o755)
  const before = process.env.PATH
  const clean = before.split(':').filter((one) => !existsSync(join(one, 'mono'))).join(':')
  process.env.PATH = mono ? `${tools}:${clean}` : clean
  try {
    return await opened(t, files)
  } finally {
    process.env.PATH = before
  }
}

test('without Mono a classic project can be built, and says why it cannot start', { skip: process.platform === 'win32' }, async (t) => {
  const panel = await withMono(t, false, {
    'O.csproj': CLASSIC(),
    'packages.config': '<packages><package id="NUnit" version="3.14.0" /></packages>',
  })
  assert.ok(panel.block('side', 'build').enabled)
  assert.ok(!panel.block('side', 'test').enabled)
  assert.match(panel.words('side'), /install Mono/)
  assert.ok(!panel.words('side').includes('test:O.csproj') && panel.words('side').includes('build:O.csproj'))
  await panel.show('packages')
  assert.ok(!panel.block('main', 'search'))
  assert.deepEqual(panel.block('main', 'installed').items[0].actions, [])
  await panel.show('publish')
  assert.match(panel.words('main'), /needs Windows with Visual Studio/)
})

test('with Mono a classic program starts, and a site still needs Windows', { skip: process.platform === 'win32' }, async (t) => {
  const program = await withMono(t, true, { 'O.csproj': CLASSIC() })
  assert.ok(program.block('side', 'run').enabled && !program.words('side').includes('Mono'))
  const site = await withMono(t, true, { 'W.csproj': CLASSIC('<ProjectTypeGuids>{349c5851-65df-11da-9384-00065b846f21}</ProjectTypeGuids>') })
  assert.ok(!site.block('side', 'run').enabled)
  assert.match(site.words('side'), /IIS Express/)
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

test('its folder has only files, or Pr00fview would not install it', () => {
  const inside = readdirSync(new URL('../dotnet-solution', import.meta.url), { withFileTypes: true })
  assert.ok(inside.every((one) => one.isFile()))
})
