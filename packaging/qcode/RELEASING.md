# Preparing a qcode release

The version in `packaging/qcode/package.json` determines the npm launcher, native executables, and Desktop installers. Use a new version for each release and match every `optionalDependencies` entry to it.

## Build and verify

The **qcode release packages** workflow builds each target on its native runner and smoke-tests the installed npm CLI. Download the `qcode-<target>` and `qcode-desktop-<target>` artifacts from the same successful workflow run.

| Target | Desktop installer |
| --- | --- |
| macOS 15, 26, and 27, Apple silicon | arm64 DMG |
| macOS 15 and 26, supported Intel Macs | x64 DMG |
| Windows x64 and ARM64 | NSIS EXE |
| glibc-based Linux x64 and ARM64 | AppImage and DEB |

Use Node.js 24 and the Bun version in the fork’s `packageManager` field to build the release. From the `opencode` checkout, prepare the packages for the current machine:

```sh
bun install --frozen-lockfile
node packaging/qcode/build.mjs
node packaging/qcode/desktop.mjs
```

The Desktop installer is written to `dist/qcode-desktop`. Installers are built on the target OS. The versioned native npm package in `packaging/qcode/dist/<target>` supplies the bundled backend. You can pass a target like `darwin-x64` to both commands if you installed dependencies for that architecture.

To cross-build the complete npm release from a single host, install native dependencies for all targets in `opencode` with `bun install --frozen-lockfile --os='*' --cpu='*'`. Then run `./build.sh --all` from the parent checkout. It writes the launcher and all six native tarballs to `opencode/dist/qcode-tarballs`. On a checkout that contains only the fork, run `node packaging/qcode/build.mjs --all` and `npm pack` on the launcher and each generated native package directory.

Smoke-test each native package and the launcher together in an isolated npm prefix on the target OS. Check `qcode --version`, `qcode --help`, the interactive terminal, and a model request. Open each Desktop installer and verify that the application starts its bundled backend and opens a session. Check macOS 15, 26, and 27 on Apple silicon, plus the supported Intel versions. Windows and Linux require a separately installed Ollama instance for local Ollama models.

## Publish

- **Desktop.** The default Mac DMGs contain ad hoc signed apps. The default Windows installers are unsigned. To build for public distribution with code signing, set `QCODE_DESKTOP_SIGN=1` and provide the standard electron-builder signing credentials. macOS requires a Developer ID Application certificate and an Apple notarization credential. Build the signed installer and verify its signature and notarization before attaching it to the release. Desktop updates are installed by downloading a newer installer.
- **CLI.** Publish the six native tarballs first with `npm publish --access public <tarball>`. After all six are available at the matching version, publish the launcher the same way. Users can then install with `npm install --global @xr2/qcode`. The CLI uses the fork’s OpenCode configuration and data directories. npm manages CLI updates.

