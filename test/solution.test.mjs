import assert from 'node:assert/strict'
import { test } from 'node:test'
import { find, project, solution } from '../dotnet-solution/solution.mjs'
import { folder } from './folder.mjs'

test('finds solutions first and skips what a build leaves', (t) => {
  const root = folder(t, { 'a/A.csproj': '', 'Z.sln': '', 'a/Old.slnx': '', 'b/B.fsproj': '', 'b/obj/C.vbproj': '', '.x/D.csproj': '' })
  assert.deepEqual(find(root), ['Z.sln', 'a/Old.slnx', 'a/A.csproj', 'b/B.fsproj'])
})

test('reads the folders and configurations of both kinds of solution', (t) => {
  const old = `
Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "src", "src", "{AAAAAAAA-0000-0000-0000-000000000000}"
EndProject
Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "web", "web", "{BBBBBBBB-0000-0000-0000-000000000000}"
EndProject
Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Api", "..\\\\src\\\\Api\\\\Api.csproj", "{CCCCCCCC-0000-0000-0000-000000000000}"
EndProject
Global
\tGlobalSection(SolutionConfigurationPlatforms) = preSolution
\t\tDebug|Any CPU = Debug|Any CPU
\t\tStaging|Any CPU = Staging|Any CPU
\t\tStaging|x64 = Staging|x64
\tEndGlobalSection
\tGlobalSection(NestedProjects) = preSolution
\t\t{bbbbbbbb-0000-0000-0000-000000000000} = {AAAAAAAA-0000-0000-0000-000000000000}
\t\t{CCCCCCCC-0000-0000-0000-000000000000} = {BBBBBBBB-0000-0000-0000-000000000000}
\tEndGlobalSection
EndGlobal`.replaceAll('\\\\', '\\')
  const fresh = `<Solution>
  <Configurations><BuildType Name="Debug" /><BuildType Name="Staging" /></Configurations>
  <!-- <Project Path="Gone.csproj" /> -->
  <Folder Name="/src/web/"><File Path="notes.md" /><Project Path="../src/Api/Api.csproj"><Build /></Project></Folder>
  <Folder Name="/empty/" />
  <Project Path="Top.vbproj" />
</Solution>`
  const root = folder(t, { 'all/A.sln': `\uFEFF${old.replaceAll('\n', '\r\n')}`, 'all/B.slnx': fresh })
  const api = { path: 'src/Api/Api.csproj', folder: 'src/web' }
  assert.deepEqual(solution(root, 'all/A.sln'), { projects: [api], configurations: ['Debug', 'Staging'] })
  assert.deepEqual(solution(root, 'all/B.slnx'), {
    projects: [api, { path: 'all/Top.vbproj', folder: '' }],
    configurations: ['Debug', 'Staging'],
  })
})

test('reads a project with central versions, common properties and profiles', (t) => {
  const root = folder(t, {
    'Directory.Build.props': '<Project><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>',
    'Directory.Packages.props': '<Project><ItemGroup><PackageVersion Include="One" Version="1.2.3" /></ItemGroup></Project>',
    'src/Api/Api.csproj': `\uFEFF<Project Sdk="Microsoft.NET.Sdk.Web">
      <PropertyGroup><UserSecretsId>x</UserSecretsId></PropertyGroup>
      <ItemGroup>
        <!-- <PackageReference Include="Old" Version="1" /> -->
        <PackageReference Include="one" />
        <PackageReference Include="Two" Condition="'$(A)' > '1'"><Version>4.0</Version></PackageReference>
        <ProjectReference Include="..\\Core\\Core.fsproj" />
      </ItemGroup></Project>`,
    'src/Api/Properties/launchSettings.json': `{
      // the first one starts
      "profiles": { "http": { "commandName": "Project", "applicationUrl": "http://localhost:1" }, "IIS Express": { "commandName": "IISExpress" } } }`,
    'src/Api/Properties/PublishProfiles/Folder.pubxml': '<Project />',
  })
  const api = project(root, 'src/Api/Api.csproj')
  assert.deepEqual(api.packages, [{ id: 'one', version: '1.2.3' }, { id: 'Two', version: '4.0' }])
  assert.deepEqual(api.references, ['src/Core/Core.fsproj'])
  assert.deepEqual([api.framework, api.classic, api.web, api.runs, api.tests, api.secrets], ['net10.0', false, true, true, false, true])
  assert.deepEqual([api.profiles, api.publish], [['http'], ['Folder']])
})

test('knows the projects of .NET Framework in their old format', () => {
  const root = new URL('../check/classic', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
  const { projects } = solution(root, 'Classic.sln')
  assert.deepEqual(projects.map(({ path }) => path), ['App/App.csproj', 'Tests/Tests.csproj', 'Web/Web.vbproj'])
  const [app, tests, web] = projects.map(({ path }) => project(root, path))
  assert.ok([app, tests, web].every(({ classic, framework }) => classic && framework === '.NET Framework 4.8'))
  assert.deepEqual([app.runs, tests.runs, web.runs], [true, false, true])
  assert.deepEqual([app.tests, tests.tests, web.tests], [false, true, false])
  assert.deepEqual(app.packages, [{ id: 'Newtonsoft.Json', version: '13.0.3' }])
  assert.deepEqual(app.assemblies, ['Newtonsoft.Json', 'System'])
  assert.deepEqual([web.web, web.port, web.publish], [true, '8099', ['Folder']])
})
