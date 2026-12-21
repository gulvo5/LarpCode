import { describe, expect, test } from "bun:test"
import { isStandaloneEnvironment } from "./pwa"

describe("isStandaloneEnvironment", () => {
  test("treats Capacitor and Ionic WebViews as standalone", () => {
    expect(
      isStandaloneEnvironment({ displayModeStandalone: false, navigatorStandalone: false, protocol: "capacitor:" }),
    ).toBe(true)
    expect(
      isStandaloneEnvironment({ displayModeStandalone: false, navigatorStandalone: false, protocol: "ionic:" }),
    ).toBe(true)
  })

  test("respects display-mode and navigator.standalone for HTTP(S) pages", () => {
    expect(
      isStandaloneEnvironment({ displayModeStandalone: false, navigatorStandalone: false, protocol: "https:" }),
    ).toBe(false)
    expect(
      isStandaloneEnvironment({ displayModeStandalone: true, navigatorStandalone: false, protocol: "https:" }),
    ).toBe(true)
    expect(
      isStandaloneEnvironment({ displayModeStandalone: false, navigatorStandalone: true, protocol: "https:" }),
    ).toBe(true)
  })
})
