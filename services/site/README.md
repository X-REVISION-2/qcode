# OpenCode site

This SolidStart site is part of the OpenCode Bun workspace.

## Developing

Run these commands from the `opencode` repository root to install dependencies and start the site.

```bash
bun install --frozen-lockfile
cd services/site
bun run dev
```

The workspace uses Bun's `catalog:` and `workspace:` dependency references.

### GitHub API

The Worker holds no GitHub token. Stars, contributors and avatars come from the build-time snapshot
(`script/github-snapshot.ts`, `src/lib/github-snapshot.json`). The changelog reads releases from the
GitHub API without a token (`src/lib/changelog.ts`, `src/lib/github-api.ts`), cached for 15 minutes in
memory and at the edge, with the snapshot as fallback. Without a token GitHub allows 60 calls an hour
per IP; in dev the last good releases are kept in `$TMPDIR/opencode-site-github/`, so a restart while
rate limited still has them. The snapshot script uses `GITHUB_TOKEN` when it is set (CI passes the
workflow's own token):

```bash
GITHUB_TOKEN=$(gh auth token) bun ./script/github-snapshot.ts
```

Never commit a token.

## Building and deploying

To build static files for lighttpd, run `bun run build:static`. The finished site is in
`dist/static`. The build starts a temporary local renderer and downloads the media in
`media-manifest.txt`, checking each file's size and SHA-256. Copy the contents of `dist/static`
to the web server, including `.well-known` and the `files` directory.

Use `lighttpd-static.conf` as a configuration fragment, set `site_root` to the absolute path on
the server, and enable `mod_redirect`. Check the full configuration with `lighttpd -tt -f
/path/to/lighttpd.conf` before reloading. The host's MIME configuration should include HTML,
JavaScript, CSS, JSON, XML, Markdown, WASM, fonts, images, audio, and video.

The static export captures the changelog, status, feeds and generated pages at build time. Rebuild
to refresh them. Markdown versions are available at their `.md` URLs. The Console, Data and other
services previously routed on opencode.ai are separate applications. Their server-side APIs and
the original Worker's complete redirect and content-negotiation behavior are not included. Site
canonical URLs and some links still point to opencode.ai.

For a Node server behind lighttpd, build and start from this directory:

```bash
bun run build:node
NODE_ENV=production STAGE=production HOST=127.0.0.1 PORT=4300 node .output/server/index.mjs
```

Copy `.output` to the deployment host and run the server with its working directory set to the
directory containing `.output`. Node 24 or newer is required. Configure lighttpd's `mod_proxy` to
forward requests to `127.0.0.1:4300`, and use a service manager to restart the server on boot.
The Node build and the Cloudflare build both write `.output`; rebuild the desired target when switching.

The site's large media files are stored separately. To serve them locally, put the files listed in
`media-manifest.txt` under `.output/public/files/site/2026-11/`, preserving their paths. See `MEDIA.md`.
The canonical URLs and some integrations still refer to opencode.ai.

From `services/site`, `bun run build` builds the production site and `bun run build -- --mode dev`
builds for the development Worker. Both use Nitro's `cloudflare-module` preset and write the Build Output
Specification tree in `.cloudflare/output`; `bun run deploy:dev` builds and runs
`cf deploy --prebuilt --mode dev`. `cloudflare.config.ts` defines the Worker (`opencode-site-dev` on
dev.opencode.ai, `opencode-site-production` on opencode.ai), its bindings and its routes. CI deploys on
pushes to `dev` and `production` (`.github/workflows/deploy-site.yml`). Production takes no routes until
`productionOwnsRoot` is switched on.

Each build also carries the hashed scripts and stylesheets of the last 20 builds it replaces (for up to a
week), downloaded from the live site's `/_build/retained.json`, so pages already open keep loading their
code after a deploy (`script/retain-assets.ts`). A rollback in the Cloudflare dashboard restores the older
version's assets only, so tabs opened on the rolled-back build reload once.

The V2 docs at `/docs` and the V1 docs at `/v1/docs` are part of this app (`src/docs/`, see `src/docs/AGENTS.md`).
`script/build.ts` prerenders them into the Worker's assets after `vite build`. A `/docs` URL without a V2 page
redirects to the same path on the V1 docs.
