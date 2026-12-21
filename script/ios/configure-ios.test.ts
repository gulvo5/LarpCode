import { describe, expect, test } from "bun:test"
import {
  buildAppIconContentsJson,
  buildLarpCodePlistEntries,
  patchInfoPlist,
  patchProjectPbxproj,
  sanitizeBundleVersion,
} from "./configure-ios"

const samplePlist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleDisplayName</key>
\t<string>App</string>
\t<key>CFBundleShortVersionString</key>
\t<string>1.0</string>
\t<key>CFBundleVersion</key>
\t<string>1</string>
</dict>
</plist>
`

describe("sanitizeBundleVersion", () => {
  test("extracts numeric semver and appends positive build number", () => {
    expect(sanitizeBundleVersion("v1.3.15")).toBe("1.3.15")
    expect(sanitizeBundleVersion("1.3.15-beta.2", "42")).toBe("1.3.15.42")
  })
})

describe("patchInfoPlist", () => {
  test("updates existing values and inserts permissions and ATS settings cleanly", () => {
    const patched = patchInfoPlist(samplePlist, buildLarpCodePlistEntries({ version: "1.3.15", buildNumber: "7" }))
    expect(patched).toContain("<key>CFBundleDisplayName</key>\n\t<string>LarpCode</string>")
    expect(patched).toContain("<key>CFBundleShortVersionString</key>\n\t<string>1.3.15</string>")
    expect(patched).toContain("<key>CFBundleVersion</key>\n\t<string>1.3.15.7</string>")
    expect(patched).toContain("<key>NSCameraUsageDescription</key>")
    expect(patched).toContain("<key>NSMicrophoneUsageDescription</key>")
    expect(patched).toContain("<key>NSLocalNetworkUsageDescription</key>")
    expect(patched).toContain("<key>NSAllowsLocalNetworking</key>")
    expect(patched).toContain("<key>NSAllowsArbitraryLoads</key>")
    expect(patched).toContain("<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>")
    expect(patched).toContain("<key>UIFileSharingEnabled</key>\n\t<true/>")
    expect(patched).toContain("<key>LSSupportsOpeningDocumentsInPlace</key>\n\t<true/>")
    expect(patched).toContain("<key>UIUserInterfaceStyle</key>\n\t<string>Dark</string>")
    expect(patched).toContain("<key>UIStatusBarStyle</key>\n\t<string>UIStatusBarStyleLightContent</string>")
    expect(patched).toContain("<key>UIViewControllerBasedStatusBarAppearance</key>\n\t<false/>")
    expect(patched).not.toContain("<string>App</string>")
  })
})

describe("patchProjectPbxproj", () => {
  test("normalizes version and manual unsigned build settings", () => {
    const src =
      'MARKETING_VERSION = 1.0;\nCURRENT_PROJECT_VERSION = 1;\nCODE_SIGN_STYLE = Automatic;\nCODE_SIGN_IDENTITY = "iPhone Developer";\nDEVELOPMENT_TEAM = ABC;'
    const patched = patchProjectPbxproj(src, { version: "1.3.15", buildNumber: "5" })
    expect(patched).toContain("MARKETING_VERSION = 1.3.15;")
    expect(patched).toContain("CURRENT_PROJECT_VERSION = 1.3.15.5;")
    expect(patched).toContain("CODE_SIGN_STYLE = Manual;")
    expect(patched).toContain('CODE_SIGN_IDENTITY = "";')
    expect(patched).toContain('DEVELOPMENT_TEAM = "";')
  })
})

describe("buildAppIconContentsJson", () => {
  test("produces Xcode single-size universal 1024x1024 iOS icon catalog", () => {
    const parsed = JSON.parse(buildAppIconContentsJson())
    expect(parsed.images[0].filename).toBe("AppIcon-1024.png")
    expect(parsed.images[0].size).toBe("1024x1024")
    expect(parsed.images[0].platform).toBe("ios")
  })
})
