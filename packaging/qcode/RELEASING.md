# Preparing a qcode release

The version in `packaging/qcode/package.json` determines the npm launcher and native executables. Use a new version for each release and match every `optionalDependencies` entry to it.

## Build and verify

The **qcode release packages** workflow builds the CLI on native runners. For the native Rune desktop app, see [the Rune build instructions](../../../rune-native/README.md). The deprecated Electron desktop is no longer part of this release workflow.

Use Node.js 24 and the Bun version in the fork’s `packageManager` field to build the CLI. From the `opencode` checkout:

```sh
bun install --frozen-lockfile
node packaging/qcode/build.mjs
```

To cross-build the complete npm release from a single host, install native dependencies for all targets in `opencode` with `bun install --frozen-lockfile --os='*' --cpu='*'`. Then run `./build.sh --all` from the parent checkout. It writes the launcher and all six native tarballs to `opencode/dist/qcode-tarballs`. On a checkout that contains only the fork, run `node packaging/qcode/build.mjs --all` and `npm pack` on the launcher and each generated native package directory.

Smoke-test each native package and the launcher together in an isolated npm prefix on the target OS. Check `qcode --version`, `qcode --help`, the interactive terminal, and a model request. Check macOS 15, 26, and 27 on Apple silicon, plus the supported Intel versions. Windows and Linux require a separately installed Ollama instance for local Ollama models.

## Publish

- **CLI.** Publish the six native tarballs first with `npm publish --access public <tarball>`. After all six are available at the matching version, publish the launcher the same way. Users can then install with `npm install --global @xr2/qcode`. The CLI uses the fork’s OpenCode configuration and data directories. npm manages CLI updates.

