import { ArtifactEndpoints } from "./artifact.js"
import { BlobGetEndpoint } from "./blob.js"
import { BotEndpoints } from "./bot.js"
import { AutomationEndpoints } from "./automation.js"
import { CollabEndpoints } from "./collab.js"
import { EgressEndpoints } from "./egress.js"
import { JobEndpoints } from "./job.js"
import { MachineEndpoints } from "./machine.js"
import { MediaGetEndpoint } from "./media.js"
import { PersistentPtyGroup } from "./persistent-pty.js"
import { ProjectBackupEndpoints } from "./project-backup.js"
import { SkillEndpoints } from "./skill-catalog.js"

/** `server.experimental`: routes under /api/experimental, without compatibility guarantees. */
export const ExperimentalGroup = PersistentPtyGroup.add(
  MediaGetEndpoint,
  BlobGetEndpoint,
  ...AutomationEndpoints,
  ...ArtifactEndpoints,
  ...EgressEndpoints,
  ...JobEndpoints,
  ...MachineEndpoints,
  ...BotEndpoints,
  ...ProjectBackupEndpoints,
  ...SkillEndpoints,
  ...CollabEndpoints,
)
