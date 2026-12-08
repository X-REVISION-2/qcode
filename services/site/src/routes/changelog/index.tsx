import { Link, Meta, Title } from "@solidjs/meta"
import { useSearchParams } from "@solidjs/router"
import { Show, Suspense } from "solid-js"
import { Site } from "~/component/site/site"
import { LocaleLinks } from "~/component/locale-links"
import { ShareMeta } from "~/component/share-meta"
import { ogImage } from "~/lib/og"
import { breadcrumbData, JsonLd } from "~/component/structured-data"
import { changelogPage } from "~/lib/changelog"
import { areaKeys, changelogQuery } from "~/lib/changelog-notes"
import { useI18n } from "~/context/i18n"
import { pageData } from "~/lib/page-data"
import { useLanguage } from "~/context/language"
import {
  ChangelogPages,
  ChangelogSettings,
  ChangelogTimeline,
  ChangelogToolbar,
  ChangelogUnavailable,
} from "~/component/site/changelog-entry"
import { useMarkdown } from "~/component/site/use-markdown"
import { PageTitle } from "~/component/site/sticky-title"
import { staticRender } from "~/lib/static-render"

export default function Changelog() {
  const i18n = useI18n()
  const language = useLanguage()
  const [params] = useSearchParams()
  // `?page=2` for older updates and `?area=desktop,terminal` to filter; both are shareable URLs.
  const page = () => Number(params.page ?? 1) || 1
  const filter = () => areaKeys(params.area)
  const view = pageData(() => changelogPage(page(), filter()))
  const markdown = useMarkdown("/changelog", (context, pages) => pages.changelogMarkdown(context), {
    changelog: view,
  })
  const feed = () => language.route(`/changelog.xml${changelogQuery({ filter: filter() })}`)

  return (
    <Site
      page="changelog"
      settings={import.meta.env.DEV ? (section) => <ChangelogSettings section={section} /> : undefined}
      markdown={markdown}
    >
      <Title>{"OpenCode | Changelog and release notes for every version"}</Title>
      <ShareMeta
        title={"OpenCode | Changelog and release notes for every version"}
        description={"Release notes for every OpenCode version, with the new features, improvements and fixes in the desktop app, terminal UI, mobile app and SDK."}
        image={ogImage("/changelog")}
        englishOnly
      />
      {/* Filtered views point to the full changelog; older pages are their own pages. English only. */}
      <LocaleLinks path={`/changelog${changelogQuery({ page: page() })}`} englishOnly />
      <Meta name="description" content={"Release notes for every OpenCode version, with the new features, improvements and fixes in the desktop app, terminal UI, mobile app and SDK."} />
      <Link rel="alternate" type="application/rss+xml" title={"OpenCode | Changelog and release notes for every version"} href={feed()} />
      <JsonLd
        data={breadcrumbData([
          { name: "Home", path: "/" },
          { name: "Changelog", path: language.route("/changelog") },
        ])}
      />

      <section data-component="hero">
        <PageTitle title={"Changelog"} />
        <p>{"New updates and improvements to OpenCode"}</p>
      </section>

      {/* Its own boundary, as on the product pages: without it the whole page renders again on the
          server once GitHub's releases arrive, and the head tags it adds show twice. */}
      <Suspense>
        <Show when={view()}>
          {(current) => (
            <Show
              when={current().ok}
              fallback={
                <section data-component="block">
                  <div data-slot="body">
                    <ChangelogUnavailable />
                  </div>
                </section>
              }
            >
              <section data-component="block" data-slot="timeline">
                <ChangelogToolbar view={current()} />
                <Show
                  when={current().entries.length > 0}
                  fallback={<p data-slot="lead">{"No updates in these areas yet."}</p>}
                >
                  {/* Collapsed lists load from each entry's page, which has the same notes unless a filter
                      leaves some out. Hydrated (vite dev) there is no script to load them. */}
                  <ChangelogTimeline
                    entries={current().entries}
                    level={2}
                    limit={6}
                    defer={staticRender() && current().filter.length === 0}
                  />
                </Show>
                <ChangelogPages view={current()} />
              </section>
            </Show>
          )}
        </Show>
      </Suspense>
    </Site>
  )
}
