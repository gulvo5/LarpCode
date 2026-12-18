import { Index, Show, createMemo } from "solid-js"
import { useMarkdown } from "../context/markdown"
import { writeClipboard } from "./copy"
import { linkSegments } from "./link-segments"

/** Plain text with every http(s) URL rendered as a link (copying on click when configured by host). */
export function LinkedText(props: { text: string }) {
  const markdown = useMarkdown()
  const segments = createMemo(() => linkSegments(props.text))

  const handleClick = (event: MouseEvent, href: string) => {
    if (!markdown?.copyExternalLinks) return

    if (event.defaultPrevented || event.button !== 0) return

    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

    if (window.getSelection()?.isCollapsed === false) return

    event.preventDefault()
    event.stopPropagation()

    void writeClipboard(href).then((copied) => {
      if (!copied) return

      markdown.onCopyLink?.(href)
    })
  }

  return (
    <Index each={segments()}>
      {(segment) => (
        <Show when={segment().href} fallback={segment().text}>
          {(href) => (
            <a
              data-slot="linked-text-link"
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => handleClick(event, href())}
            >
              {segment().text}
            </a>
          )}
        </Show>
      )}
    </Index>
  )
}
