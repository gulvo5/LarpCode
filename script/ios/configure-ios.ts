import { copyFile, mkdir, readdir, unlink } from "node:fs/promises"
import path from "node:path"

export type InfoPlistEntry =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "raw"; readonly xml: string }

/** Normalize a version string into a numeric CFBundleVersion compatible with Xcode and IPA signers. */
export function sanitizeBundleVersion(version: string, buildNumber?: string) {
  const core = version.trim().replace(/^v/, "").split(/[-+]/, 1)[0]
  const parts = core
    .split(".")
    .map((segment) => Number.parseInt(segment, 10))
    .filter((segment) => Number.isFinite(segment) && segment >= 0)
  const base = parts.length > 0 ? parts.slice(0, 3).join(".") : "1.0.0"

  if (!buildNumber) return base
  const build = Number.parseInt(buildNumber.trim(), 10)
  if (!Number.isFinite(build) || build <= 0) return base

  return `${base}.${build}`
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
}

function formatEntryXml(key: string, entry: InfoPlistEntry) {
  if (entry.kind === "string") return `\t<key>${key}</key>\n\t<string>${escapeXml(entry.value)}</string>`
  if (entry.kind === "boolean") return `\t<key>${key}</key>\n\t<${entry.value ? "true" : "false"}/>`
  return `\t<key>${key}</key>\n${entry.xml}`
}

