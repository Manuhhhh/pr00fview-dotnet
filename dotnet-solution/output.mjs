// What the .NET tools print, read into data.
import { isAbsolute, relative } from 'node:path'

const DIAGNOSTIC =
  /^\s*(?:(.+?)(?:\((\d+)(?:,(\d+))?(?:,\d+,\d+)?\))?\s*:\s+)?(?:[\w-]+\s+)?(error|warning)\s+([A-Za-z]+\d+)\s*:\s*(.*?)(?:\s+\[([^[\]]+?)(?:::[^\]]*)?\])?\s*$/

/** The errors and warnings of a build, each one once, errors first. */
export function problems(text, root) {
  const seen = new Map()
  for (const line of text.split(/\r?\n/)) {
    const found = DIAGNOSTIC.exec(line)
    if (!found) continue
    const [, from = '', row, column, kind, code, message] = found
    let path = from
    if (isAbsolute(from)) {
      const inside = relative(root, from)
      if (!inside.startsWith('..') && !isAbsolute(inside)) path = inside
    }
    path = path.replace(/\\/g, '/')
    const problem = { error: kind === 'error', code, message, path, line: Number(row ?? 0), column: Number(column ?? 0) }
    seen.set(JSON.stringify(problem), problem)
  }
  return [...seen.values()].sort((a, b) => b.error - a.error)
}

/** The JSON object that some tools print between other lines. */
export function json(text) {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

/** The names of the secrets that `user-secrets list --json` prints; never their values. */
export function secretNames(text) {
  return Object.keys(json(text) ?? {}).sort()
}

/** The packages that `package search --format json` found. */
export function foundPackages(text) {
  const sources = json(text)?.searchResult ?? []
  const seen = new Map()
  for (const { id, latestVersion, totalDownloads } of sources.flatMap((source) => source.packages ?? [])) {
    if (id && !seen.has(id)) seen.set(id, { id, version: latestVersion ?? '', downloads: totalDownloads ?? 0 })
  }
  return [...seen.values()]
}

/** What the reports of `dotnet list package --format json` say of each package of each project:
 * its newer version, its vulnerabilities and whether it is deprecated. */
export function packageHealth(reports) {
  const seen = new Map()
  const note = (path, entry, direct) => {
    const key = `${path}\n${entry.id}\n${entry.resolvedVersion}`
    const known = seen.get(key) ?? {
      project: path.replace(/\\/g, '/'),
      id: entry.id,
      version: entry.resolvedVersion ?? '',
      direct,
      latest: '',
      vulnerable: '',
      advisory: '',
      deprecated: false,
    }
    if (entry.latestVersion && entry.latestVersion !== entry.resolvedVersion) known.latest = entry.latestVersion
    const worst = (entry.vulnerabilities ?? []).slice().sort(bySeverity)[0]
    if (worst) {
      known.vulnerable = worst.severity ?? '?'
      known.advisory = worst.advisoryurl ?? ''
    }
    known.deprecated ||= (entry.deprecationReasons ?? []).length > 0
    seen.set(key, known)
  }
  for (const report of reports) {
    for (const { path, frameworks = [] } of report?.projects ?? []) {
      for (const framework of frameworks) {
        for (const entry of framework.topLevelPackages ?? []) note(path, entry, true)
        for (const entry of framework.transitivePackages ?? []) note(path, entry, false)
      }
    }
  }
  const all = [...seen.values()].filter((entry) => entry.latest || entry.vulnerable || entry.deprecated)
  return all.sort((a, b) => Boolean(b.vulnerable) - Boolean(a.vulnerable) || a.id.localeCompare(b.id))
}

const SEVERITIES = ['critical', 'high', 'moderate', 'low']
function bySeverity(a, b) {
  const rank = ({ severity = '' }) => SEVERITIES.indexOf(severity.toLowerCase()) >>> 0
  return rank(a) - rank(b)
}

/** The project templates of `dotnet new list --columns-all`, as `{name, id, languages}`. */
export function templates(text) {
  const lines = text.split(/\r?\n/)
  const rule = lines.findIndex((line) => /^-{3,}\s+-{3,}/.test(line))
  if (rule < 0) return []
  const columns = [...lines[rule].matchAll(/-+/g)].map((dashes) => [dashes.index, dashes.index + dashes[0].length])
  return lines.slice(rule + 1).flatMap((line) => {
    const [name, ids, language = ''] = columns.map(([from, to]) => line.slice(from, to).trim())
    const id = (ids ?? '').split(',')[0]
    if (!/^[\w.-]+$/.test(id)) return []
    const languages = language.split(',').flatMap((one) => one.replace(/[[\]]/g, '').trim() || [])
    return [{ name, id, languages }]
  })
}
