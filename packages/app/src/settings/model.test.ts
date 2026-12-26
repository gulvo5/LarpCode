import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { timelinePresets } from "@opencode/session-ui/timeline/detail"
import { Persistence } from "@/runtime/persistence/schema"
import type { ThemeVariant } from "@opencode/ui/theme"
import { computeCustomAppearanceCss } from "./custom-theme-css"
import {
  settingsSchema,
  settingsPersistence,
  defaultSettings,
  recentSessionsAvailable,
  resolveSidebarOrganize,
  monoDefault,
  monoFontFamily,
  sansDefault,
  sansFontFamily,
  terminalFontFamily,
} from "./model"

const schema = Persistence.withInitial(settingsPersistence, defaultSettings)

const decode = Schema.decodeUnknownSync(schema)

const encode = Schema.encodeSync(schema)

describe("settings timeline detail migration", () => {
  test("migrates saved switches and round trips the current settings", () => {
    const settings = decode({
      general: { shellToolPartsExpanded: true, editToolPartsExpanded: false, showReasoningSummaries: true },
      appearance: { fontSize: 16 },
    })

    expect(settings.general.timelineDetail).toEqual({
      ...timelinePresets[2].value,
      shell: { placement: "separate", details: "expanded" },
      thinking: { placement: "separate", details: "expanded" },
    })
    expect(settings.appearance.fontSize).toBe(16)
    expect(decode(encode(settings))).toEqual(settings)
  })
})

