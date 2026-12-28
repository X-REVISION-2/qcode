# Preparing a qcode release

Set `version` and all six `optionalDependencies` in [package.json](package.json) to the same new version. Use the Bun version pinned in the repository root. The [native Desktop release](https://github.com/X-REVISION-2/qcode-desktop) uses the same version and the exact Darwin ARM64 CLI built here.

## Build and verify

Run from the repository root. The web build needs PowerShell, the wasm32 target and the matching wasm-bindgen CLI listed in [web.ps1](../../packages/desktop/scripts/web.ps1). For an unchanged web client you can instead set `OPENCODE_WEB_DIR` to an absolute path containing the verified unpacked web assets and skip the PowerShell step.

```sh
set -e
bun install --frozen-lockfile --os='*' --cpu='*'
(cd packages/desktop && pwsh scripts/web.ps1 -NoServe)
node packaging/qcode/build.mjs --all
version=$(node -p 'require("./packaging/qcode/package.json").version')
out="$PWD/dist/qcode-tarballs"
mkdir -p "$out"
for pkg in ./packaging/qcode/dist/* ./packaging/qcode; do
  npm pack --ignore-scripts --pack-destination "$out" "$pkg"
done
(cd "$out" && shasum -a 256 *-"$version".tgz >SHA256SUMS && shasum -a 256 -c SHA256SUMS)
platform=$(node -p 'process.platform + "-" + process.arch')
npm install --offline --prefix dist/smoke "$out/xr2-qcode-$version.tgz" "$out/xr2-qcode-$platform-$version.tgz"
dist/smoke/node_modules/.bin/qcode --version
dist/smoke/node_modules/.bin/qcode --help
```

Check the package names, versions, native architectures and included files. Exercise the launcher and native package together on each available OS. Verify the CLI serves the web client. For Desktop, pass `packaging/qcode/dist/darwin-arm64/bin/qcode-native` to the macOS release script.

## Publish

Tag the verified commit as `v<version>` on GitHub and attach the seven tarballs and SHA256SUMS. Keep npm publication separate. In the verified tarball directory, run the following with the release version. Check your npm account has publish access to the xr2 scope.

```sh
(
  set -e
  version=1.6.0
  shasum -a 256 -c SHA256SUMS
  npm whoami
  for platform in darwin-arm64 darwin-x64 linux-arm64 linux-x64 win32-arm64 win32-x64; do
    npm publish "./xr2-qcode-$platform-$version.tgz" --access public --tag latest
  done
  npm publish "./xr2-qcode-$version.tgz" --access public --tag latest
)
```
