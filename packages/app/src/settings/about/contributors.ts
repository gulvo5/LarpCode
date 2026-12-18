const CREDITED_CONTRIBUTORS = 1

let request: Promise<number> | undefined

export const FALLBACK_OTHER_CONTRIBUTORS = 0

export function otherContributorCount(link: string | null) {
  const match = link?.match(/[?&]page=(\d+)>; rel="last"/)

  if (!match) return FALLBACK_OTHER_CONTRIBUTORS

  const total = Number(match[1])

  if (!Number.isFinite(total) || total <= CREDITED_CONTRIBUTORS) return FALLBACK_OTHER_CONTRIBUTORS

  return total - CREDITED_CONTRIBUTORS
}

export function loadOtherContributorCount(fetcher: typeof fetch) {
  request ??= fetcher("https://api.github.com/repos/gulvo5/LarpCode/contributors?anon=1&per_page=1", {
    headers: { Accept: "application/vnd.github+json" },
  }).then(
    (response) => (response.ok ? otherContributorCount(response.headers.get("Link")) : FALLBACK_OTHER_CONTRIBUTORS),
    () => FALLBACK_OTHER_CONTRIBUTORS,
  )

  return request
}
