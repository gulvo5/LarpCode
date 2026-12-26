import { PersistentPty } from "@opencode/core/persistent-pty"
import { PtyTicket } from "@opencode/core/pty/ticket"
import {
  ForbiddenError,
  InvalidRequestError,
  PtyNotFoundError,
  ServiceUnavailableError,
} from "@opencode/protocol/errors"
import {
  PTY_CONNECT_TICKET_QUERY,
  PTY_CONNECT_TOKEN_HEADER,
  PTY_CONNECT_TOKEN_HEADER_VALUE,
} from "@opencode/protocol/groups/persistent-pty"
import { Effect, Queue } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"
import { Socket } from "effect/socket"
import { Api } from "../api"
import { CorsConfig, isAllowedRequestOrigin } from "../cors"
import { makeArtifact } from "./artifact"
import { makeBlobGet } from "./blob"
import { makeBot } from "./bot"
import { makeAutomation } from "./automation"
import { makeCollab } from "./collab"
import { makeEgress } from "./egress"
import { makeJob } from "./job"
import { makeMachine, makeMachineLink } from "./machine"
import { makeMediaGet } from "./media"
import { makeProjectBackup } from "./project-backup"
import { makeSkillCatalog } from "./skill-catalog"
import { type Outbound, runPtySocket } from "./pty-socket"

