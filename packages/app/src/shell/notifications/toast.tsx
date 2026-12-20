import { Icon, type IconProps } from "@opencode/ui/icon"
import { showToast as showUiToast, Toast, toaster, type ToastOptions } from "@opencode/ui/toast"
import { createEffect } from "solid-js"
import { Predicate } from "effect"
import { useLanguage } from "@/runtime/i18n/language"
import { acknowledgeLocalStorageNotice, localStorageNoticePending } from "@/runtime/persistence/storage"
import { dismissNotchNotification, notchMounted, pushNotchNotification, type NotchVariant } from "./notch-store"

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

function toText(value: unknown): string | undefined {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return undefined
}

function mapVariant(variant: AppToastOptions["variant"]): NotchVariant {
  if (variant === "success" || variant === "error" || variant === "loading") return variant
  return "default"
}

function showAppToast(options: AppToastOptions | string) {
  if (!notchMounted()) {
    if (Predicate.isString(options)) {
      return showUiToast(options)
    }

    const iconName = options.icon ?? (options.variant === "success" ? "check" : undefined)

    return showUiToast({
      ...options,
      variant: mapVariant(options.variant),
      icon: iconName ? () => <Icon name={iconName} /> : undefined,
    })
  }

  if (Predicate.isString(options)) {
    return pushNotchNotification({
      title: options,
      variant: "default",
    })
  }

  return pushNotchNotification({
    variant: mapVariant(options.variant),
    title: toText(options.title) ?? "",
    description: toText(options.description),
    iconName: options.icon ?? (options.variant === "success" ? "check" : undefined),
    duration: options.duration,
    persistent: options.persistent,
    actions: options.actions?.flatMap((action) =>
      typeof action.label === "string"
        ? [{ label: action.label, onClick: action.onClick }]
        : [],
    ),
  })
}

export function dismissToast(id: number | undefined) {
  if (id === undefined) return
  dismissNotchNotification(id)
  toaster.dismiss(id)
}

export { showAppToast as showToast }
