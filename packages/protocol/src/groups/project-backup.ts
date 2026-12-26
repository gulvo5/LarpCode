import { Schema } from "effect"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const ProjectBackupPayload = Schema.Struct({
  directory: Schema.String.pipe(Schema.optional),
  label: Schema.String.pipe(Schema.optional),
})

export const ProjectBackupResult = Schema.Struct({
  backupDir: Schema.String,
  projectDir: Schema.String,
  projectName: Schema.String,
  fileCount: Schema.Int,
  totalBytes: Schema.Finite,
  createdAt: Schema.Finite,
})

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const ProjectBackupEndpoints = [
  HttpApiEndpoint.post("project.backup", "/api/experimental/project/backup", {
    query: LocationQuery,
    payload: ProjectBackupPayload,
    success: Schema.Struct({ data: ProjectBackupResult }),
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.project.backup",
        summary: "Create project backup",
        description:
          "Copy the current project source tree into an isolated backup snapshot directory. Experimental: may change without compatibility guarantees.",
        transform: (operation) => ({ ...operation, tags: ["experimental"] }),
      }),
    ),
] as const
