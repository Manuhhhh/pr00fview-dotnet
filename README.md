# .NET for Pr00fview

A solution panel for [Pr00fview](https://github.com/Manuhhhh/pr00fview), modelled on Solution Explorer,
the Error List and the NuGet manager of Visual Studio. It works with modern .NET on every system, and
with projects of .NET Framework in their old format: completely on Windows with Visual Studio, and
[in part on Linux and macOS](#net-framework-without-visual-studio). It also adds colors, icons and
commands for F# and Visual Basic.

For the C# editor itself (colors, language server, tests of each file) add
[pr00fview-csharp](https://github.com/Manuhhhh/pr00fview-csharp). Both can be installed together.

## Install

In Pr00fview, open **Extensions**, press **+**, choose **Install from GitHub…** and paste:

    https://github.com/Manuhhhh/pr00fview-dotnet

Or from a terminal:

    pr00fview --install https://github.com/Manuhhhh/pr00fview-dotnet

Then restart Pr00fview, switch on the extensions and press **Allow…** on **.NET solution**. Installing
from a link needs a Pr00fview later than 0.6.0; with an earlier one, clone this repository and install
each folder with `pr00fview --install <folder>`.

## What it needs

| Tool | For |
| --- | --- |
| [Node.js](https://nodejs.org) 20 or later, in `PATH` | The panel |
| [.NET SDK](https://dotnet.microsoft.com/download) in `PATH`; tested with version 10 | Modern projects |
| Windows with [Visual Studio](https://visualstudio.microsoft.com/downloads/) or its Build Tools, 2022 17.8 or later | Projects of .NET Framework, on Windows |
| [Mono](https://www.mono-project.com) in `PATH`; tested with versions 6.8 and 6.12 | Running and testing projects of .NET Framework on Linux and macOS. Building does not need it |

Some Linux distributions package ASP.NET Core apart from the SDK; web projects need it.

## What each folder adds

| Folder | Adds | Runs a program |
| --- | --- | --- |
| `dotnet` | Colors for F#, Visual Basic, project files, `.config` files and solutions; icons; the commands **Run**, **Watch**, **This script**, **Build** and **All tests** for F# and Visual Basic | Only the command you press, in a terminal |
| `dotnet-solution` | **Solution Explorer** and what goes with it | `dotnet` and, the tools of Visual Studio on Windows or `mono` elsewhere, when you press a button |

These programs run with your permissions and are not in a sandbox. Building a project can run code of
that project, so allow the panel only where you trust it.

## The panel

Each thing is where Visual Studio has it.

- **Solution Explorer**, at the side: the solution, its folders and projects and, in each project, its
  **Dependencies** and files. Press a file to open it. The startup project stands out. With several solutions, a
  list at the top chooses one; projects that are in none of them are there too.
- **Right click** on a solution, project, folder, package or reference for what can be done with it: build,
  add a class, manage its NuGet packages, set it as startup project, edit its file.
- **The top bar**: the menus **Project**, **Build**, **Test** and **Tools**, the configuration, the startup project
  and its launch profile when there are several, and **▶** to start.
- **Error List** and **Output**, under the code. Press an error to go to its line.

These open over the code:

| Window | What it does | .NET Framework |
| --- | --- | --- |
| NuGet: Browse | Searches NuGet and installs packages in the chosen project. `Name@version` installs that version | No |
| NuGet: Installed | Lists the packages of the project and removes them | Only lists them |
| NuGet: Updates | Finds newer versions, known vulnerabilities and deprecated packages in the solution, and updates them one by one | No |
| Reference Manager | Adds or removes references to other projects of the solution | Only lists them |
| User Secrets | User secrets for development. It shows their names, never their values | No |
| Publish | Publishes with a profile of the project or to a folder | Web projects, on Windows |
| Add New Item | Creates a class, an interface or, in a web project, an API controller in C#, with the namespace of its folder, and opens it. A right click on a folder of the explorer of Pr00fview creates them too | No |
| Create a new project | Creates a project from a template of the SDK and adds it to the solution | No |

The top bar, the right click, opening files and what goes under the code need a Pr00fview later than 0.7.0. With an
earlier one, the panel has the buttons at the side and the output and the errors over the code.

Because it adds to the top bar, the panel starts with the project once you allow it.

On Windows, a solution with any project of .NET Framework in its old format is built with the MSBuild of Visual
Studio, its packages in `packages.config` are restored, its tests run with `vstest.console` and its web
projects start in IIS Express. A project for `net48` that starts with `<Project Sdk=…>` is a modern one.

## .NET Framework without Visual Studio

On Linux and macOS the panel builds those projects with the .NET SDK. It downloads with NuGet, from the
sources that your `nuget.config` names:

- the packages of `packages.config`, which it copies to `packages`, beside the solution;
- the [reference assemblies](https://learn.microsoft.com/dotnet/framework/migration-guide/reference-assemblies)
  that Microsoft publishes;
- to run tests, the runner of Visual Studio (`Microsoft.TestPlatform`, about 160 MB once unpacked).

| | Builds | Runs and tests |
| --- | --- | --- |
| Programs, libraries and tests in C# or Visual Basic | Yes | With Mono |
| Web projects | Compiles them; does not publish | Needs Windows with IIS Express |
| WPF, and projects that use `PackageReference` in the old format | No: the panel says so | No |

Mono is not all of .NET Framework, so test on Windows what will run there. Windows Forms projects with
images in their `.resx` files do not build with the SDK. Another folder for packages, set with
`repositoryPath`, is not read. The macOS part has not been tried.

## Limits

- Projects are read as text, without evaluating MSBuild: a value that depends on a property or a
  condition is shown as it is written.
- The tree shows the files of the folder of each project, also those that the project leaves out. It reads
  them again each time you use it.
- An error in a file outside the open folder cannot be opened.
- **▶** starts without debugging: there is no debugger.
- What you run from the panel cannot read from the keyboard.
- **Updates** checks packages one project at a time in a solution with projects of .NET Framework, and
  leaves those projects out.
- Not included: the designers of Windows Forms and WPF, ClickOnce and a profiler.

## Development

    npm test                               # no dependencies
    node check/modern.mjs <folder>         # every button, on a copy of a solution, with the real SDK
    node check/classic.mjs                 # .NET Framework; Windows with Visual Studio, or the SDK and Mono

`check/modern.mjs` expects the sample solution it was written for, which is not in this repository.
Each folder is installed by itself, so none can use files of another.

## License

[MIT](LICENSE)
