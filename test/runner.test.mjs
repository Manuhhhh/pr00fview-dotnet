import assert from 'node:assert/strict'
import { test } from 'node:test'
import { start } from '../dotnet-solution/runner.mjs'

test('a program ends when it exits, though something it started keeps its output open', async () => {
  // As the server of the C# compiler does on Windows.
  const left = "setTimeout(() => {}, 6000)"
  const code = `const {spawn} = require('node:child_process')
    spawn(process.execPath, ['-e', ${JSON.stringify(left)}], {stdio: 'inherit', detached: true}).unref()
    console.log('done'); process.exitCode = 3`
  const from = Date.now()
  const { code: ended, text } = await start(process.execPath, ['-e', code], { cwd: '.' }).ended
  assert.deepEqual([ended, text.trim()], [3, 'done'])
  assert.ok(Date.now() - from < 4000)
})

test('a program that is not there is told apart', async () => {
  const { code, missing } = await start('pr00fview-no-such-program', [], { cwd: '.' }).ended
  assert.deepEqual([code, missing], [1, true])
})
