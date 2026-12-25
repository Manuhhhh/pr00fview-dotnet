// New files of C#, with the namespace that Visual Studio would give them.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, posix } from 'node:path'

const KEYWORDS = new Set(
  `abstract as base bool break byte case catch char checked class const continue decimal default delegate do double
  else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is
  lock long namespace new null object operator out override params private protected public readonly ref return sbyte
  sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe
  ushort using virtual void volatile while`.split(/\s+/),
)

/** Whether `name` can be that of a type. */
export const typeName = (name) => /^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(name) && !KEYWORDS.has(name)

/** What can be created in a project: `[]` when it is not a modern one of C#. */
export function kinds({ path, classic, missing, server }) {
  if (classic || missing || !/\.csproj$/i.test(path)) return []
  return ['class', 'interface', ...(server ? ['controller'] : [])]
}

function part(name) {
  const clean = name.replace(/[^\p{L}\p{Nd}_]/gu, '_').replace(/^(?=\p{Nd})/u, '_')
  return KEYWORDS.has(clean) ? `@${clean}` : clean
}

function namespace(project, folder) {
  // MSBuild is not evaluated: a value that depends on something else is left out.
  const root = project.namespace && !project.namespace.includes('$(') ? project.namespace.split('.') : project.name.split('.')
  return [...root, ...folder.split('/').filter((name) => name && name !== '.')].map(part).join('.')
}

/** The file to create in `folder`, relative to the project, as `{path, text}`. */
export function source(project, kind, name, folder) {
  const controller = kind === 'controller'
  const type = controller && !name.endsWith('Controller') ? `${name}Controller` : name
  const lines = [
    ...(controller ? ['[ApiController]', '[Route("api/[controller]")]'] : []),
    `public ${kind === 'interface' ? 'interface' : 'class'} ${type}${controller ? ' : ControllerBase' : ''}`,
    '{',
    '}',
  ]
  const space = `namespace ${namespace(project, folder)}`
  // Before C# 10, the default since .NET 6, a namespace needs its braces.
  const recent = !project.languageVersion && project.framework.split(', ').every((one) => /^net(?:[6-9]|\d\d)\.\d/.test(one))
  const body = recent ? [`${space};`, '', ...lines] : [space, '{', ...lines.map((line) => `    ${line}`), '}']
  const using = controller ? ['using Microsoft.AspNetCore.Mvc;', ''] : []
  return {
    path: posix.join(posix.dirname(project.path), folder, `${type}.cs`),
    text: `${[...using, ...body].join('\n')}\n`,
  }
}

/** Writes a new file; it fails with `EEXIST` when there is one. */
export function write(root, { path, text }) {
  const file = join(root, path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text, { flag: 'wx' })
}
