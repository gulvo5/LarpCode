import { describe, expect, test } from "bun:test"
import { FALLBACK_OTHER_CONTRIBUTORS, otherContributorCount } from "./contributors"

describe("otherContributorCount", () => {
  test("subtracts the maintainer credited on the LarpCode about page", () => {
    expect(
      otherContributorCount(
        '<https://api.github.com/repositories/1/contributors?anon=1&per_page=1&page=2>; rel="next", <https://api.github.com/repositories/1/contributors?anon=1&per_page=1&page=1004>; rel="last"',
      ),
    ).toBe(1003)
  })

  test("falls back when the repository only lists the credited maintainer or has no link header", () => {
    expect(otherContributorCount('<https://api.github.com/repositories/1/contributors?anon=1&per_page=1&page=1>; rel="last"')).toBe(
      FALLBACK_OTHER_CONTRIBUTORS,
    )
    expect(otherContributorCount(null)).toBe(FALLBACK_OTHER_CONTRIBUTORS)
    expect(otherContributorCount("invalid")).toBe(FALLBACK_OTHER_CONTRIBUTORS)
  })
})
