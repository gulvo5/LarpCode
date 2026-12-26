import { Skill } from "@opencode/schema/skill"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiSchema, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const CatalogQuery = Schema.Struct({
  ...LocationQuery.fields,
  q: Schema.String.pipe(Schema.optional),
  registry: Schema.Literals(["all", "skills.sh", "anthropic", "vercel", "community"]).pipe(Schema.optional),
})

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const SkillEndpoints = [
  HttpApiEndpoint.get("skill.catalog", "/api/experimental/skill/catalog", {
    query: CatalogQuery,
    success: Schema.Struct({
      data: Schema.Array(Skill.CatalogEntry),
      registries: Schema.Array(Schema.String),
    }),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.skill.catalog",
        summary: "Browse skills catalog",
        description:
          "Search skills.sh and popular open agent skill registries. Experimental: may change without compatibility guarantees.",
        transform: (operation) => ({ ...operation, tags: ["experimental"] }),
      }),
    ),
  HttpApiEndpoint.post("skill.install", "/api/experimental/skill/install", {
    query: LocationQuery,
    payload: Skill.CatalogInstallInput,
    success: Schema.Struct({ data: Skill.CatalogInstallResult }),
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.skill.install",
        summary: "Install a catalog skill",
        description:
          "Download SKILL.md and skill files from skills.sh/GitHub and reload skills. Experimental: may change without compatibility guarantees.",
        transform: (operation) => ({ ...operation, tags: ["experimental"] }),
      }),
    ),
  HttpApiEndpoint.post("skill.remove", "/api/experimental/skill/remove", {
    query: LocationQuery,
    payload: Skill.CatalogRemoveInput,
    success: HttpApiSchema.NoContent,
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.skill.remove",
        summary: "Remove an installed skill",
        description:
          "Delete a locally installed skill directory and reload skills. Experimental: may change without compatibility guarantees.",
        transform: (operation) => ({ ...operation, tags: ["experimental"] }),
      }),
    ),
] as const
