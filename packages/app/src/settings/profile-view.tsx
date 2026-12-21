import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, For, type JSX, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { ExternalLink } from "@/runtime/platform/external-link"
import { usePlatform } from "@/runtime/platform/platform"
import { SettingsList } from "@/settings/list"
import { useSettings } from "@/settings/model"
import { openOnboardingPresentation } from "@/settings/onboarding-presentation"
import { ProfileGitAndReposSection, ProfileStackAndContextSection } from "@/settings/profile-ai-git-sections"
import { ProfileAlbumSection } from "@/settings/profile-album-section"
import { SettingsRow } from "@/settings/row"
import {
  downloadTextFile,
  GITHUB_PAT_CREATE_URL,
  githubTokenMask,
  isLikelyGitHubToken,
  parseProfileBundle,
  PROFILE_AVATAR_MAX_EDGE,
  PROFILE_BANNER_MAX_EDGE,
  PROFILE_BANNER_PRESETS,
  PROFILE_BIO_MAX,
  PROFILE_NICKNAME_MAX,
  PROFILE_STATUS_TEXT_MAX,
  PROFILE_STATUSES,
  profileInitials,
  resizeImageFileToDataUrl,
  sanitizeGitHubToken,
  sanitizeNickname,
  sanitizeProfileBio,
  sanitizeProfileStatusText,
  serializeProfileBundle,
  verifyGitHubTokenWithPlatform,
  type ProfileBannerPreset,
  type ProfileStatus,
} from "@/settings/profile"
import { formatCssUrl } from "@/shell/background"
import { showToast } from "@/shell/notifications/toast"
import "@/settings/settings.css"
import "./profile.css"

function bannerLabelKey(preset: ProfileBannerPreset) {
  return `settings.profile.banner.preset.${preset}` as const
}

function statusLabelKey(status: ProfileStatus) {
  return `settings.profile.status.preset.${status}` as const
}

