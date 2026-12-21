import { describe, expect, test } from "bun:test"
import { resolveWebServerUrl } from "./web"

describe("resolveWebServerUrl", () => {
  test("returns undefined when server mode is disabled", () => {
    expect(
      resolveWebServerUrl({
        mode: "none",
        dev: false,
        protocol: "https:",
        origin: "https://app.larpcode.dev",
        basePath: "",
        hostname: "app.larpcode.dev",
      }),
    ).toBeUndefined()
  })

  test("returns undefined for bundled native WebView origins", () => {
    for (const [protocol, origin] of [
      ["capacitor:", "capacitor://localhost"],
      ["ionic:", "ionic://localhost"],
      ["file:", "null"],
    ]) {
      expect(
        resolveWebServerUrl({
          dev: false,
          protocol,
          origin,
          basePath: "",
          hostname: "localhost",
        }),
      ).toBeUndefined()
    }
  })

  test("returns origin + basePath for HTTP(S) web deployments", () => {
    expect(
      resolveWebServerUrl({
        dev: false,
        protocol: "https:",
        origin: "https://larpcode.example",
        basePath: "/opencode",
        hostname: "larpcode.example",
      }),
    ).toBe("https://larpcode.example/opencode")
  })
})
