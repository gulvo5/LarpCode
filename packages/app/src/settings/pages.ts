import type { IconProps } from "@opencode/ui/icon"
import type { useLanguage } from "@/runtime/i18n/language"
import type { SettingsRootTab } from "./surface"

export const pageIcons = {
  profile: "user",
  general: "sliders",
  appearance: "appearance",
  notifications: "notifications",
  analytics: "checklist",
  shortcuts: "keyboard",
  ivy: "globe",
  projects: "folder",
  workspaces: "outline-worktree",
  providers: "providers",
  models: "models",
  "local-ai": "brain",
  bots: "sparkles",
  extensions: "extensions",
  servers: "server",
  experimental: "flask",
  about: "info",
} as const satisfies Record<SettingsRootTab, IconProps["name"]>

export const pageLabels = {
  profile: "settings.tab.profile",
  general: "settings.tab.preferences",
  appearance: "settings.general.section.appearance",
  notifications: "settings.tab.notifications",
  analytics: "settings.tab.analytics",
  shortcuts: "settings.shortcuts.title",
  ivy: "settings.tab.ivy",
  projects: "settings.tab.projects",
  workspaces: "settings.tab.workspaces",
  providers: "settings.providers.title",
  models: "settings.models.title",
  "local-ai": "settings.tab.localAi",
  bots: "settings.tab.bots",
  extensions: "settings.tab.extensions",
  servers: "settings.section.server",
  experimental: "settings.tab.experimental",
  about: "settings.tab.about",
} as const satisfies Record<SettingsRootTab, Parameters<ReturnType<typeof useLanguage>["t"]>[0]>