/** Profile settings tab for banner, status indicator, avatar, nickname, backup, and global GitHub MCP. */
export function SettingsProfile(props: { offline?: boolean; headerAction?: JSX.Element }) {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()

  let avatarInputRef: HTMLInputElement | undefined
  let bannerInputRef: HTMLInputElement | undefined
  let backupImportInputRef: HTMLInputElement | undefined

  const [nicknameDraft, setNicknameDraft] = createSignal(settings.profile.nickname() ?? "")
  const [bioDraft, setBioDraft] = createSignal(settings.profile.bio() ?? "")
  const [statusTextDraft, setStatusTextDraft] = createSignal(settings.profile.statusText() ?? "")
  const [tokenDraft, setTokenDraft] = createSignal("")
  const [showToken, setShowToken] = createSignal(false)
  const [verifying, setVerifying] = createSignal(false)
  const [githubError, setGithubError] = createSignal<string | undefined>(undefined)

  createEffect(() => {
    setNicknameDraft(settings.profile.nickname() ?? "")
  })

  createEffect(() => {
    setBioDraft(settings.profile.bio() ?? "")
  })

  createEffect(() => {
    setStatusTextDraft(settings.profile.statusText() ?? "")
  })

  const effectiveAvatar = createMemo(() => settings.profile.effectiveAvatar())
  const bannerPreset = createMemo(() => settings.profile.banner())
  const bannerImage = createMemo(() => settings.profile.bannerImage())
  const activeStatus = createMemo(() => settings.profile.status())
  const githubAccount = createMemo(() => settings.profile.githubAccount())
  const githubConnected = createMemo(() => settings.profile.githubConnected())
  const initials = createMemo(() => profileInitials(settings.profile.nickname(), githubAccount()?.login))
  const displayName = createMemo(
    () =>
      settings.profile.nickname() ??
      githubAccount()?.name ??
      githubAccount()?.login ??
      language.t("settings.profile.guestName"),
  )
  const statusDisplayLabel = createMemo(() => {
    const preset = activeStatus()
    const custom = settings.profile.statusText()

    if (preset === "none" && !custom) return undefined

    if (preset === "none") return custom

    const presetLabel = language.t(statusLabelKey(preset))

    return custom ? `${presetLabel} · ${custom}` : presetLabel
  })

  const nicknameDirty = createMemo(
    () => (sanitizeNickname(nicknameDraft()) ?? "") !== (settings.profile.nickname() ?? ""),
  )
  const bioDirty = createMemo(() => (sanitizeProfileBio(bioDraft()) ?? "") !== (settings.profile.bio() ?? ""))
  const statusTextDirty = createMemo(
    () => (sanitizeProfileStatusText(statusTextDraft()) ?? "") !== (settings.profile.statusText() ?? ""),
  )

  const saveNickname = () => {
    settings.profile.setNickname(nicknameDraft())
    showToast({ variant: "success", title: language.t("settings.profile.toast.saved") })
  }

  const saveBio = () => {
    settings.profile.setBio(bioDraft())
    showToast({ variant: "success", title: language.t("settings.profile.toast.saved") })
  }

  const saveStatusText = () => {
    settings.profile.setStatusText(statusTextDraft())
    showToast({ variant: "success", title: language.t("settings.profile.toast.saved") })
  }

  const handleAvatarSelected = async (file: File) => {
    const dataUrl = await resizeImageFileToDataUrl(file, PROFILE_AVATAR_MAX_EDGE)

    if (!dataUrl) {
      showToast({ variant: "error", title: language.t("settings.appearance.sendButton.invalid") })
      return
    }

    settings.profile.setAvatar(dataUrl)
    showToast({ variant: "success", title: language.t("settings.profile.toast.avatarUpdated") })
  }

  const handleBannerSelected = async (file: File) => {
    const dataUrl = await resizeImageFileToDataUrl(file, PROFILE_BANNER_MAX_EDGE)

    if (!dataUrl) {
      showToast({ variant: "error", title: language.t("settings.appearance.sendButton.invalid") })
      return
    }

    settings.profile.setBannerImage(dataUrl)
    showToast({ variant: "success", title: language.t("settings.profile.toast.bannerUpdated") })
  }

  const exportProfileBackup = async () => {
    const json = serializeProfileBundle({
      profile: {
        nickname: settings.profile.nickname(),
        avatar: settings.profile.avatar(),
        banner: settings.profile.banner(),
        bannerImage: settings.profile.bannerImage(),
        status: settings.profile.status(),
        statusText: settings.profile.statusText(),
        bio: settings.profile.bio(),
        stack: [...settings.profile.stack()],
        includeInPrompt: settings.profile.includeInPrompt(),
        prompted: settings.profile.prompted(),
      },
      memories: settings.memory.items().map((item) => ({
        content: item.content,
        category: item.category,
        scope: item.scope,
        ...(item.projectName ? { projectName: item.projectName } : {}),
        ...(item.pinned ? { pinned: item.pinned } : {}),
      })),
      customTheme: settings.appearance.customTheme(),
    })

    if (platform.saveFile) {
      const saved = await platform.saveFile(
        {
          title: language.t("settings.profile.backup.export"),
          defaultPath: "larpcode-profile.json",
        },
        json,
      )

      if (saved) showToast({ variant: "success", title: language.t("settings.profile.backup.toast.exported") })
      return
    }

    downloadTextFile("larpcode-profile.json", json)
    showToast({ variant: "success", title: language.t("settings.profile.backup.toast.exported") })
  }

  const importProfileBackupFile = async (file: File) => {
    const raw = await file.text().catch(() => "")
    const bundle = parseProfileBundle(raw)

    if (!bundle) {
      showToast({ variant: "error", title: language.t("settings.profile.backup.toast.invalid") })
      return
    }

    settings.profile.importBundle(bundle)
    showToast({
      variant: "success",
      title: language.t("settings.profile.backup.toast.imported", { count: bundle.memories.length }),
    })
  }

  const connectWithToken = async (rawToken: string) => {
    const clean = sanitizeGitHubToken(rawToken)

    if (!clean) {
      setGithubError(language.t("settings.profile.github.error.emptyToken"))
      return
    }

    if (!isLikelyGitHubToken(clean)) {
      setGithubError(language.t("settings.profile.github.error.invalidFormat"))
      return
    }

    setVerifying(true)
    setGithubError(undefined)

    const result = await verifyGitHubTokenWithPlatform(clean, platform.verifyGitHubToken)

    setVerifying(false)

    if (!result.ok || !result.user) {
      setGithubError(result.error ?? language.t("settings.profile.github.error.verifyFailed"))
      return
    }

    settings.profile.connectGitHub({
      token: clean,
      account: {
        ...result.user,
        verifiedAt: Date.now(),
      },
    })
    setTokenDraft("")
    showToast({
      variant: "success",
      title: language.t("settings.profile.github.toast.connected", { login: result.user.login }),
    })
  }

  const reverifyStoredToken = () => {
    const stored = settings.profile.githubToken()
    if (!stored) return
    void connectWithToken(stored)
  }

  const disconnectGitHub = () => {
    settings.profile.disconnectGitHub()
    setGithubError(undefined)
    showToast({ variant: "default", title: language.t("settings.profile.github.toast.disconnected") })
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex min-w-0 flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.profile")}</h2>
            <p class="settings-tab-subtitle">{language.t("settings.profile.subtitle")}</p>
          </div>
          <Show when={props.headerAction}>
            {(action) => <div class="settings-tab-header-actions">{action()}</div>}
          </Show>
        </div>
      </div>

      <div class="settings-tab-body profile-tab-body">
        <div class="profile-hero-card" data-banner={bannerPreset()}>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            class="profile-avatar-input"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ""
              if (file) void handleAvatarSelected(file)
            }}
          />
          <input
            ref={bannerInputRef}
            type="file"
            accept="image/*"
            class="profile-avatar-input"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ""
              if (file) void handleBannerSelected(file)
            }}
          />
          <input
            ref={backupImportInputRef}
            type="file"
            accept=".json,application/json"
            class="profile-avatar-input"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ""
              if (file) void importProfileBackupFile(file)
            }}
          />

          <div class="profile-hero-banner">
            <Show when={bannerImage()}>
              {(src) => (
                <div
                  class="profile-hero-banner-img"
                  style={{ "background-image": formatCssUrl(src()) }}
                />
              )}
            </Show>
            <div class="profile-hero-banner-scrim" aria-hidden="true" />
            <div class="profile-hero-banner-controls">
              <Button size="small" variant="neutral" icon="photo" onClick={() => bannerInputRef?.click()}>
                {language.t("settings.profile.banner.upload")}
              </Button>
              <Show when={bannerImage() || bannerPreset() !== "none"}>
                <Button size="small" variant="ghost-muted" onClick={() => settings.profile.resetBanner()}>
                  {language.t("settings.appearance.custom.reset")}
                </Button>
              </Show>
            </div>
          </div>

          <div class="profile-hero-main">
            <div class="profile-avatar-wrap">
              <div class="profile-avatar" data-slot="profile-avatar">
                <Show when={effectiveAvatar()} fallback={<span>{initials()}</span>}>
                  {(src) => <img src={src()} alt={displayName()} class="profile-avatar-img" />}
                </Show>
              </div>
              <Show when={activeStatus() !== "none" || githubConnected()}>
                <span
                  class="profile-avatar-status-dot"
                  data-status={activeStatus() !== "none" ? activeStatus() : "coding"}
                  aria-hidden="true"
                />
              </Show>
            </div>

            <div class="profile-hero-copy">
              <div class="profile-hero-title-row">
                <h3 class="profile-hero-name">{displayName()}</h3>
                <Show when={statusDisplayLabel()}>
                  {(label) => (
                    <span class="profile-status-pill" data-active-status="true">
                      <span
                        class="profile-status-dot"
                        data-status={activeStatus() !== "none" ? activeStatus() : "coding"}
                      />
                      {label()}
                    </span>
                  )}
                </Show>
                <span class="profile-status-pill" data-connected={githubConnected() ? "true" : undefined}>
                  <span class="profile-status-dot" />
                  {githubConnected() && githubAccount()
                    ? `@${githubAccount()!.login}`
                    : language.t("settings.profile.github.disconnectedBadge")}
                </span>
              </div>

              <Show when={settings.profile.bio()}>
                {(bio) => <p class="profile-hero-bio">{bio()}</p>}
              </Show>

              <div class="profile-hero-actions">
                <Button size="small" variant="neutral" icon="cloud-upload" onClick={() => avatarInputRef?.click()}>
                  {language.t("settings.profile.avatar.upload")}
                </Button>
                <Show when={githubAccount()?.avatarUrl && settings.profile.avatar() !== githubAccount()?.avatarUrl}>
                  <Button
                    size="small"
                    variant="outline"
                    icon="github"
                    onClick={() => settings.profile.useGitHubAvatar()}
                  >
                    {language.t("settings.profile.avatar.useGitHub")}
                  </Button>
                </Show>
                <Show when={settings.profile.avatar()}>
                  <Button size="small" variant="ghost-muted" onClick={() => settings.profile.resetAvatar()}>
                    {language.t("settings.appearance.custom.reset")}
                  </Button>
                </Show>
              </div>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">{language.t("settings.profile.section.appearanceStatus")}</h3>
          <SettingsList>
            <SettingsRow
              title={language.t("settings.profile.banner.title")}
              description={language.t("settings.profile.banner.description")}
            >
              <div class="profile-chip-row" data-action="settings-profile-banner">
                <For each={PROFILE_BANNER_PRESETS}>
                  {(preset) => (
                    <button
                      type="button"
                      class="profile-chip"
                      data-active={!bannerImage() && bannerPreset() === preset ? "true" : undefined}
                      onClick={() => {
                        settings.profile.setBannerImage(undefined)
                        settings.profile.setBanner(preset)
                      }}
                    >
                      {language.t(bannerLabelKey(preset))}
                    </button>
                  )}
                </For>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.profile.status.title")}
              description={language.t("settings.profile.status.description")}
            >
              <div class="flex flex-col gap-2" data-action="settings-profile-status">
                <div class="profile-chip-row">
                  <For each={PROFILE_STATUSES}>
                    {(preset) => (
                      <button
                        type="button"
                        class="profile-chip"
                        data-active={activeStatus() === preset ? "true" : undefined}
                        onClick={() => settings.profile.setStatus(preset)}
                      >
                        <Show when={preset !== "none"}>
                          <span class="profile-status-dot" data-status={preset} />
                        </Show>
                        {language.t(statusLabelKey(preset))}
                      </button>
                    )}
                  </For>
                </div>
                <div class="profile-inline-field">
                  <TextInput
                    class="profile-inline-input"
                    appearance="base"
                    maxLength={PROFILE_STATUS_TEXT_MAX}
                    placeholder={language.t("settings.profile.status.placeholder")}
                    value={statusTextDraft()}
                    onInput={(event) => setStatusTextDraft(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && statusTextDirty()) {
                        event.preventDefault()
                        saveStatusText()
                      }
                    }}
                  />
                  <Button size="small" variant="neutral" disabled={!statusTextDirty()} onClick={saveStatusText}>
                    {language.t("common.save")}
                  </Button>
                </div>
              </div>
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="settings-section">
          <h3 class="settings-section-title">{language.t("settings.profile.section.identity")}</h3>
          <SettingsList>
            <SettingsRow
              title={language.t("settings.profile.nickname.title")}
              description={language.t("settings.profile.nickname.description")}
            >
              <div class="profile-inline-field" data-action="settings-profile-nickname">
                <TextInput
                  class="profile-inline-input"
                  appearance="base"
                  maxLength={PROFILE_NICKNAME_MAX}
                  placeholder={language.t("settings.profile.nickname.placeholder")}
                  value={nicknameDraft()}
                  onInput={(event) => setNicknameDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && nicknameDirty()) {
                      event.preventDefault()
                      saveNickname()
                    }
                  }}
                />
                <Button size="small" variant="submit" disabled={!nicknameDirty()} onClick={saveNickname}>
                  {language.t("common.save")}
                </Button>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.profile.bio.title")}
              description={language.t("settings.profile.bio.description")}
            >
              <div class="profile-inline-field" data-action="settings-profile-bio">
                <TextInput
                  class="profile-inline-input"
                  appearance="base"
                  maxLength={PROFILE_BIO_MAX}
                  placeholder={language.t("settings.profile.bio.placeholder")}
                  value={bioDraft()}
                  onInput={(event) => setBioDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && bioDirty()) {
                      event.preventDefault()
                      saveBio()
                    }
                  }}
                />
                <Button size="small" variant="neutral" disabled={!bioDirty()} onClick={saveBio}>
                  {language.t("common.save")}
                </Button>
              </div>
            </SettingsRow>

            <SettingsRow
              title={language.t("settings.profile.shareWithAi.title")}
              description={language.t("settings.profile.shareWithAi.description")}
            >
              <div data-action="settings-profile-prompt">
                <Switch
                  checked={settings.profile.includeInPrompt()}
                  onChange={(checked) => settings.profile.setIncludeInPrompt(checked)}
                />
              </div>
            </SettingsRow>
          </SettingsList>
        </div>

        <div class="profile-github-card" data-action="settings-profile-github">
          <div class="profile-github-header">
            <div class="profile-github-brand">
              <div class="profile-github-icon-box" aria-hidden="true">
                <Icon name="github" size="small" />
              </div>
              <div>
                <h3 class="profile-github-title">{language.t("settings.profile.github.title")}</h3>
                <p class="profile-github-subtitle">{language.t("settings.profile.github.description")}</p>
              </div>
            </div>

            <Badge appearance="compact" variant={githubConnected() ? "accent" : "subtle"}>
              {githubConnected()
                ? language.t("settings.profile.github.globalActive")
                : language.t("settings.profile.github.notConnected")}
            </Badge>
          </div>

          <Show when={githubConnected() && githubAccount()}>
            {(account) => (
              <div class="profile-github-connected-box">
                <div class="profile-github-account">
                  <img
                    src={account().avatarUrl}
                    alt={account().login}
                    class="profile-github-account-avatar"
                  />
                  <div class="profile-github-account-meta">
                    <div class="profile-github-account-name">
                      <span>{account().name || account().login}</span>
                      <span class="text-12-regular text-v2-text-text-muted">@{account().login}</span>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                      <ExternalLink href={account().htmlUrl} class="profile-github-account-link">
                        {account().htmlUrl}
                      </ExternalLink>
                      <Show when={settings.profile.githubToken()}>
                        {(tok) => (
                          <span class="text-11-regular text-v2-text-text-faint">{githubTokenMask(tok())}</span>
                        )}
                      </Show>
                    </div>
                  </div>
                </div>

                <div class="profile-hero-actions">
                  <Button
                    size="small"
                    variant={verifying() ? "loading" : "outline"}
                    icon="refresh"
                    disabled={verifying()}
                    onClick={reverifyStoredToken}
                  >
                    {language.t("settings.profile.github.reverify")}
                  </Button>
                  <Button size="small" variant="ghost-danger" onClick={disconnectGitHub}>
                    {language.t("settings.profile.github.disconnect")}
                  </Button>
                </div>

                <Show when={account().scopes.length > 0}>
                  <div class="profile-scope-list">
                    <span class="text-11-regular text-v2-text-text-muted">
                      {language.t("settings.profile.github.scopes")}:
                    </span>
                    <For each={account().scopes}>
                      {(scope) => (
                        <Badge appearance="compact" variant="neutral">
                          {scope}
                        </Badge>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </Show>

          <div class="profile-token-row">
            <TextInput
              class="profile-token-input"
              appearance="base"
              type={showToken() ? "text" : "password"}
              placeholder={language.t("settings.profile.github.tokenPlaceholder")}
              value={tokenDraft()}
              invalid={Boolean(githubError())}
              trailing={
                <IconButton
                  variant="ghost"
                  size="small"
                  icon={<Icon name={showToken() ? "outline-eye-slash" : "eye"} size="small" />}
                  aria-label={language.t("settings.profile.github.toggleTokenVisibility")}
                  onClick={() => setShowToken((value) => !value)}
                />
              }
              onInput={(event) => {
                setTokenDraft(event.currentTarget.value)
                if (githubError()) setGithubError(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void connectWithToken(tokenDraft())
                }
              }}
            />
            <Button
              size="normal"
              variant={verifying() ? "loading" : "submit"}
              icon="github"
              disabled={verifying() || !tokenDraft().trim()}
              onClick={() => void connectWithToken(tokenDraft())}
            >
              {verifying()
                ? language.t("settings.profile.github.verifying")
                : githubConnected()
                  ? language.t("settings.profile.github.updateToken")
                  : language.t("settings.profile.github.connect")}
            </Button>
          </div>

          <Show when={githubError()}>
            {(error) => <div class="profile-error-text">{error()}</div>}
          </Show>

          <div class="profile-hint-box">
            <span>{language.t("settings.profile.github.tokenHint")}</span>
            <Button
              size="small"
              variant="outline"
              icon="arrow-up-right"
              onClick={() => platform.openExternal(GITHUB_PAT_CREATE_URL)}
            >
              {language.t("settings.profile.github.createToken")}
            </Button>
          </div>
        </div>

        <ProfileStackAndContextSection />

        <ProfileGitAndReposSection />

        <ProfileAlbumSection offline={props.offline} />

        <div class="settings-section" data-action="settings-profile-backup">
          <h3 class="settings-section-title">{language.t("settings.profile.backup.title")}</h3>
          <SettingsList>
            <SettingsRow
              title={language.t("settings.profile.backup.rowTitle")}
              description={language.t("settings.profile.backup.rowDescription")}
            >
              <div class="profile-hero-actions">
                <Button size="small" variant="neutral" icon="download" onClick={() => void exportProfileBackup()}>
                  {language.t("settings.profile.backup.export")}
                </Button>
                <Button size="small" variant="outline" icon="cloud-upload" onClick={() => backupImportInputRef?.click()}>
                  {language.t("settings.profile.backup.import")}
                </Button>
                <Button size="small" variant="ghost" icon="appearance" onClick={openOnboardingPresentation}>
                  {language.t("onboarding.presentation.replay")}
                </Button>
              </div>
            </SettingsRow>
          </SettingsList>
        </div>
      </div>
    </>
  )
}
