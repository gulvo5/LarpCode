import { ButtonLoading } from "@opencode/ui/transitions"
import { Icon } from "@opencode/ui/icon"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useServer } from "@/runtime/server/current"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"

export function ProjectBackupButton(props: {
  readonly directory?: string
  readonly projectName?: string
  readonly compact?: boolean
  readonly class?: string
}) {
  const server = useServer()
  const language = useLanguage()
  const platform = usePlatform()

  const runBackup = async (): Promise<boolean> => {
    const dir = props.directory?.trim()
    if (!dir) return false
    try {
      const result = await server.ctx.sdk.api.experimental.project.backup({
        directory: dir,
        ...(props.projectName ? { label: props.projectName } : {}),
      })
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("project.backup.done"),
        description: language.t("project.backup.description", {
          count: result.fileCount,
          path: result.backupDir,
        }),
        actions:
          platform.platform === "desktop" && platform.revealPath
            ? [
                {
                  label: language.t("project.backup.openFolder"),
                  onClick: () => void platform.revealPath?.(result.backupDir),
                },
              ]
            : undefined,
      })
      return true
    } catch (error) {
      showToast({
        variant: "error",
        icon: "circle-exclamation",
        title: language.t("project.backup.failed"),
        description: formatServerError(error, language.t),
      })
      return false
    }
  }

  return (
    <Show when={props.directory}>
      <ButtonLoading
        action={runBackup}
        label={props.compact ? language.t("project.backup.short") : language.t("project.backup.action")}
        title={language.t("project.backup.tooltip")}
        icon={<Icon name="download" size="small" class="shrink-0" />}
        class={
          props.class ??
          "session-hud-chip session-hud-action h-6 min-w-[68px] rounded-[6px] px-2 text-[11.5px] hover:bg-v2-overlay-simple-overlay-hover"
        }
      />
    </Show>
  )
}
