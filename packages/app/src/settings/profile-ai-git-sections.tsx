import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { GitHubRepoItem, LocalGitConfigResult } from "@/runtime/platform/platform"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettings } from "@/settings/model"
import {
  buildUserProfileSystem,
  fetchGitHubReposWithPlatform,
  PROFILE_STACK_MAX,
  PROFILE_STACK_PRESETS,
  PROFILE_STACK_TAG_MAX,
  sanitizeStackTag,
} from "@/settings/profile"
import { useSettingsSurface } from "@/settings/surface"
import { showToast } from "@/shell/notifications/toast"

async function copyClipboardText(
  text: string,
  writeDesktopClipboard?: (value: string) => Promise<void>,
): Promise<void> {
  if (writeDesktopClipboard) {
    await writeDesktopClipboard(text).catch(() => undefined)
    return
  }
  await navigator.clipboard?.writeText(text).catch(() => undefined)
}

/** Tech stack tag selector and live preview of the exact identity & memory context passed to AI models. */
export function ProfileStackAndContextSection() {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()
  const surface = useSettingsSurface()

  const [customTag, setCustomTag] = createSignal("")
  const [contextExpanded, setContextExpanded] = createSignal(false)

  const selectedStack = createMemo(() => settings.profile.stack())
  const customOnlyTags = createMemo(() => {
    const presetSet = new Set<string>(PROFILE_STACK_PRESETS.map((item) => item.toLowerCase()))
    return selectedStack().filter((item) => !presetSet.has(item.toLowerCase()))
  })

  const systemBlock = createMemo(() =>
    buildUserProfileSystem({
      nickname: settings.profile.nickname(),
      avatar: settings.profile.avatar(),
      banner: settings.profile.banner(),
      bannerImage: settings.profile.bannerImage(),
      status: settings.profile.status(),
      statusText: settings.profile.statusText(),
      bio: settings.profile.bio(),
      stack: selectedStack(),
      includeInPrompt: settings.profile.includeInPrompt(),
      prompted: settings.profile.prompted(),
      githubToken: settings.profile.githubToken(),
      githubAccount: settings.profile.githubAccount(),
    }),
  )

  const activeMemories = createMemo(() => settings.memory.items().filter((item) => item.enabled))
  const pinnedMemories = createMemo(() => activeMemories().filter((item) => item.pinned).slice(0, 3))

  const addCustomTag = () => {
    const clean = sanitizeStackTag(customTag())
    if (!clean) return
    if (selectedStack().length >= PROFILE_STACK_MAX) return
    settings.profile.toggleStackTag(clean)
    setCustomTag("")
  }

  const fullContextPreview = createMemo(() => {
    const parts: string[] = []
    const profileBlock = systemBlock()
    if (profileBlock) parts.push(profileBlock)
    if (settings.memory.enabled() && activeMemories().length > 0) {
      const lines = activeMemories()
        .slice(0, 6)
        .map((item) => `- [${item.category}] ${item.content}`)
      parts.push(`<cross_session_memory count="${activeMemories().length}">\n${lines.join("\n")}\n</cross_session_memory>`)
    }
    return parts.join("\n\n")
  })

  return (
    <div class="settings-section" data-action="settings-profile-stack-context">
      <div class="profile-section-header-row">
        <h3 class="settings-section-title">{language.t("settings.profile.stack.title")}</h3>
        <span class="text-11-regular text-v2-text-text-muted">
          {selectedStack().length}/{PROFILE_STACK_MAX}
        </span>
      </div>

      <div class="profile-stack-card">
        <p class="text-12-regular text-v2-text-text-muted">{language.t("settings.profile.stack.description")}</p>

        <div class="profile-stack-pills">
          <For each={PROFILE_STACK_PRESETS}>
            {(preset) => {
              const active = createMemo(() =>
                selectedStack().some((item) => item.toLowerCase() === preset.toLowerCase()),
              )
              return (
                <button
                  type="button"
                  class="profile-stack-chip"
                  data-active={active() ? "true" : "false"}
                  onClick={() => settings.profile.toggleStackTag(preset)}
                >
                  <Show when={active()}>
                    <Icon name="check" size="small" />
                  </Show>
                  <span>{preset}</span>
                </button>
              )
            }}
          </For>

          <For each={customOnlyTags()}>
            {(tag) => (
              <button
                type="button"
                class="profile-stack-chip"
                data-active="true"
                onClick={() => settings.profile.toggleStackTag(tag)}
              >
                <Icon name="check" size="small" />
                <span>{tag}</span>
              </button>
            )}
          </For>
        </div>

        <div class="profile-stack-input-row">
          <TextInput
            value={customTag()}
            onInput={(event) => setCustomTag(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                addCustomTag()
              }
            }}
            maxLength={PROFILE_STACK_TAG_MAX}
            placeholder={language.t("settings.profile.stack.placeholder")}
          />
          <Button
            size="small"
            variant="outline"
            icon="plus"
            disabled={!sanitizeStackTag(customTag()) || selectedStack().length >= PROFILE_STACK_MAX}
            onClick={addCustomTag}
          >
            {language.t("settings.profile.stack.add")}
          </Button>
        </div>
      </div>

      <div class="profile-ai-knows-card">
        <div class="profile-section-header-row">
          <div class="profile-ai-knows-title">
            <Icon name="brain" size="small" />
            <span class="text-13-medium text-v2-text-text-strong">
              {language.t("settings.profile.aiKnows.title")}
            </span>
            <Badge>
              {settings.profile.includeInPrompt()
                ? language.t("settings.profile.aiKnows.active")
                : language.t("settings.profile.aiKnows.paused")}
            </Badge>
          </div>

          <div class="profile-hero-actions">
            <Button
              size="small"
              variant="ghost"
              icon={contextExpanded() ? "chevron-down" : "code"}
              onClick={() => setContextExpanded((prev) => !prev)}
            >
              {contextExpanded()
                ? language.t("settings.profile.aiKnows.hidePrompt")
                : language.t("settings.profile.aiKnows.inspectPrompt")}
            </Button>
            <Button
              size="small"
              variant="ghost"
              icon="sliders"
              onClick={() => surface.select("general")}
            >
              {language.t("settings.profile.aiKnows.manageMemory")}
            </Button>
          </div>
        </div>

        <p class="text-12-regular text-v2-text-text-muted">
          {language.t("settings.profile.aiKnows.summary", {
            memories: settings.memory.enabled() ? activeMemories().length : 0,
            stackCount: selectedStack().length,
          })}
        </p>

        <Show when={pinnedMemories().length > 0}>
          <div class="profile-ai-memory-chips">
            <For each={pinnedMemories()}>
              {(mem) => <span class="profile-ai-memory-pill">{mem.content}</span>}
            </For>
          </div>
        </Show>

        <Show when={contextExpanded()}>
          <div class="profile-ai-prompt-box">
            <div class="profile-ai-prompt-toolbar">
              <span class="text-11-regular text-v2-text-text-muted">system context</span>
              <Show when={fullContextPreview()}>
                <Button
                  size="small"
                  variant="ghost"
                  icon="copy"
                  onClick={() => {
                    void copyClipboardText(fullContextPreview(), platform.writeClipboardText)
                    showToast({ variant: "success", title: language.t("settings.profile.aiKnows.copied") })
                  }}
                >
                  {language.t("common.copy")}
                </Button>
              </Show>
            </div>
            <pre class="profile-ai-prompt-pre">
              {fullContextPreview() || language.t("settings.profile.aiKnows.empty")}
            </pre>
          </div>
        </Show>
      </div>
    </div>
  )
}

