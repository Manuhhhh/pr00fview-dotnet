import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { foundPackages, packageHealth, problems, secretNames, templates } from '../dotnet-solution/output.mjs'

test('each error is listed once, before the warnings', () => {
  const root = resolve('/work')
  const file = resolve('/work/src/A.cs')
  const text = [
    `${file}(3,7): warning CS0168: The variable 'x' is declared but never used [${resolve('/work/A.csproj')}]`,
    `${file}(5,9): error CS1002: ; expected [${resolve('/work/A.csproj')}::TargetFramework=net10.0]`,
    `     1>${''}`,
    `${file}(5,9): error CS1002: ; expected [${resolve('/work/A.csproj')}]`,
    'MSBUILD : error MSB1009: Project file does not exist.',
    'CSC : error CS5001: Program does not contain a static Main [A.csproj]',
    `${resolve('/work/A.fsproj')} : error NU1101: Unable to find package Nope. No packages exist`,
    'src/B.vb(2) : error BC30002: Type is not defined.',
    '    0 Error(s)',
    'Build failed with 2 error(s)',
  ].join('\r\n')
  const found = problems(text, root)
  assert.deepEqual(
    found.map(({ code, path, line, column }) => [code, path, line, column]),
    [
      ['CS1002', 'src/A.cs', 5, 9],
      ['MSB1009', 'MSBUILD', 0, 0],
      ['CS5001', 'CSC', 0, 0],
      ['NU1101', 'A.fsproj', 0, 0],
      ['BC30002', 'src/B.vb', 2, 0],
      ['CS0168', 'src/A.cs', 3, 7],
    ],
  )
  assert.equal(found[0].message, '; expected')
})

test('secrets are read without their values', () => {
  assert.deepEqual(secretNames('//BEGIN\n{\n  "B:C": "hidden",\n  "A": "hidden"\n}\n//END'), ['A', 'B:C'])
  assert.deepEqual(secretNames('No secrets configured for this application.'), [])
})

test('joins what the reports say of a package', () => {
  const report = (kind, entries) => ({ projects: [{ path: 'A.csproj', frameworks: [{ [kind]: entries }] }] })
  const one = { id: 'One', resolvedVersion: '1.0.0' }
  const found = packageHealth([
    report('topLevelPackages', [{ ...one, latestVersion: '2.0.0' }, { id: 'Same', resolvedVersion: '1.0.0', latestVersion: '1.0.0' }]),
    report('topLevelPackages', [{ ...one, vulnerabilities: [{ severity: 'Low', advisoryurl: 'l' }, { severity: 'High', advisoryurl: 'h' }] }]),
    report('transitivePackages', [{ id: 'Deep', resolvedVersion: '3.0.0', deprecationReasons: ['Legacy'] }]),
    { projects: [{ path: 'B.csproj' }] },
  ])
  assert.deepEqual(found, [
    { project: 'A.csproj', id: 'One', version: '1.0.0', direct: true, latest: '2.0.0', vulnerable: 'High', advisory: 'h', deprecated: false },
    { project: 'A.csproj', id: 'Deep', version: '3.0.0', direct: false, latest: '', vulnerable: '', advisory: '', deprecated: true },
  ])
})

test('reads the packages found and the templates', () => {
  const packages = [{ id: 'A', latestVersion: '1.0', totalDownloads: 5 }]
  assert.deepEqual(foundPackages(JSON.stringify({ searchResult: [{ packages }, { packages }] })), [{ id: 'A', version: '1.0', downloads: 5 }])
  const text = `These templates matched your input:

Template Name    Short Name    Language    Type
---------------  ------------  ----------  -------
Console App      console       [C#],F#,VB  project
Web App (Razo... webapp,razor  [C#]        project
Solution File    sln,solution              solution
`.replace('(Razo... ', '(Razo..  ')
  assert.deepEqual(templates(text), [
    { name: 'Console App', id: 'console', languages: ['C#', 'F#', 'VB'] },
    { name: 'Web App (Razo..', id: 'webapp', languages: ['C#'] },
    { name: 'Solution File', id: 'sln', languages: [] },
  ])
})
