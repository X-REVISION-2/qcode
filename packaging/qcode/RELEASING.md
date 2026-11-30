# Publishing qcode

Every push to `dev` builds and smoke-tests the npm packages for all supported platforms. Download the `qcode-npm-*` artifacts from the Actions run to inspect them.

In GitHub Actions, run **Publish qcode to npm** on `dev`. It checks the configured version against the launcher and all six native packages on npm. If any package already has that version, it increments the patch number until it finds one available for all seven. It applies that version to the build, rebuilds and tests all packages, then publishes the six native packages followed by the launcher. The version in the repository is not changed; set it in `package.json` when you want a different major or minor release.

Create an `npm` GitHub environment and add an `NPM_TOKEN` secret with permission to publish all seven `@xr2/qcode` packages. Configure any desired environment approval rules in GitHub. A failed run may leave some native packages published; npm versions cannot be republished, so resolve the partial release before retrying.
