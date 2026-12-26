import path from "path"
import { Global } from "@opencode/util/global"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { AbsolutePath } from "@opencode/core/schema"
import { Skill } from "@opencode/core/skill"
import { SkillCatalog } from "@opencode/core/skill-catalog"
import { InvalidRequestError } from "@opencode/protocol/errors"
import type { Skill as SkillSchema } from "@opencode/schema/skill"
import { Effect } from "effect"
import type { HttpServerRequest } from "effect/http"
import { HttpApiSchema } from "effect/http-api"
import { requestRef } from "../location"

/** `skill.*` catalog & installer endpoints in `server.experimental`. */
export const makeSkillCatalog = Effect.gen(function* () {
  const locations = yield* LocationServiceMap.Service
  const global = yield* Global.Service

  const resolveRef = (
    request: HttpServerRequest.HttpServerRequest,
    query?: { readonly location?: { readonly directory?: string } },
  ) => {
    const dir = query?.location?.directory?.trim()
    if (dir) return Location.Ref.make({ directory: AbsolutePath.make(dir) })
    return requestRef(request)
  }

  return {
    catalog: Effect.fn("SkillCatalogHandler.catalog")(function* (
      query: {
        readonly q?: string
        readonly registry?: "all" | "skills.sh" | "anthropic" | "vercel" | "community"
        readonly location?: { readonly directory?: string }
      },
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const ref = resolveRef(request, query)
      const installed = yield* Skill.Service.use((s) => s.list()).pipe(
        Effect.provide(locations.get(ref)),
        Effect.catch(() => Effect.succeed([] as SkillSchema.Info[])),
      )
      const pathMap = new Map(installed.map((item) => [item.name.toLowerCase(), item.path]))
      const catalogResult = yield* Effect.tryPromise({
        try: () =>
          SkillCatalog.listCatalog({
            q: query.q,
            registry: query.registry,
          }),
        catch: (error) => new Error(error instanceof Error ? error.message : String(error)),
      }).pipe(
        Effect.orElseSucceed(() => ({
          data: [] as SkillSchema.CatalogEntry[],
          registries: ["skills.sh", "anthropic", "vercel", "community"],
        })),
      )

      return {
        data: catalogResult.data.map((entry) => {
          const matchPath = pathMap.get(entry.name.toLowerCase()) ?? pathMap.get(entry.skillId.toLowerCase())
          return matchPath ? { ...entry, installed: true, installedPath: matchPath } : entry
        }),
        registries: catalogResult.registries,
      }
    }),
    install: Effect.fn("SkillCatalogHandler.install")(function* (
      query: { readonly location?: { readonly directory?: string } },
      payload: SkillSchema.CatalogInstallInput,
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const ref = resolveRef(request, query)
      const scope = payload.scope ?? "global"
      const projectDir = yield* Location.Service.use((loc) => Effect.succeed(loc.directory)).pipe(
        Effect.provide(locations.get(ref)),
        Effect.catch(() => Effect.succeed(ref.directory)),
      )
      const targetRootDir =
        scope === "project" ? path.join(projectDir, ".opencode", "skills") : path.join(global.config, "skills")

      const result = yield* Effect.tryPromise({
        try: () =>
          SkillCatalog.installFromCatalog({
            source: payload.source,
            skillId: payload.skillId,
            name: payload.name,
            targetRootDir,
            rawUrl: payload.rawUrl,
          }),
        catch: (error) =>
          new InvalidRequestError({
            message: error instanceof Error ? error.message : String(error),
          }),
      })

      const skillsAfter = yield* Effect.gen(function* () {
        const svc = yield* Skill.Service
        yield* svc.reload()
        return yield* svc.list()
      }).pipe(
        Effect.provide(locations.get(ref)),
        Effect.catch(() => Effect.succeed([] as SkillSchema.Info[])),
      )

      const matched =
        skillsAfter.find((item) => path.resolve(item.path) === path.resolve(result.skillMdPath)) ??
        skillsAfter.find((item) => item.name.toLowerCase() === payload.name.toLowerCase()) ??
        ({
          id: payload.name as SkillSchema.ID,
          name: payload.name as SkillSchema.Name,
          description: `Installed from ${payload.source}`,
          path: AbsolutePath.make(result.skillMdPath),
          content: "",
        } satisfies SkillSchema.Info)

      return {
        data: {
          installed: matched,
          path: result.skillMdPath,
          files: result.filesWritten,
        },
      }
    }),
    remove: Effect.fn("SkillCatalogHandler.remove")(function* (
      query: { readonly location?: { readonly directory?: string } },
      payload: SkillSchema.CatalogRemoveInput,
      request: HttpServerRequest.HttpServerRequest,
    ) {
      const ref = resolveRef(request, query)
      const projectDir = yield* Location.Service.use((loc) => Effect.succeed(loc.directory)).pipe(
        Effect.provide(locations.get(ref)),
        Effect.catch(() => Effect.succeed(ref.directory)),
      )
      const allowedRoots = [
        path.join(global.config, "skills"),
        path.join(global.config, "opencode", "skills"),
        path.join(global.home, ".opencode", "skills"),
        path.join(global.home, ".claude", "skills"),
        path.join(global.home, ".agents", "skills"),
        path.join(projectDir, ".opencode", "skills"),
        path.join(projectDir, ".claude", "skills"),
        path.join(projectDir, ".agents", "skills"),
      ]

      yield* Effect.tryPromise({
        try: () => SkillCatalog.removeInstalledSkill(payload.path, allowedRoots),
        catch: (error) =>
          new InvalidRequestError({
            message: error instanceof Error ? error.message : String(error),
          }),
      })

      yield* Skill.Service.use((s) => s.reload()).pipe(
        Effect.provide(locations.get(ref)),
        Effect.ignore,
      )

      return HttpApiSchema.NoContent.make()
    }),
  }
})
