import { useDialog } from "@opencode/ui/context/dialog"
import { Icon } from "@opencode/ui/icon"
import { AvatarGroupHover } from "@opencode/ui/transitions"
import { Tooltip } from "@opencode/ui/tooltip"
import { useNavigate } from "@solidjs/router"
import { createMemo, createSignal, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useData, useServer } from "@/runtime/server/current"
import { sessionHref } from "@/shell/routes/session"
import { DialogCollabRoom } from "./dialog"
import { useCollabRoom } from "./store"
import { CollabTokenUsageCard } from "./token-usage-card"
import { collabInitials, computeCollabParticipantUsage, formatCollabTokens, readRoomFromMetadata } from "./usage"

export function CollabRoomBar(props: { readonly sessionID: string }) {
  const server = useServer()
  const data = useData()
  const dialog = useDialog()
  const language = useLanguage()
  const collab = useCollabRoom(() => props.sessionID, server.ctx.sdk)
  const [usageOpen, setUsageOpen] = createSignal(false)

  const summary = createMemo(() =>
    computeCollabParticipantUsage(collab.room(), data.session.message.list(props.sessionID)),
  )

  const usageById = createMemo(() => new Map(summary().participants.map((item) => [item.id, item])))

  const openDialog = () => {
    void dialog.show(() => <DialogCollabRoom sessionID={props.sessionID} sdk={server.ctx.sdk} data={data} />)
  }

  const activeRoom = createMemo(() => {
    const room = collab.room()
    return room?.active ? room : undefined
  })

  return (
    <Show when={activeRoom()}>
      {(room) => (
        <div class="mb-2 flex flex-col gap-2">
          <Show when={usageOpen()}>
            <CollabTokenUsageCard sessionID={props.sessionID} room={room()} data={data} />
          </Show>

          <div
            data-component="collab-room-bar"
            class="flex items-center justify-between gap-2 rounded-xl border border-v2-border-border-muted/80 bg-v2-background-bg-layer-01/80 px-2.5 py-1.5 backdrop-blur-sm"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <AvatarGroupHover items={room().participants} class="flex items-center -space-x-2">
                {(person) => {
                  const stats = () => usageById().get(person.id)
                  return (
                    <Tooltip
                      placement="top"
                      value={`${person.name} (${person.role}) · ${formatCollabTokens(stats()?.tokens ?? 0)} ${language.t("collab.usage.tokensUnit")}`}
                    >
                      <button
                        type="button"
                        onClick={() => setUsageOpen((prev) => !prev)}
                        class="relative inline-flex size-7 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-v2-background-bg-base shadow-sm"
                        style={{ background: person.color }}
                        aria-label={person.name}
                      >
                        {collabInitials(person.name)}
                        <span
                          class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-1 ring-v2-background-bg-base"
                          style={{ background: person.typing ? "#f59e0b" : "#10b981" }}
                        />
                      </button>
                    </Tooltip>
                  )
                }}
              </AvatarGroupHover>

              <div class="flex min-w-0 flex-col">
                <span class="truncate text-12-medium leading-4 text-v2-text-text-strong">
                  {language.t("collab.participants")} · {room().participants.length}
                </span>
                <span class="truncate text-[11px] leading-4 text-v2-text-text-muted">
                  {formatCollabTokens(summary().totalTokens)} {language.t("collab.usage.tokensUnit")}
                </span>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                class="inline-flex h-6 items-center gap-1 rounded-md px-2 text-11-medium text-v2-text-text-muted transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-strong"
                classList={{
                  "bg-v2-background-bg-layer-02 text-v2-text-text-strong": usageOpen(),
                }}
                onClick={() => setUsageOpen((prev) => !prev)}
              >
                <Icon name="sliders" size="small" />
                <span>{language.t("collab.usage.toggle")}</span>
              </button>
              <button
                type="button"
                class="inline-flex h-6 items-center gap-1 rounded-md px-2 text-11-medium text-v2-text-text-muted transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-strong"
                onClick={openDialog}
              >
                <Icon name="share" size="small" />
                <span>{language.t("collab.header.invite")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </Show>
  )
}

export function HomeCollabRoomsBar(props: { readonly directory?: string }) {
  const server = useServer()
  const data = useData()
  const navigate = useNavigate()
  const language = useLanguage()

  const activeRooms = createMemo(() => {
    const dir = props.directory
    return data.session.list().flatMap((session) => {
      if (dir && session.location.directory !== dir) return []
      const room = readRoomFromMetadata(session.metadata)
      if (!room) return []
      return [{ session, room }]
    })
  })

  return (
    <Show when={activeRooms().length > 0}>
      <div class="mt-3 flex flex-col gap-2">
        <ForRowRooms rooms={activeRooms()} onOpen={(id) => navigate(sessionHref(server.key, id))} label={language.t("collab.dialog.title")} liveLabel={language.t("collab.live")} />
      </div>
    </Show>
  )
}

function ForRowRooms(props: {
  readonly rooms: readonly { readonly session: { readonly id: string; readonly title?: string }; readonly room: NonNullable<ReturnType<typeof readRoomFromMetadata>> }[]
  readonly label: string
  readonly liveLabel: string
  readonly onOpen: (sessionID: string) => void
}) {
  const primary = () => props.rooms[0]
  return (
    <Show when={primary()}>
      {(entry) => (
        <div
          data-component="home-collab-rooms"
          class="flex items-center justify-between gap-3 rounded-xl border border-v2-border-border-muted/80 bg-v2-background-bg-layer-01/75 px-3 py-2"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <AvatarGroupHover items={entry().room.participants} class="flex items-center -space-x-2">
              {(person) => (
                <Tooltip placement="top" value={`${person.name} (${person.role})`}>
                  <button
                    type="button"
                    onClick={() => props.onOpen(entry().session.id)}
                    class="relative inline-flex size-7 items-center justify-center rounded-full text-[11px] font-semibold text-white ring-2 ring-v2-background-bg-base"
                    style={{ background: person.color }}
                    aria-label={person.name}
                  >
                    {collabInitials(person.name)}
                    <span
                      class="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-[#10b981] ring-1 ring-v2-background-bg-base"
                      aria-hidden="true"
                    />
                  </button>
                </Tooltip>
              )}
            </AvatarGroupHover>
            <div class="flex min-w-0 flex-col">
              <span class="truncate text-12-medium text-v2-text-text-strong">
                {entry().session.title || props.label}
              </span>
              <span class="truncate text-[11px] text-v2-text-text-muted">
                {entry().room.participants.map((p) => p.name).join(", ")} · {props.liveLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 px-2.5 text-11-medium text-v2-text-text-strong hover:bg-v2-overlay-simple-overlay-hover"
            onClick={() => props.onOpen(entry().session.id)}
          >
            <Icon name="share" size="small" />
            <span>{entry().room.participants.length}</span>
          </button>
        </div>
      )}
    </Show>
  )
}
