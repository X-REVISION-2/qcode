import { For, Show } from "solid-js"
import { ExternalArrow, NewTab } from "~/component/site/icons"
import { siteLinks } from "~/component/site/links"
import { Wordmark } from "~/component/site/marks"
import { AgentIcon, Bracket, ThemeCycle } from "~/component/site/site-controls"
import { useI18n } from "~/context/i18n"
import { route, type Locale } from "~/lib/language"
import type { DocsSet } from "../config"
import type { V1Locale } from "../lib/v1-navigation"

/**
 * The site's footer as its list layout renders by default (site.tsx): the secondary links and the
 * status, the theme switch with the page's Markdown, the copyright and the wordmark. The latest docs
 * pick their language where the site does, in the secondary links; the V1 docs' pages have a select
 * beside the theme switch instead. client.ts fills in the status and drives the theme switch, the
 * select and the picker.
 */
export function DocsFooter(props: {
  set: DocsSet
  slug: string
  locale: Locale
  markdown?: string
  languages?: (V1Locale & { href: string })[]
  current?: V1Locale
}) {
  const i18n = useI18n()
  // Settings › Footer links "community" (the default): no X, and Discord as "Community".
  const links = siteLinks(i18n.t, (path) => route(props.locale, path)).secondary.flatMap((item) =>
    "social" in item
      ? []
      : "community" in item
        ? [{ label: item.community, href: item.href, external: true }]
        : [{ label: item.label, href: item.href, external: "external" in item && !!item.external }],
  )
  return (
    <footer data-component="site-footer" data-layout="list" data-section="footer">
      <div data-slot="secondary">
        <nav data-component="secondary-nav" aria-label={"Secondary"}>
          <ul>
            <For each={links}>
              {(item) => (
                <li>
                  <a href={item.href} target={item.external ? "_blank" : undefined}>
                    <Bracket />
                    {item.label}
                    <Show when={item.external}>
                      <ExternalArrow />
                      <NewTab />
                    </Show>
                  </a>
                </li>
              )}
            </For>
            <li>
              <a
                href="https://status.opencode.ai"
                target="_blank"
                rel="noopener"
                data-component="status"
                data-state="unknown"
                title={"Status unavailable"}
              >
                <span data-slot="bars" aria-hidden="true">
                  <For each={[0, 1, 2, 3, 4, 5]}>{() => <span data-state="unknown" />}</For>
                </span>
                <span data-slot="status-label">
                  <span data-slot="sr-only">
                    {"Status: "}
                    {"Status unavailable"}
                  </span>
                  <span data-slot="status-text" aria-hidden="true">
                    {"Status"}
                  </span>
                </span>
                <ExternalArrow />
                <NewTab />
              </a>
            </li>
          </ul>
        </nav>
        <div data-slot="footer-controls">
          <div
            data-component="theme-toggle"
            data-variant="cycle"
            role="group"
            aria-label={"Theme and view"}
          >
            <ThemeCycle theme="system" onChange={() => undefined} />
            <Show when={props.markdown}>
              {(href) => (
                <a href={href()} aria-label={"View this page as Markdown"} data-funnel="markdown-view:on">
                  <AgentIcon />
                </a>
              )}
            </Show>
          </div>

        </div>
        <span data-slot="copyright">
          <bdi dir="ltr">
            ©{new Date().getFullYear()}{" "}
            <a href="https://anoma.ly" aria-label="Anomaly">
              Anomaly
            </a>
          </bdi>
        </span>
      </div>
      <div data-slot="main">
        <div data-component="wordmark">
          <Wordmark hatch={1} nodes entrance="off" />
        </div>
      </div>
    </footer>
  )
}