describe("settings schema", () => {
  test("keeps the values plugins copy out once and discards retired preferences", () => {
    const settings = decode({
      general: {
        showStatus: true,
        showSearch: true,
        experimentalBrowser: false,
        showProjectIcon: true,
        focusRing: "muted",
        releaseNotes: false,
        mobileDiffWrap: false,
      },
      appearance: { showProjectName: true },
      sessionSummary: { projectExpanded: false, serverExpanded: true },
    })

    expect(settings.general.showSearch).toBe(true)
    expect(settings.general).not.toHaveProperty("showStatus")
    expect(settings.general).not.toHaveProperty("experimentalBrowser")
    expect(settings.general).not.toHaveProperty("showProjectIcon")
    expect(settings.general).not.toHaveProperty("focusRing")
    expect(settings.appearance).not.toHaveProperty("showProjectName")

    const copied = (value: typeof settings) => ({
      sessionSummary: value.sessionSummary,
      releaseNotes: value.general.releaseNotes,
      mobileDiffWrap: value.general.mobileDiffWrap,
    })

    expect(copied(decode(encode(settings)))).toEqual({
      sessionSummary: { projectExpanded: false, serverExpanded: true },
      releaseNotes: false,
      mobileDiffWrap: false,
    })
  })

  test("uses the supplied initial values independently of the current schema", () => {
    const initial = {
      ...defaultSettings,
      general: { ...defaultSettings.general, timelineDetail: timelinePresets[4].value, autoSave: false },
      appearance: { ...defaultSettings.appearance, fontSize: 20 },
    }

    const restore = Schema.decodeUnknownSync(Persistence.withInitial(settingsPersistence, initial))
    expect(restore({})).toEqual(initial)
    expect(restore({ general: { reasoningMode: "invalid", showReasoningSummaries: true } })).toEqual(initial)
    expect(restore({ general: { showReasoningSummaries: true } }).general.timelineDetail.thinking).toEqual({
      placement: "separate",
      details: "expanded",
    })
    expect(() => Schema.decodeUnknownSync(settingsSchema)({})).toThrow()
  })

  test("supplies the existing defaults for an empty document", () => {
    expect(decode({})).toEqual({
      general: {
        timelineDetail: timelinePresets[2].value,
        showCustomAgents: true,
        showTurnDiffs: false,
        backgroundActivity: "left",
        timelineWidth: "comfortable",
        foldUserMessages: false,
        wrapCodeBlocks: false,
        newQuestionUI: false,
        sidebarOrganize: "list",
        mobileTitlebarPosition: "top",
        followUpBehavior: "steer",
      },
      appearance: {
        fontSize: 14,
        mono: "",
        sans: "",
        terminal: "",
        tabLayout: "horizontal",
        reduceMotion: "system",
      },
      keybinds: {},
      permissions: { autoApprove: false, autoApproveProjects: {} },
      workspaces: { defaultDestination: "last-used", lastUsed: {} },
      notifications: { agent: false, permissions: true, questions: true, errors: false },
      sounds: {
        agentEnabled: true,
        agent: "staplebops-01",
        permissionsEnabled: true,
        permissions: "staplebops-02",
        questionsEnabled: true,
        questions: "staplebops-05",
        errorsEnabled: true,
        errors: "nope-03",
        interfaceEnabled: true,
      },
      memory: defaultSettings.memory,
      profile: defaultSettings.profile,
      rules: defaultSettings.rules,
    })
  })

  test.each(["list", "projects", "customize", "recent", "consolidated"])(
    "round trips saved side-tab organization %s",
    (mode) => {
      const settings = decode({ general: { sidebarOrganize: mode } })
      expect(decode(encode(settings)).general.sidebarOrganize).toBe(mode)
    },
  )

  test("the retired Projects organization moves to Consolidated where offered, and to Customize elsewhere", () => {
    expect(resolveSidebarOrganize("projects", ["list", "customize", "recent", "consolidated"])).toBe("consolidated")
    expect(resolveSidebarOrganize("projects", ["list", "customize"])).toBe("customize")
  })

  test("the retired Recent sessions switch does not opt into Recent organization", () => {
    expect(decode({ general: { recentSessions: true } }).general.sidebarOrganize).toBe("list")
  })

  test("defaults invalid preferences locally while retaining valid siblings", () => {
    const settings = decode({
      general: {
        showTerminal: true,
        autoSave: false,
        releaseNotes: undefined,
        reasoningMode: 3,
        followUpBehavior: "invalid",
        backgroundActivity: "invalid",
        timelineWidth: "invalid",
        newQuestionUI: "invalid",
        sidebarOrganize: "off",
      },
      appearance: { fontSize: "large", mono: "Custom Mono", tabLayout: "vertical", showProjectName: true },
      permissions: { autoApprove: true, autoApproveProjects: { on: true, off: false, bad: "yes" } },
      workspaces: { defaultDestination: "new", lastUsed: { good: "workspace", bad: true } },
      keybinds: { good: "ctrl+k", bad: 3 },
      notifications: { agent: false, permissions: "yes", errors: true },
      sounds: { agent: "custom", agentEnabled: false, permissions: 3 },
    })

    expect(settings.general).toMatchObject({
      showTerminal: true,
      autoSave: false,
      timelineDetail: timelinePresets[2].value,
      followUpBehavior: "steer",
      backgroundActivity: "left",
      timelineWidth: "comfortable",
      newQuestionUI: false,
      sidebarOrganize: "list",
    })
    expect(settings.appearance).toEqual({
      fontSize: 14,
      mono: "Custom Mono",
      sans: "",
      terminal: "",
      tabLayout: "vertical",
      reduceMotion: "system",
    })
    expect(settings.permissions).toEqual({ autoApprove: true, autoApproveProjects: { on: true, off: false } })
    expect(settings.workspaces).toEqual({ defaultDestination: "new", lastUsed: { good: "workspace" } })
    expect(settings.keybinds).toEqual({ good: "ctrl+k" })
    expect(settings.notifications).toEqual({ agent: false, permissions: true, questions: true, errors: true })
    expect(settings.sounds).toMatchObject({ agent: "custom", agentEnabled: false, permissions: "staplebops-02" })
    expect(decode(encode(settings))).toEqual(settings)
  })

  test.each([undefined, null, false, 7, "invalid", []].map((invalid) => [invalid]))(
    "defaults malformed sections without losing other sections: %j",
    (invalid) => {
      const defaults = decode({})
      expect(
        decode({
          general: invalid,
          appearance: { fontSize: 18 },
          keybinds: invalid,
          permissions: invalid,
          workspaces: invalid,
          notifications: invalid,
          sounds: invalid,
        }),
      ).toEqual({
        ...defaults,
        appearance: { ...defaults.appearance, fontSize: 18 },
      })
    },
  )

  test("does not silently repair invalid values during encoding", () => {
    expect(() =>
      Schema.encodeUnknownSync(settingsSchema)({ ...decode({}), appearance: { fontSize: "large" } }),
    ).toThrow()
  })

  test("round trips valid asciiWordmark choices and discards invalid values", () => {
    const valid = decode({ appearance: { asciiWordmark: "galaxy" } })

    expect(valid.appearance.asciiWordmark).toBe("galaxy")
    expect(decode(encode(valid)).appearance.asciiWordmark).toBe("galaxy")

    const invalid = decode({ appearance: { asciiWordmark: "not-a-piece" } })

    expect(invalid.appearance.asciiWordmark).toBeUndefined()

    const globalLayout = decode({
      appearance: {
        asciiLayout: {
          x: -720,
          y: 440,
          scale: 1.4,
          opacity: 0.85,
          rotate: -90,
          layer: "global",
        },
      },
    })

    expect(globalLayout.appearance.asciiLayout).toEqual({
      x: -720,
      y: 440,
      scale: 1.4,
      opacity: 0.85,
      rotate: -90,
      layer: "global",
    })
  })

  test("round trips valid background and customTheme settings and discards invalid values", () => {
    const valid = decode({
      appearance: {
        background: {
          kind: "earthrise",
          color: "#090c14",
          dim: 0.3,
          blur: 4,
          panelOpacity: 0.72,
        },
        customTheme: {
          surface: "#12151f",
          text: "#e9edf7",
          accent: "#4f8cff",
          secondary: "#38bdf8",
          border: "#2a3142",
          radius: 8,
        },
      },
    })

    expect(valid.appearance.background).toEqual({
      kind: "earthrise",
      color: "#090c14",
      dim: 0.3,
      blur: 4,
      panelOpacity: 0.72,
    })
    expect(valid.appearance.customTheme).toEqual({
      surface: "#12151f",
      text: "#e9edf7",
      accent: "#4f8cff",
      secondary: "#38bdf8",
      border: "#2a3142",
      radius: 8,
    })
    expect(decode(encode(valid)).appearance).toEqual(valid.appearance)

    const invalid = decode({
      appearance: {
        background: { kind: "unknown-scene", dim: "bad" },
        customTheme: { radius: "bad" },
      },
    })

    expect(invalid.appearance.background).toBeUndefined()
    expect(invalid.appearance.customTheme).toBeUndefined()
  })

  test("round trips schedule, zen, statusAccent, sessionHud, and prompt snippets", () => {
    const valid = decode({
      appearance: {
        background: { kind: "aurora", panelOpacity: 0.7 },
        zenMode: true,
        autoTheme: "schedule",
        autoThemeLightHour: 8,
        autoThemeDarkHour: 20,
        statusAccent: true,
        sessionHud: false,
      },
      snippets: [
        {
          id: "custom-1",
          trigger: "perf",
          title: "Check Perf",
          content: "Inspect hot loops and allocations.",
        },
      ],
    })

    expect(valid.appearance.background?.kind).toBe("aurora")
    expect(valid.appearance.zenMode).toBe(true)
    expect(valid.appearance.autoTheme).toBe("schedule")
    expect(valid.appearance.autoThemeLightHour).toBe(8)
    expect(valid.appearance.autoThemeDarkHour).toBe(20)
    expect(valid.appearance.statusAccent).toBe(true)
    expect(valid.appearance.sessionHud).toBe(false)
    expect(valid.snippets).toEqual([
      {
        id: "custom-1",
        trigger: "perf",
        title: "Check Perf",
        content: "Inspect hot loops and allocations.",
      },
    ])
    expect(decode(encode(valid))).toEqual(valid)
  })
})

