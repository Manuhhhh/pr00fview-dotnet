// Runs programs one at a time and ends them with everything they started.
import { spawn, spawnSync } from 'node:child_process'

const windows = process.platform === 'win32'
const KEPT = 400_000
/** How long the last of the output may take to come after a program ends, in milliseconds. */
const GRACE = 1_000

const ENV = {
  ...process.env,
  // The panel reads what they print, so it is always in one language.
  DOTNET_CLI_UI_LANGUAGE: 'en',
  VSLANG: '1033',
  DOTNET_NOLOGO: '1',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  MSBUILDDISABLENODEREUSE: '1',
  MSBUILDTERMINALLOGGER: 'off',
}

/** Ends a program with everything it started: `dotnet run` leaves the app in a child. */
export function kill(child) {
  if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'])
  else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      // It had already ended.
    }
  }
}

/** Starts a program. `child` can be ended with `kill`; `ended` gives its code and output. */
export function start(program, args, { cwd, input = '', print = () => {} }) {
  const child = spawn(program, args, { cwd, env: ENV, stdio: ['pipe', 'pipe', 'pipe'], detached: !windows })
  let text = ''
  const add = (part) => {
    text = (text + part).slice(-KEPT)
    print(part)
  }
  child.stdout.setEncoding('utf8').on('data', add)
  child.stderr.setEncoding('utf8').on('data', add)
  child.stdin.on('error', () => {})
  if (input) child.stdin.write(input)
  // IIS Express stops when its input ends, so it stays open for programs without any.
  if (input || program === 'dotnet') child.stdin.end()
  const ended = new Promise((resolve) => {
    child.on('error', (error) => resolve({ code: 1, text: `${text}${error.message}\n`, missing: error.code === 'ENOENT' }))
    const done = (code) => {
      resolve({ code: code ?? 1, text })
      child.stdout.destroy()
      child.stderr.destroy()
    }
    child.on('close', done)
    // What it leaves behind, such as the server of the compiler, may keep its output open.
    child.on('exit', (code) => setTimeout(done, GRACE, code))
  })
  return { child, ended }
}
