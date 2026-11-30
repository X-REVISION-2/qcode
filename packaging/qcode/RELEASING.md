# Publishing qcode

Every push to `dev` builds and smoke-tests the npm packages for all supported platforms. Download the `qcode-npm-*` artifacts from the Actions run to inspect them.

To publish, update the version in `package.json` and all six optional dependency versions together, and merge that change into `dev`. In GitHub Actions, run **Publish qcode to npm** on `dev`. It rebuilds and tests all packages from the selected commit, then publishes the six native packages followed by the launcher. Each release needs a new npm version.

Create an `npm` GitHub environment and add an `NPM_TOKEN` secret with permission to publish all seven `@xr2/qcode` packages. Configure any desired environment approval rules in GitHub. A failed run may leave some native packages published; npm versions cannot be republished, so resolve the partial release before retrying.
