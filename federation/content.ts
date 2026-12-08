// Converts the blog's static-mode HTML into the small subset that Fediverse
// servers (Mastodon, Misskey, etc.) render consistently. Site-only markup such
// as heading anchors, classes and containers is removed; images are dropped
// here because the Note carries them as attachments.

const KEEP = new Set(["p", "br", "strong", "b", "em", "i", "del", "s", "code", "pre", "blockquote", "ul", "ol", "li"])
const HEADING = /^h[1-6]$/

const decodeAttr = (value: string) =>
  value.replaceAll("&quot;", "\"").replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
const encodeAttr = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

function attr(tag: string, name: string) {
  const match = new RegExp("\\s" + name + "=\"([^\"]*)\"").exec(tag)
  return match ? decodeAttr(match[1]) : undefined
}

function absoluteHref(href: string | undefined, page: URL) {
  if (!href) return undefined
  try {
    const url = new URL(href, page)
    // Fragment links point into the blog page layout and mean nothing remotely.
    if (url.origin === page.origin && url.pathname === page.pathname && url.hash) return undefined
    return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}

export function toFediverseHtml(html: string, page: URL): string {
  const out: string[] = []
  // Each open <a> records whether its closing tag should be emitted.
  const anchors: boolean[] = []
  let pre = 0
  let skip = 0

  for (const part of html.split(/(<[^>]+>)/)) {
    if (!part) continue
    if (!part.startsWith("<")) {
      if (skip) continue
      if (pre) out.push(part)
      // Newlines between block tags are layout, but spaces between inline tags are text.
      else if (part.trim() || !part.includes("\n")) out.push(part.replace(/\s*\n\s*/g, " "))
      continue
    }

    const match = /^<(\/?)([a-zA-Z][\w-]*)/.exec(part)
    if (!match) continue
    const closing = match[1] === "/"
    const name = match[2].toLowerCase()

    // Heading anchors ("#") and footnote back-links ("↩") are page chrome; drop them with their text.
    if (name === "a" && !closing && /class="[^"]*(?:header-anchor|footnote-backref)/.test(part)) {
      skip++
      anchors.push(false)
      continue
    }
    if (name === "a" && closing) {
      const emit = anchors.pop()
      if (skip && emit === false) skip--
      else if (emit) out.push("</a>")
      continue
    }
    if (skip) continue

    if (name === "a") {
      const href = absoluteHref(attr(part, "href"), page)
      anchors.push(!!href)
      if (href) out.push("<a href=\"" + encodeAttr(href) + "\">")
    } else if (HEADING.test(name) || name === "summary") {
      out.push(closing ? "</strong></p>" : "<p><strong>")
    } else if (name === "pre") {
      pre += closing ? -1 : 1
      out.push(closing ? "</pre>" : "<pre>")
    } else if (name === "br") {
      out.push("<br>")
    } else if (KEEP.has(name)) {
      out.push(closing ? "</" + name + ">" : "<" + name + ">")
    } else if (name === "table") {
      out.push(closing ? "</p>" : "<p>")
    } else if (closing && (name === "td" || name === "th")) {
      out.push(" ")
    } else if (closing && name === "tr") {
      out.push("<br>")
    }
    // Everything else (img, div, span, details, table, sup, ...) is unwrapped.
  }

  return out.join("")
    .replace(/\s*(?:<br>\s*)+<\/p>/g, "</p>")
    .replace(/<p>\s*(?:<br>\s*)*<\/p>/g, "")
    .replace(/(<br>\s*){3,}/g, "<br><br>")
    .trim()
}