/** Build the LarpCode Info.plist entries required for LAN HTTP access, QR camera scanning, and voice input. */
export function buildLarpCodePlistEntries(options: { version: string; buildNumber?: string; displayName?: string }) {
  const shortVersion = options.version.trim().replace(/^v/, "") || "1.0.0"
  const bundleVersion = sanitizeBundleVersion(shortVersion, options.buildNumber)

  return {
    CFBundleDisplayName: { kind: "string", value: options.displayName ?? "LarpCode" },
    CFBundleShortVersionString: { kind: "string", value: shortVersion.split("+", 1)[0] },
    CFBundleVersion: { kind: "string", value: bundleVersion },
    NSCameraUsageDescription: {
      kind: "string",
      value: "LarpCode uses the camera to scan QR pairing codes for connecting to your PC server.",
    },
    NSMicrophoneUsageDescription: {
      kind: "string",
      value: "LarpCode uses the microphone for voice input and voice mode.",
    },
    NSLocalNetworkUsageDescription: {
      kind: "string",
      value: "LarpCode connects to your LarpCode server over the local network.",
    },
    ITSAppUsesNonExemptEncryption: { kind: "boolean", value: false },
    UIFileSharingEnabled: { kind: "boolean", value: true },
    LSSupportsOpeningDocumentsInPlace: { kind: "boolean", value: true },
    UIUserInterfaceStyle: { kind: "string", value: "Dark" },
    UIStatusBarStyle: { kind: "string", value: "UIStatusBarStyleLightContent" },
    UIViewControllerBasedStatusBarAppearance: { kind: "boolean", value: false },
    NSBonjourServices: {
      kind: "raw",
      xml: ["\t<array>", "\t\t<string>_http._tcp</string>", "\t\t<string>_opencode._tcp</string>", "\t</array>"].join(
        "\n",
      ),
    },
    NSAppTransportSecurity: {
      kind: "raw",
      xml: [
        "\t<dict>",
        "\t\t<key>NSAllowsArbitraryLoads</key>",
        "\t\t<true/>",
        "\t\t<key>NSAllowsLocalNetworking</key>",
        "\t\t<true/>",
        "\t</dict>",
      ].join("\n"),
    },
  } satisfies Record<string, InfoPlistEntry>
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Upsert keys in a serialized XML Info.plist root dict without losing unrelated Capacitor entries. */
export function patchInfoPlist(plistXml: string, entries: Record<string, InfoPlistEntry>) {
  const updated = Object.entries(entries).reduce((doc, [key, entry]) => {
    const replacement = formatEntryXml(key, entry)
    const pattern = new RegExp(
      `[ \\t]*<key>${escapeRegExp(key)}</key>\\s*(?:<[a-zA-Z0-9_:-]+\\s*/>|<([a-zA-Z0-9_:-]+)>[\\s\\S]*?</\\1>)`,
    )

    if (pattern.test(doc)) return doc.replace(pattern, replacement)

    const closeIndex = doc.lastIndexOf("</dict>")
    if (closeIndex === -1) throw new Error("Invalid Info.plist: missing closing </dict>")

    return `${doc.slice(0, closeIndex)}${replacement}\n${doc.slice(closeIndex)}`
  }, plistXml)

  return updated
}

/** Force unsigned device archive settings inside App.xcodeproj so CI requires no Apple Developer certificates. */
export function patchProjectPbxproj(pbxproj: string, options: { version: string; buildNumber?: string }) {
  const marketing = options.version.trim().replace(/^v/, "") || "1.0.0"
  const build = sanitizeBundleVersion(marketing, options.buildNumber)

  return pbxproj
    .replaceAll(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${marketing};`)
    .replaceAll(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`)
    .replaceAll(/CODE_SIGN_STYLE = Automatic;/g, "CODE_SIGN_STYLE = Manual;")
    .replaceAll(/CODE_SIGN_IDENTITY = [^;]+;/g, 'CODE_SIGN_IDENTITY = "";')
    .replaceAll(/DEVELOPMENT_TEAM = [^;]+;/g, 'DEVELOPMENT_TEAM = "";')
}

export function buildAppIconContentsJson() {
  return JSON.stringify(
    {
      images: [
        {
          filename: "AppIcon-1024.png",
          idiom: "universal",
          platform: "ios",
          size: "1024x1024",
        },
      ],
      info: {
        author: "xcode",
        version: 1,
      },
    },
    null,
    2,
  )
}

function parseCliArgs(argv: readonly string[]) {
  const map = new Map<string, string>()

  argv.forEach((arg, index) => {
    if (!arg.startsWith("--")) return
    const next = argv[index + 1]
    if (next && !next.startsWith("--")) map.set(arg.slice(2), next)
  })

  return map
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2))
  const iosDir = args.get("ios-dir")
  const version = args.get("version") ?? "1.0.0"
  const buildNumber = args.get("build-number")
  const iconPath = args.get("icon")
  const bridgeSwiftPath = args.get("bridge-swift")

  if (!iosDir) throw new Error("Missing required --ios-dir argument")

  const infoPlistPath = path.join(iosDir, "App", "Info.plist")
  const pbxprojPath = path.join(iosDir, "App.xcodeproj", "project.pbxproj")
  const sceneDelegatePath = path.join(iosDir, "App", "SceneDelegate.swift")
  const iconDir = path.join(iosDir, "App", "Assets.xcassets", "AppIcon.appiconset")

  const infoPlist = await Bun.file(infoPlistPath).text()
  await Bun.write(
    infoPlistPath,
    patchInfoPlist(infoPlist, buildLarpCodePlistEntries({ version, buildNumber })),
  )

  const pbxproj = await Bun.file(pbxprojPath).text()
  await Bun.write(pbxprojPath, patchProjectPbxproj(pbxproj, { version, buildNumber }))

  if (bridgeSwiftPath) {
    await copyFile(bridgeSwiftPath, sceneDelegatePath)
  }

  if (iconPath) {
    await mkdir(iconDir, { recursive: true })
    const existing = await readdir(iconDir)
    await Promise.all(
      existing.filter((name) => name.endsWith(".png")).map((name) => unlink(path.join(iconDir, name))),
    )
    await copyFile(iconPath, path.join(iconDir, "AppIcon-1024.png"))
    await Bun.write(path.join(iconDir, "Contents.json"), `${buildAppIconContentsJson()}\n`)
  }
}

if (import.meta.main) {
  await runCli()
}