function formatRepoDate(iso: string, locale: string): string {
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp)) return ""
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(timestamp)
}

/** Local Git identity synchronizer and recent GitHub repositories drawer. */
export function ProfileGitAndReposSection() {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()

  const githubToken = createMemo(() => settings.profile.githubToken())
  const githubAccount = createMemo(() => settings.profile.githubAccount())
  const githubConnected = createMemo(() => settings.profile.githubConnected())

  const [gitConfig, setGitConfig] = createSignal<LocalGitConfigResult | undefined>(undefined)
  const [syncingGit, setSyncingGit] = createSignal(false)
  const [repos, setRepos] = createSignal<GitHubRepoItem[]>([])
  const [loadingRepos, setLoadingRepos] = createSignal(false)
  const [reposError, setReposError] = createSignal<string | undefined>(undefined)

  const refreshGitConfig = async () => {
    if (!platform.getLocalGitConfig) return
    const res = await platform.getLocalGitConfig().catch(() => undefined)
    if (res) setGitConfig(res)
  }

  const loadRepos = async () => {
    const token = githubToken()
    if (!token || !githubConnected() || loadingRepos()) return
    setLoadingRepos(true)
    setReposError(undefined)
    const res = await fetchGitHubReposWithPlatform(token, platform.fetchGitHubRepos, 6).catch(() => undefined)
    setLoadingRepos(false)
    if (!res) return
    if (!res.ok) {
      setReposError(res.error)
      return
    }
    setRepos(res.repos)
  }

  createEffect(() => {
    if (platform.getLocalGitConfig) void refreshGitConfig()
  })

  createEffect(() => {
    if (githubConnected() && githubToken()) {
      void loadRepos()
      return
    }
    setRepos([])
    setReposError(undefined)
  })

  const syncGitWithProfile = async () => {
    if (!platform.syncLocalGitConfig || syncingGit()) return
    setSyncingGit(true)
    const desiredName =
      settings.profile.nickname() ?? githubAccount()?.name ?? githubAccount()?.login
    const res = await platform
      .syncLocalGitConfig({
        token: githubToken(),
        name: desiredName,
      })
      .catch(() => undefined)
    setSyncingGit(false)
    if (!res) return
    if (!res.ok) {
      showToast({
        variant: "error",
        title: res.error ?? language.t("settings.profile.git.syncFailed"),
      })
      return
    }
    setGitConfig(res)
    showToast({ variant: "success", title: language.t("settings.profile.git.synced") })
  }

  return (
    <Show when={platform.getLocalGitConfig || githubConnected()}>
      <div class="settings-section" data-action="settings-profile-git-repos">
        <Show when={platform.getLocalGitConfig}>
          <div class="profile-git-card">
            <div class="profile-section-header-row">
              <div class="profile-ai-knows-title">
                <Icon name="branch" size="small" />
                <span class="text-13-medium text-v2-text-text-strong">
                  {language.t("settings.profile.git.title")}
                </span>
              </div>
              <div class="profile-hero-actions">
                <Button
                  size="small"
                  variant="outline"
                  icon="refresh"
                  disabled={syncingGit() || (!githubToken() && !settings.profile.nickname())}
                  onClick={() => void syncGitWithProfile()}
                >
                  {syncingGit()
                    ? language.t("settings.profile.git.syncing")
                    : language.t("settings.profile.git.syncButton")}
                </Button>
              </div>
            </div>

            <div class="profile-git-meta-grid">
              <div class="profile-git-meta-item">
                <span class="profile-stat-label">git user.name</span>
                <span class="profile-git-meta-value">
                  {gitConfig()?.name ?? language.t("settings.profile.git.unset")}
                </span>
              </div>
              <div class="profile-git-meta-item">
                <span class="profile-stat-label">git user.email</span>
                <span class="profile-git-meta-value">
                  {gitConfig()?.email ?? language.t("settings.profile.git.unset")}
                </span>
              </div>
            </div>

            <Show when={gitConfig() && !gitConfig()!.ok && gitConfig()!.error}>
              {(err) => <div class="profile-github-error">{err()}</div>}
            </Show>
          </div>
        </Show>

        <Show when={githubConnected()}>
          <div class="profile-repos-card">
            <div class="profile-section-header-row">
              <div class="profile-ai-knows-title">
                <Icon name="github" size="small" />
                <span class="text-13-medium text-v2-text-text-strong">
                  {language.t("settings.profile.repos.title")}
                </span>
                <Show when={repos().length > 0}>
                  <Badge>{repos().length}</Badge>
                </Show>
              </div>

              <Button
                size="small"
                variant="ghost"
                icon="refresh"
                disabled={loadingRepos()}
                onClick={() => void loadRepos()}
              >
                {language.t("settings.profile.album.refresh")}
              </Button>
            </div>

            <Show when={reposError()}>
              {(err) => <div class="profile-github-error">{err()}</div>}
            </Show>

            <Show
              when={repos().length > 0}
              fallback={
                <Show when={!loadingRepos() && !reposError()}>
                  <p class="text-12-regular text-v2-text-text-muted">
                    {language.t("settings.profile.repos.empty")}
                  </p>
                </Show>
              }
            >
              <div class="profile-repos-grid">
                <For each={repos()}>
                  {(repo) => (
                    <div class="profile-repo-item">
                      <div class="profile-repo-header">
                        <button
                          type="button"
                          class="profile-repo-link"
                          onClick={() => platform.openExternal(repo.htmlUrl)}
                        >
                          <span class="truncate">{repo.name}</span>
                          <Icon name="arrow-up-right" size="small" />
                        </button>
                        <Badge>
                          {repo.private
                            ? language.t("settings.profile.repos.private")
                            : language.t("settings.profile.repos.public")}
                        </Badge>
                      </div>

                      <Show when={repo.description}>
                        {(desc) => <p class="profile-repo-desc">{desc()}</p>}
                      </Show>

                      <div class="profile-repo-footer">
                        <div class="profile-repo-stats">
                          <Show when={repo.language}>
                            {(lang) => <span class="profile-repo-lang">{lang()}</span>}
                          </Show>
                          <span class="profile-repo-stars">★ {repo.stargazersCount}</span>
                          <span class="profile-repo-updated">
                            {formatRepoDate(repo.updatedAt, language.intl())}
                          </span>
                        </div>

                        <button
                          type="button"
                          class="profile-repo-clone-btn"
                          onClick={() => {
                            void copyClipboardText(`git clone ${repo.cloneUrl}`, platform.writeClipboardText)
                            showToast({
                              variant: "success",
                              title: language.t("settings.profile.repos.cloneCopied"),
                            })
                          }}
                        >
                          <Icon name="copy" size="small" />
                          <span>git clone</span>
                        </button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )
}