test.each(["local", "dev", "beta", "prod", undefined] as const)("Recent availability in %s", (channel) => {
  expect(recentSessionsAvailable("desktop", channel)).toBe(channel === "local" || channel === "dev")
  expect(recentSessionsAvailable("web", channel)).toBe(false)
})

test("font defaults are Inter and IBM Plex Mono", () => {
  expect(sansDefault).toBe("Inter")
  expect(monoDefault).toBe("IBM Plex Mono")
})

test.each([
  { name: "sans", family: sansFontFamily, font: undefined, prefix: '"Inter", ' },
  { name: "sans", family: sansFontFamily, font: "", prefix: '"Inter", ' },
  { name: "sans", family: sansFontFamily, font: "   ", prefix: '"Inter", ' },
  { name: "sans", family: sansFontFamily, font: "Custom Sans", prefix: '"Custom Sans", "Inter", ' },
  { name: "mono", family: monoFontFamily, font: undefined, prefix: '"IBM Plex Mono", ' },
  { name: "mono", family: monoFontFamily, font: "", prefix: '"IBM Plex Mono", ' },
  { name: "mono", family: monoFontFamily, font: "   ", prefix: '"IBM Plex Mono", ' },
  { name: "mono", family: monoFontFamily, font: "Custom Mono", prefix: '"Custom Mono", "IBM Plex Mono", ' },
  { name: "terminal", family: terminalFontFamily, font: undefined, prefix: '"JetBrainsMono Nerd Font Mono", ' },
])("$name font family for $font starts with $prefix", ({ family, font, prefix }) => {
  expect(family(font)).toStartWith(prefix)
})

