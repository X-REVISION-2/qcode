import { siteLinks } from "~/component/site/links"
import { navDefaults } from "~/component/site/settings"
import { providerMarks } from "~/lib/providers"
import { blocks, link, type MarkdownContext } from "~/lib/markdown"

/** The home page as Markdown, for `/index.md` and the in-page Markdown view. */
export function homeMarkdown(context: MarkdownContext) {
  const links = siteLinks(context.t, context.route, context.consoleRoute)

  return blocks(
    "# qcode",
    "Built on OpenCode",
    "## Install qcode",
    "```sh\nnpx @xr2/qcode@latest install\n```",
    "## Supported providers",
    `Connect a provider from the model catalog or add your own. ${link("See the provider guide", context.route("/docs/providers"))}`,
    providerMarks.map((provider) => `- ${provider.name}`).join("\n"),
    "---",
    [
      ...links.nav.filter((item) => navDefaults.some((entry) => entry.id === item.id && entry.visible)),
      links.github,
      ...links.secondary,
      links.status,
    ]
      .map((item) => `- ${link(item.label, item.href)}`)
      .join("\n"),
    `© ${new Date().getFullYear()} ${link("Anomaly", "https://anoma.ly")}`,
  )
}
