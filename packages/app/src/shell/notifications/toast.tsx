import { SuccessCheck } from "@opencode/ui/transitions"
import { Icon, type IconProps } from "@opencode/ui/icon"
import { showToast as showUiToast, Toast, toaster, type ToastOptions } from "@opencode/ui/toast"
import { createEffect } from "solid-js"
import { Predicate } from "effect"
import { useLanguage } from "@/runtime/i18n/language"
import { acknowledgeLocalStorageNotice, localStorageNoticePending } from "@/runtime/persistence/storage"

type AppToastOptions = Omit<ToastOptions, "icon" | "variant"> & {
  icon?: IconProps["name"]
  variant?: ToastOptions["variant"] | "info"
}

export function ToastRegion() {
  const language = useLanguage()

  // A write can fail before this region mounts, so the notice waits in storage state until shown once.
  createEffect(() => {
    if (!localStorageNoticePending()) return
    acknowledgeLocalStorageNotice()
    showAppToast({
      variant: "error",
      title: language.t("toast.storage.writeFailed.title"),
      description: language.t("toast.storage.writeFailed.description"),
    })
  })

  return <Toast.Region />
}

function mapVariant(variant: AppToastOptions["variant"]) {
  if (variant === "success" || variant === "error" || variant === "loading") return variant
  return "default"
}

function showAppToast(options: AppToastOptions | string) {
  if (Predicate.isString(options)) {
    return showUiToast(options)
  }

  const iconName = options.icon ?? (options.variant === "success" ? "check" : undefined)

  return showUiToast({
    ...options,
    variant: mapVariant(options.variant),
    icon:
      options.variant === "success"
        ? () => <SuccessCheck compact size={16} />
        : iconName
          ? () => <Icon name={iconName} />
          : undefined,
  })
}

export function dismissToast(id: number | undefined) {
  if (id === undefined) return
  toaster.dismiss(id)
}

export { showAppToast as showToast }
