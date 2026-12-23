# Services

Independently deployed services supporting OpenCode live here. Runtime packages
and clients live in `packages/`. [qcode Web](./accounts) runs on each shared computer. Google sign-in uses a shared static page at `ai.xr2.dev`.

| Service                | Purpose                                  | Deployment                   |
| ---------------------- | ---------------------------------------- | ---------------------------- |
| [`site`](./site)       | The opencode.ai website and V2 docs      | `deploy-site.yml`, `cf`      |
| [`legacy`](./legacy)   | Deprecated: opncd.ai and api.opencode.ai | `deploy.yml`, `cf`           |
| [`data`](./data)       | The /data site, its OG images and sync   | `deploy.yml`, `cf`           |
| [`updates`](./updates) | Release metadata and update selection    | `release.yml`, Wrangler      |
| [`files`](./files)     | Public file distribution at `/files/*`   | `deploy-files.yml`, Wrangler |

These directories are Bun workspaces. Run package commands from each service's
directory. Repository-wide Turbo commands discover them through `services/*`.
