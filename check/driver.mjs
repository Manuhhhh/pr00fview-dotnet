// Drives the panel as Pr00fview does.
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const program = fileURLToPath(new URL('../dotnet-solution/panel.mjs', import.meta.url))

export class Panel {
  views = {}
  notices = []
  /** What was answered to each file asked for from the explorer. */
  created = []
  /** The files it opened in the editor. */
  opened = []
  #changed = () => {}

  constructor(workspace, language = 'en', features) {
    this.child = spawn(process.execPath, [program], { cwd: workspace, stdio: ['pipe', 'pipe', 'inherit'] })
    this.ended = new Promise((done) => this.child.on('exit', done))
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (process.env.RECORD) appendFileSync(process.env.RECORD, `${line}\n`)
      const message = JSON.parse(line)
      if (message.type === 'notice') this.notices.push(message.text)
      else if (message.type === 'created') this.created.push(message)
      else if (message.type === 'open') this.opened.push(message)
      else this.views[message.place] = message
      this.#changed()
    })
    this.tell({ protocol: 1, type: 'open', workspace, language, features })
  }

  tell(message) {
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  event(place, id, action, more = {}) {
    this.tell({ type: 'event', place, id, action, revision: this.views[place].revision, ...more })
  }

  /** Every block of a place, also those inside rows and centers. */
  blocks(place) {
    const all = (blocks) => blocks.flatMap((one) => [one, ...all(one.blocks ?? [])])
    return all(this.views[place]?.blocks ?? [])
  }

  block(place, id) {
    return this.blocks(place).find((one) => one.id === id)
  }

  words(place) {
    return JSON.stringify(this.views[place] ?? {})
  }

  async until(what, holds, limit = Number(process.env.LIMIT ?? 240_000)) {
    const end = Date.now() + limit
    while (!holds()) {
      const left = end - Date.now()
      if (left <= 0) throw new Error(`${what} never came:\n${this.words('side')}\n${this.words('main')}\n${this.notices}`)
      await new Promise((done) => {
        const timer = setTimeout(done, left)
        this.#changed = () => {
          clearTimeout(timer)
          done()
        }
      })
    }
  }

  /** Presses a button, waits for what it starts to end and gives how it ended. */
  async press(place, id, fields = {}) {
    const before = this.views.side.revision
    this.event(place, id, 'press', { fields })
    const ended = () => /: (succeeded|failed|stopped)"/.exec(this.words('side'))?.[1]
    await this.until(id, () => this.views.side.revision > before + 1 && ended())
    // The main place is drawn right after the side.
    await new Promise((done) => setTimeout(done, 50))
    return ended()
  }

  async show(tab) {
    const from = this.views.main ? 'main' : 'side'
    const before = this.views.main?.revision ?? 0
    this.event(from, `tab-${tab}`, 'press')
    await this.until(tab, () => this.views.main?.revision > before && this.blocks('main').some((one) => one.id === `tab-${tab}` && one.on))
  }

  async output() {
    await this.show('output')
    return this.blocks('main').findLast(({ code }) => code)?.text ?? ''
  }

  async close() {
    this.child.stdin.end()
    return this.ended
  }
}
