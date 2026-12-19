import { createEffect, createMemo, on, useContext } from "solid-js"
import { useData } from "@/runtime/server/current"
import { WorkspaceLocationContext } from "@/workspaces/location"
import { useServerSDK } from "@/runtime/server/client"

export function useConfiguredModel(directoryOverride?: () => string | undefined) {
  const data = useData()
  const location = useContext(WorkspaceLocationContext)
  const server = useServerSDK()
  const directory = () => directoryOverride?.() ?? location?.().directory ?? data.location.default()?.directory

  createEffect(
    on(
      () => [directory(), server.connection.status()] as const,
      ([dir]) => {
        if (!dir) return
        void data.location.config.sync({ directory: dir }).catch(() => undefined)
      },
    ),
  )
  const documents = () => {
    const dir = directory()
    return dir ? data.location.config.list({ directory: dir }) : undefined
  }

  const model = createMemo(() => {
    const entry = documents()?.findLast((entry) => entry.type === "document" && entry.info.model !== undefined)
    const model = entry?.type === "document" ? entry.info.model : undefined

    if (!model) return

    if (typeof model !== "string") return { providerID: model.providerID, modelID: model.model, variant: model.variant }
    const [providerID, ...parts] = model.split("/")

    return { providerID, modelID: parts.join("/"), variant: undefined }
  })

  return Object.assign(model, { ready: () => documents() !== undefined })
}
