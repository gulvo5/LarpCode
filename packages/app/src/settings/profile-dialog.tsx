import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Icon } from "@opencode/ui/icon"
import { TextInput } from "@opencode/ui/text-input"
import { createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { useSettings } from "@/settings/model"
import {
  GITHUB_PAT_CREATE_URL,
  isLikelyGitHubToken,
  PROFILE_AVATAR_MAX_EDGE,
  PROFILE_NICKNAME_MAX,
  profileInitials,
  resizeImageFileToDataUrl,
  sanitizeGitHubToken,
  sanitizeNickname,
  verifyGitHubTokenWithPlatform,
  type GitHubProfileAccount,
} from "@/settings/profile"
import { showToast } from "@/shell/notifications/toast"
import "./profile.css"

/** First-launch dialog prompting the user to pick a nickname, avatar, and optional GitHub connection. */
export function DialogProfileOnboarding() {
  const language = useLanguage()
  const settings = useSettings()
  const platform = usePlatform()
  const dialog = useDialog()

  let avatarInputRef: HTMLInputElement | undefined

  const [nickname, setNickname] = createSignal(settings.profile.nickname() ?? "")
  const [avatar, setAvatar] = createSignal<string | undefined>(settings.profile.avatar())
  const [token, setToken] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal<string | undefined>(undefined)

  const initials = createMemo(() => profileInitials(nickname()))

  const handleAvatarSelected = async (file: File) => {
    const dataUrl = await resizeImageFileToDataUrl(file, PROFILE_AVATAR_MAX_EDGE)

    if (!dataUrl) {
      showToast({ variant: "error", title: language.t("settings.appearance.sendButton.invalid") })
      return
    }

    setAvatar(dataUrl)
  }

  const skip = () => {
    settings.profile.markPrompted()
    dialog.close()
  }

  const submit = async () => {
    const cleanNick = sanitizeNickname(nickname())
    const cleanToken = sanitizeGitHubToken(token())

    if (!cleanNick && !cleanToken) {
      setError(language.t("profile.onboarding.error.nicknameRequired"))
      return
    }

    let connectedAccount: GitHubProfileAccount | undefined

    if (cleanToken) {
      if (!isLikelyGitHubToken(cleanToken)) {
        setError(language.t("settings.profile.github.error.invalidFormat"))
        return
      }

      setSaving(true)
      setError(undefined)
      const verified = await verifyGitHubTokenWithPlatform(cleanToken, platform.verifyGitHubToken)
      setSaving(false)

      if (!verified.ok || !verified.user) {
        setError(verified.error ?? language.t("settings.profile.github.error.verifyFailed"))
        return
      }

      connectedAccount = {
        ...verified.user,
        verifiedAt: Date.now(),
      }
    }

    settings.profile.answerOnboarding({
      nickname: cleanNick,
      avatar: avatar(),
      githubToken: connectedAccount ? cleanToken : undefined,
      githubAccount: connectedAccount,
    })
    dialog.close()
  }

  return (
    <Dialog size="normal" fit>
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("profile.onboarding.title")}
          description={language.t("profile.onboarding.description")}
        />
      </DialogHeader>
      <DialogBody>
        <div class="profile-onboarding-body">
          <div class="profile-onboarding-identity">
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

            <div class="profile-avatar profile-avatar--sm">
              <Show when={avatar()} fallback={<span>{initials()}</span>}>
                {(src) => <img src={src()} alt={nickname() || "Profile"} class="profile-avatar-img" />}
              </Show>
            </div>

            <div class="profile-onboarding-fields">
              <div class="profile-onboarding-label">
                <span>{language.t("profile.onboarding.nicknameLabel")}</span>
                <Button size="small" variant="ghost" onClick={() => avatarInputRef?.click()}>
                  {language.t("profile.onboarding.pickAvatar")}
                </Button>
              </div>
              <TextInput
                appearance="base"
                autofocus
                maxLength={PROFILE_NICKNAME_MAX}
                placeholder={language.t("settings.profile.nickname.placeholder")}
                value={nickname()}
                onInput={(event) => {
                  setNickname(event.currentTarget.value)
                  if (error()) setError(undefined)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault()
                    void submit()
                  }
                }}
              />
            </div>
          </div>

          <div class="profile-onboarding-github">
            <div class="profile-onboarding-label">
              <span class="inline-flex items-center gap-1.5">
                <Icon name="github" size="small" />
                {language.t("profile.onboarding.githubOptional")}
              </span>
              <Button size="small" variant="ghost" onClick={() => platform.openExternal(GITHUB_PAT_CREATE_URL)}>
                {language.t("settings.profile.github.createToken")}
              </Button>
            </div>
            <TextInput
              appearance="base"
              type="password"
              placeholder={language.t("settings.profile.github.tokenPlaceholder")}
              value={token()}
              onInput={(event) => {
                setToken(event.currentTarget.value)
                if (error()) setError(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  void submit()
                }
              }}
            />
            <span class="text-11-regular leading-4 text-v2-text-text-muted">
              {language.t("profile.onboarding.githubNote")}
            </span>
          </div>

          <Show when={error()}>
            {(message) => <div class="profile-error-text">{message()}</div>}
          </Show>
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost-muted" disabled={saving()} onClick={skip}>
          {language.t("profile.onboarding.skip")}
        </Button>
        <Button variant={saving() ? "loading" : "submit"} disabled={saving()} onClick={() => void submit()}>
          {saving() ? language.t("settings.profile.github.verifying") : language.t("profile.onboarding.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

/** Shows the profile onboarding prompt once on first app launch when no nickname or GitHub account is configured. */
export function ProfileOnboardingEffect() {
  const settings = useSettings()
  const dialog = useDialog()
  let timer: ReturnType<typeof setTimeout> | undefined
  let opened = false

  onCleanup(() => clearTimeout(timer))

  createEffect(() => {
    if (typeof window === "undefined") return

    if (!settings.ready() || !(settings.backupReady?.() ?? true) || settings.profile.prompted() || opened) return

    if (settings.profile.nickname() || settings.profile.githubConnected()) {
      untrack(() => settings.profile.markPrompted())
      return
    }

    if (dialog.active) return

    clearTimeout(timer)
    timer = setTimeout(() => {
      if (untrack(settings.profile.prompted) || opened || dialog.active) return
      opened = true
      dialog.show(
        () => <DialogProfileOnboarding />,
        () => {
          if (!untrack(settings.profile.prompted)) settings.profile.markPrompted()
        },
      )
    }, 450)
  })

  return null
}