export const PersistentPtyHandler = HttpApiBuilder.group(Api, "server.experimental", (handlers) =>
  Effect.gen(function* () {
    const tickets = yield* PtyTicket.Service
    const cors = yield* CorsConfig
    const pty = yield* PersistentPty.Service
    const artifact = yield* makeArtifact
    const job = yield* makeJob
    const mediaGet = yield* makeMediaGet
    const blobGet = yield* makeBlobGet
    const projectBackup = yield* makeProjectBackup
    const bot = yield* makeBot
    const collab = yield* makeCollab
    const skillCatalog = yield* makeSkillCatalog
    const automation = yield* makeAutomation
    const egress = yield* makeEgress
    const machine = yield* makeMachine
    const machineLink = yield* makeMachineLink

    return handlers
      .handleRaw("media.get", (ctx) => mediaGet(ctx.params.hash, ctx.request))
      .handleRaw("blob.get", (ctx) => blobGet(ctx.params.id, ctx.request))
      .handle("egress.select", (ctx) => egress.select(ctx.payload))
      .handle("egress.refresh", () => egress.refresh())
      .handle("egress.get", () => egress.get())
      .handle("egress.reset", () => egress.reset())
      .handle("egress.update", (ctx) => egress.update(ctx.payload))
      .handle("egress.proxy", (ctx) => egress.proxy(ctx.payload))
      .handle("egress.disconnect", (ctx) => egress.disconnect(ctx.payload))
      .handle("egress.publicFeed", (ctx) => egress.publicFeed(ctx.payload))
      .handle("egress.ip", () => egress.ip())
      .handle("egress.support", () => egress.support())
      .handle("egress.enableIpv6", (ctx) => egress.enableIpv6(ctx.payload))
      .handle("job.list", (ctx) => job.list(ctx.query))
      .handle("job.cancel", (ctx) => job.cancel(ctx.params.id))
      .handle("bot.list", () => bot.list())
      .handle("bot.presets", () => bot.presets())
      .handle("bot.create", (ctx) => bot.create(ctx.payload))
      .handle("bot.update", (ctx) => bot.update(ctx.params.botID, ctx.payload))
      .handle("bot.remove", (ctx) => bot.remove(ctx.params.botID))
      .handle("bot.installPreset", (ctx) => bot.installPreset(ctx.params.presetID))
      .handle("bot.installTeam", () => bot.installTeam())
      .handle("bot.teamMemoryGet", () => bot.teamMemoryGet())
      .handle("bot.teamMemorySet", (ctx) => bot.teamMemorySet(ctx.payload))
      .handle("bot.exportYaml", () => bot.exportYaml())
      .handle("bot.importYaml", (ctx) => bot.importYaml(ctx.payload))
      .handle("bot.groupSet", (ctx) => bot.groupSet(ctx.payload))
      .handle("bot.react", (ctx) => bot.react(ctx.payload))
      .handle("bot.tts", (ctx) => bot.tts(ctx.payload))
      .handle("bot.ttsVoices", (ctx) => bot.ttsVoices(ctx.payload))
      .handle("bot.localTtsStatus", (ctx) => bot.localTtsStatus(ctx.query))
      .handle("bot.localTtsInstall", (ctx) => bot.localTtsInstall(ctx.payload))
      .handle("bot.localTtsConfig", (ctx) => bot.localTtsConfig(ctx.payload))
      .handle("bot.localTtsRemove", (ctx) => bot.localTtsRemove(ctx.payload))
      .handle("bot.groupCreate", (ctx) => bot.groupCreate(ctx.payload))
      .handle("bot.groupPrompt", (ctx) => bot.groupPrompt(ctx.payload))
      .handle("bot.thread", (ctx) => bot.thread(ctx.payload))
      .handle("skill.catalog", (ctx) => skillCatalog.catalog(ctx.query, ctx.request))
      .handle("skill.install", (ctx) => skillCatalog.install(ctx.query, ctx.payload, ctx.request))
      .handle("skill.remove", (ctx) => skillCatalog.remove(ctx.query, ctx.payload, ctx.request))
      .handle("collab.state", (ctx) => collab.state(ctx.params.sessionID))
      .handle("collab.create", (ctx) => collab.create(ctx.payload))
      .handle("collab.join", (ctx) => collab.join(ctx.payload))
      .handle("collab.presence", (ctx) => collab.presence(ctx.payload))
      .handle("collab.leave", (ctx) => collab.leave(ctx.payload))
      .handle("collab.createCode", (ctx) => collab.createCode(ctx.payload))
      .handle("collab.joinByCode", (ctx) => collab.joinByCode(ctx.payload))
      .handle("collab.hubStatus", (ctx) => collab.hubStatus(ctx.payload))
      .handle("project.backup", (ctx) => projectBackup.backup(ctx.query, ctx.payload, ctx.request))
      .handleRaw("machine.link", (ctx) => machineLink(ctx.request))
      .handle("machine.list", () => machine.list())
      .handle("machine.add", (ctx) => machine.add(ctx.payload))
      .handle("machine.remove", (ctx) => machine.remove(ctx.params.name))
      .handle("artifacts.providers", (ctx) => artifact.providers(ctx.query, ctx.request))
      .handle("artifacts.list", (ctx) => artifact.list(ctx.query, ctx.request))
      .handle("artifacts.create", (ctx) => artifact.create(ctx.query, ctx.payload, ctx.request))
      .handle("artifacts.get", (ctx) => artifact.get(ctx.params.artifactID, ctx.query, ctx.request))
      .handle("artifacts.update", (ctx) => artifact.update(ctx.params.artifactID, ctx.query, ctx.payload, ctx.request))
      .handle("artifacts.delete", (ctx) => artifact.remove(ctx.params.artifactID, ctx.query, ctx.request))
      .handleRaw("artifacts.view", (ctx) => artifact.view(ctx.params.artifactID, ctx.query, ctx.request))
      .handle("automation.create", (ctx) => automation.create(ctx.payload))
      .handle("automation.list", (ctx) => automation.list(ctx.query))
      .handle("automation.get", (ctx) => automation.get(ctx.params.automationID))
      .handle("automation.pause", (ctx) => automation.pause(ctx.params.automationID))
      .handle("automation.resume", (ctx) => automation.resume(ctx.params.automationID))
      .handle("automation.delete", (ctx) => automation.remove(ctx.params.automationID))
      .handle(
        "persistentPty.read",
        Effect.fn(function* (ctx) {
          return { data: yield* pty.read(ctx.params.sessionID, ctx.query.lines).pipe(mapUnavailable) }
        }),
      )
      .handle(
        "persistentPty.list",
        Effect.fn(function* (ctx) {
          return { data: yield* pty.list(ctx.params.sessionID).pipe(mapUnavailable) }
        }),
      )
      .handle(
        "persistentPty.create",
        Effect.fn(function* (ctx) {
          return {
            data: yield* pty
              .create(ctx.params.sessionID, {
                command: ctx.payload.command,
                args: ctx.payload.args,
                cwd: ctx.payload.cwd,
                title: ctx.payload.title,
                env: ctx.payload.env,
                cols: ctx.payload.size?.cols,
                rows: ctx.payload.size?.rows,
              })
              .pipe(
                Effect.catchTags({
                  "PersistentPty.InvalidCwdError": (error) =>
                    new InvalidRequestError({ message: error.message, kind: "invalid_cwd", field: "cwd" }),
                  "PersistentPty.UnavailableError": unavailable,
                }),
              ),
          }
        }),
      )
      .handle(
        "persistentPty.shutdown",
        Effect.fn(function* () {
          yield* pty.shutdown().pipe(mapUnavailable)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "persistentPty.handoff",
        Effect.fn(function* () {
          return { handoff: yield* pty.handoff().pipe(mapUnavailable) }
        }),
      )
      .handle(
        "persistentPty.get",
        Effect.fn(function* (ctx) {
          return { data: yield* pty.get(ctx.params.ptyID).pipe(mapTerminalError) }
        }),
      )
      .handle(
        "persistentPty.update",
        Effect.fn(function* (ctx) {
          if (ctx.payload.size)
            yield* pty
              .resize(ctx.params.ptyID, ctx.payload.size.cols, ctx.payload.size.rows, ctx.payload.attachmentID)
              .pipe(mapTerminalError)
          if (ctx.payload.title === undefined) return { data: yield* pty.get(ctx.params.ptyID).pipe(mapTerminalError) }
          return { data: yield* pty.rename(ctx.params.ptyID, ctx.payload.title).pipe(mapTerminalError) }
        }),
      )
      .handle(
        "persistentPty.snapshot",
        Effect.fn(function* (ctx) {
          return { data: yield* pty.snapshot(ctx.params.ptyID).pipe(mapTerminalError) }
        }),
      )
      .handle(
        "persistentPty.remove",
        Effect.fn(function* (ctx) {
          yield* pty.remove(ctx.params.ptyID).pipe(mapTerminalError)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "persistentPty.connectToken",
        Effect.fn(function* (ctx) {
          const request = yield* HttpServerRequest.HttpServerRequest
          if (
            request.headers[PTY_CONNECT_TOKEN_HEADER] !== PTY_CONNECT_TOKEN_HEADER_VALUE ||
            !isAllowedRequestOrigin(request.headers.origin, request.headers.host, cors)
          )
            return yield* new ForbiddenError({ message: "Invalid persistent PTY connect token request" })
          yield* pty.get(ctx.params.ptyID).pipe(mapTerminalError)
          return { data: yield* tickets.issue({ ptyID: ctx.params.ptyID }) }
        }),
      )
      .handleRaw(
        "persistentPty.connect",
        Effect.fn("PersistentPtyHandler.connect")(function* (ctx) {
          if (!isAllowedRequestOrigin(ctx.request.headers.origin, ctx.request.headers.host, cors))
            return HttpServerResponse.empty({ status: 403 })

          const url = new URL(ctx.request.url, "http://localhost")
          const ticket = url.searchParams.get(PTY_CONNECT_TICKET_QUERY)
          if (ticket && !(yield* tickets.consume({ ticket, ptyID: ctx.params.ptyID })))
            return HttpServerResponse.empty({ status: 403 })

          const cursor = Number(url.searchParams.get("cursor") ?? "0")
          const role = url.searchParams.get("role") === "observer" ? "observer" : "controller"
          const framedInput = url.searchParams.get("input_protocol") === "1"
          const attachmentID = url.searchParams.get("attachment_id") ?? crypto.randomUUID()
          if (!Number.isSafeInteger(cursor) || cursor < 0) return HttpServerResponse.empty({ status: 400 })

          const socket = yield* Effect.orDie(ctx.request.upgrade)
          const outbox = yield* Queue.unbounded<Outbound>()
          let attachment: PersistentPty.Attachment | undefined
          // Bun's native ws upgrade must start before asynchronous daemon I/O.
          const onOpen = Effect.gen(function* () {
            attachment = yield* pty
              .attach(ctx.params.ptyID, {
                cursor,
                attachmentID,
                role,
                takeover: url.searchParams.get("takeover") === "true",
                onEvent: (event) => {
                  if (event.type === "output") Queue.offerUnsafe(outbox, event.data)
                  if (event.type === "resized")
                    Queue.offerUnsafe(
                      outbox,
                      JSON.stringify({ ...event, checkpoint: Buffer.from(event.checkpoint).toString("base64") }),
                    )
                  if (event.type !== "output" && event.type !== "resized")
                    Queue.offerUnsafe(outbox, JSON.stringify(event))
                },
                onEnd: () => Queue.offerUnsafe(outbox, new Socket.CloseEvent(1000)),
              })
              .pipe(
                Effect.catchTags({
                  "PersistentPty.NotFoundError": () => Effect.succeed(undefined),
                  "PersistentPty.UnavailableError": () => Effect.succeed(undefined),
                }),
              )
            if (!attachment) {
              Queue.offerUnsafe(outbox, new Socket.CloseEvent(4404, "terminal unavailable"))
              return
            }

            Queue.offerUnsafe(
              outbox,
              JSON.stringify({
                type: "attached",
                attachmentID,
                inputProtocol: framedInput ? 1 : 0,
                info: attachment.info,
                role: attachment.role,
                generation: attachment.generation,
                replay: {
                  requestedOffset: attachment.replay.requestedOffset,
                  availableOffset: attachment.replay.availableOffset,
                  endOffset: attachment.replay.endOffset,
                  truncated: attachment.replay.truncated,
                },
              }),
            )
            if (attachment.replay.data.length > 0) Queue.offerUnsafe(outbox, attachment.replay.data)
            Queue.offerUnsafe(
              outbox,
              JSON.stringify({ type: "replay_complete", endOffset: attachment.replay.endOffset }),
            )
            attachment.activate()
          })

          yield* runPtySocket({
            socket,
            outbox,
            onOpen,
            onMessage: (message) => {
              if (!attachment) return Effect.void
              const data = typeof message === "string" ? Buffer.from(message) : message
              if (!framedInput)
                return pty
                  .input(ctx.params.ptyID, attachmentID, attachment.info.size.cols, attachment.info.size.rows, data)
                  .pipe(Effect.ignore)
              if (data.byteLength < 5) return Effect.void
              const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
              const type = data[0]
              const cols = view.getUint16(1)
              const rows = view.getUint16(3)
              if ((type !== 0 && type !== 1) || cols === 0 || rows === 0) return Effect.void
              if (type === 0) return pty.control(ctx.params.ptyID, attachmentID, cols, rows).pipe(Effect.ignore)
              return pty.input(ctx.params.ptyID, attachmentID, cols, rows, data.subarray(5)).pipe(Effect.ignore)
            },
            detach: () => attachment?.detach(),
          })
          return HttpServerResponse.empty()
        }),
      )
  }),
)

const mapUnavailable = <A>(effect: Effect.Effect<A, PersistentPty.UnavailableError>) =>
  effect.pipe(Effect.catchTag("PersistentPty.UnavailableError", unavailable))

const mapTerminalError = <A>(effect: Effect.Effect<A, PersistentPty.NotFoundError | PersistentPty.UnavailableError>) =>
  effect.pipe(
    Effect.catchTags({
      "PersistentPty.NotFoundError": notFound,
      "PersistentPty.UnavailableError": unavailable,
    }),
  )

const notFound = (error: PersistentPty.NotFoundError) =>
  new PtyNotFoundError({ ptyID: error.ptyID, message: `PTY session not found: ${error.ptyID}` })

const unavailable = (error: PersistentPty.UnavailableError) =>
  new ServiceUnavailableError({ message: error.message, service: "opencode-pty" })
