import { describe, expect, test } from "bun:test"
import { createTwoFilesPatch } from "diff"
import {
  extractNewFileFromPatch,
  extractWebsiteFromAssistantText,
  extractWebsiteFromHtmlFile,
  resolvePatchedFileContent,
} from "./site-preview-extract"
import {
  activeDockedSite,
  dockedSitesForSession,
  dockSiteToSidebar,
  isSiteDocked,
  isWidgetPinned,
  lookupSessionSiteAsset,
  pinnedWidgets,
  pinWidgetToSidebar,
  registerSessionSiteAsset,
  undockSiteFromSidebar,
  unpinWidgetFromSidebar,
} from "./site-preview-store"

describe("site-preview extraction & docking store", () => {
  test("extracts HTML, companion CSS, and companion JS from assistant markdown response", () => {
    const markdown = [
      "Here is a landing page:",
      "```html",
      "<!DOCTYPE html><html><head><title>Neon Studio</title></head><body><main><h1>Hello Studio</h1></main></body></html>",
      "```",
      "```css",
      "body { background: #090b10; color: #fff; }",
      "```",
      "```js",
      "console.log('ready')",
      "```",
    ].join("\n")

    const site = extractWebsiteFromAssistantText(markdown, "part-1", false)
    expect(site).toBeDefined()
    expect(site?.title).toBe("Neon Studio")
    expect(site?.url).toBe("http://localhost:3000/neon-studio")
    expect(site?.html).toContain("background: #090b10")
    expect(site?.html).toContain("console.log('ready')")
  })

  test("does not trigger while fenced HTML block is still streaming unclosed", () => {
    const partial = "```html\n<!DOCTYPE html><html><head><title>Partial</title></head><body><div>Hello</div>"
    expect(extractWebsiteFromAssistantText(partial, "part-stream", true)).toBeUndefined()
  })

  test("inlines sibling CSS and JS files when extracting written HTML file", () => {
    const html = `<!DOCTYPE html><html><head><title>App Page</title><link rel="stylesheet" href="./styles.css"></head><body><h1>Hi</h1><script src="./app.js"></script></body></html>`
    const site = extractWebsiteFromHtmlFile({
      id: "site-file:index.html",
      filePath: "web/index.html",
      htmlContent: html,
      source: "write",
      lookupAsset: (ref) => {
        if (ref === "./styles.css") return "h1 { color: #38bdf8; }"
        if (ref === "./app.js") return "document.body.dataset.ready = '1'"
        return undefined
      },
    })

    expect(site).toBeDefined()
    expect(site?.title).toBe("App Page")
    expect(site?.url).toBe("http://localhost:3000/index-html".replace("-html", ".html"))
    expect(site?.html).toContain('<style data-inlined="./styles.css">')
    expect(site?.html).toContain("color: #38bdf8")
    expect(site?.html).toContain('<script data-inlined="./app.js">')
  })

  test("reconstructs newly written HTML file from jsdiff patch and handles edits", () => {
    const original = "<!DOCTYPE html>\n<html><head><title>V1</title></head><body><h1>Initial Headline</h1></body></html>\n"
    const updated = "<!DOCTYPE html>\n<html><head><title>V2</title></head><body><h1>Updated Headline</h1></body></html>\n"

    const writePatch = createTwoFilesPatch("index.html", "index.html", "", original)
    const reconstructed = extractNewFileFromPatch(writePatch)
    expect(reconstructed?.trim()).toBe(original.trim())

    const editPatch = createTwoFilesPatch("index.html", "index.html", original, updated)
    const patched = resolvePatchedFileContent({
      patch: editPatch,
      previousContent: original,
    })
    expect(patched).toContain("Updated Headline")
  })

  test("docks websites to sidebar and restores back to chat", () => {
    const sessionID = "ses-site-test"
    registerSessionSiteAsset(sessionID, "style.css", "body { margin: 0; }")
    expect(lookupSessionSiteAsset(sessionID, "./style.css")).toBe("body { margin: 0; }")

    const site = extractWebsiteFromAssistantText(
      "```html\n<!DOCTYPE html><html><head><title>Shop UI</title></head><body><section><h1>Catalog</h1></section></body></html>\n```",
      "part-shop",
      false,
    )!

    expect(isSiteDocked(sessionID, site.id)).toBe(false)
    dockSiteToSidebar(sessionID, site)
    expect(isSiteDocked(sessionID, site.id)).toBe(true)
    expect(dockedSitesForSession(sessionID).length).toBe(1)
    expect(activeDockedSite(sessionID)?.title).toBe("Shop UI")

    undockSiteFromSidebar(sessionID, site.id)
    expect(isSiteDocked(sessionID, site.id)).toBe(false)
    expect(dockedSitesForSession(sessionID).length).toBe(0)
  })

  test("extracts widget fences and enforces global max-6 pin cap", () => {
    const markdown = [
      "Interactive card:",
      "```widget",
      "<div><button>Ping</button><span>Live metrics widget panel</span></div>",
      "```",
    ].join("\n")

    const extracted = extractWebsiteFromAssistantText(markdown, "part-widget-1", false)
    expect(extracted).toBeDefined()
    expect(extracted?.source).toBe("markdown")
    expect(extracted?.title).toBe("Interactive Widget")

    const createdIDs: string[] = []
    for (let i = 1; i <= 6; i++) {
      const item = {
        id: `widget-cap-${i}`,
        title: `Widget ${i}`,
        url: `http://localhost:3000/widget-${i}`,
        html: `<div>Widget ${i}</div>`,
        source: "markdown" as const,
      }
      createdIDs.push(item.id)
      pinWidgetToSidebar(item)
      expect(isWidgetPinned(item.id)).toBe(true)
    }

    expect(pinnedWidgets().length).toBe(6)
    createdIDs.push("widget-cap-7")
    pinWidgetToSidebar({
      id: "widget-cap-7",
      title: "Newest Widget",
      url: "http://localhost:3000/newest-widget",
      html: "<div>Newest Widget</div>",
      source: "markdown",
    })
    expect(pinnedWidgets().length).toBe(6)
    expect(isWidgetPinned("widget-cap-7")).toBe(true)
    expect(isWidgetPinned("widget-cap-1")).toBe(false)

    for (const id of createdIDs) unpinWidgetFromSidebar(id)
    expect(pinnedWidgets().length).toBe(0)
  })
})
