export function NotificationBadge(props: {
  readonly open: boolean
  readonly count?: number | string
  readonly tone?: "accent" | "success" | "warning"
  readonly compact?: boolean
  readonly class?: string
  readonly label?: string
}) {
  return (
    <span
      class={`t-badge ${props.class ?? ""}`}
      data-open={props.open ? "true" : "false"}
      data-tone={props.tone ?? "accent"}
      data-compact={props.compact ? "true" : undefined}
      aria-label={props.open ? props.label : undefined}
      aria-hidden={props.open && props.label ? undefined : "true"}
    >
      <span class="t-badge-dot">{props.compact ? "" : (props.count ?? 1)}</span>
    </span>
  )
}