describe("eye comfort & ui scale settings", () => {
  test("round-trips eyeComfort, uiScale, and compactComposer in persistence", () => {
    const valid = decode({
      appearance: {
        eyeComfort: false,
        uiScale: "comfortable",
        compactComposer: false,
      },
    })

    expect(valid.appearance.eyeComfort).toBe(false)
    expect(valid.appearance.uiScale).toBe("comfortable")
    expect(valid.appearance.compactComposer).toBe(false)
    expect(decode(encode(valid))).toEqual(valid)
  })

  test("computeCustomAppearanceCss applies calm oc-2 palette and softer borders under eyeComfort", () => {
    const variant: ThemeVariant = {
      seeds: {
        neutral: "#1f1f1f",
        primary: "#fab283",
        success: "#12c905",
        warning: "#fcd53a",
        error: "#fc533a",
        info: "#edb2f1",
        interactive: "#034cff",
        diffAdd: "#c8ffc4",
        diffDelete: "#fc533a",
      },
    }

    const darkCss = computeCustomAppearanceCss({
      baseVariant: variant,
      baseThemeId: "oc-2",
      isDark: true,
      customTheme: {},
      hasBackground: false,
      panelOpacity: 0.78,
      eyeComfort: true,
    })

    expect(darkCss).toContain("--v2-background-bg-base: #191c22;")
    expect(darkCss).toContain("--v2-text-text-base: #d8dce4;")
    expect(darkCss).toContain("--v2-border-border-muted: rgba(255, 255, 255, 0.05);")

    const lightCss = computeCustomAppearanceCss({
      baseVariant: variant,
      baseThemeId: "oc-2",
      isDark: false,
      customTheme: {},
      hasBackground: false,
      panelOpacity: 0.78,
      eyeComfort: true,
    })

    expect(lightCss).toContain("--v2-background-bg-base: #f8f7f3;")
    expect(lightCss).toContain("--v2-text-text-base: #23272f;")

    const customOverrideCss = computeCustomAppearanceCss({
      baseVariant: variant,
      baseThemeId: "oc-2",
      isDark: true,
      customTheme: { surface: "#112233", text: "#eeeeee" },
      hasBackground: false,
      panelOpacity: 0.78,
      eyeComfort: true,
    })

    expect(customOverrideCss).toContain("--v2-background-bg-base: #112233;")
    expect(customOverrideCss).not.toContain("--v2-background-bg-base: #191c22;")
  })
})
