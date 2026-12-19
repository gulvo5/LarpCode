import type { UsageLimitsInfo } from "@opencode/client/promise"

/** What the Ivy usage-limits section knows while a load runs. */
export type IvyUsageState = {
  /** The limits last read; `null` means the server is signed out, `undefined` means never loaded. */
  readonly info: UsageLimitsInfo | null | undefined
  /** The read in flight, or `false` when the section is idle. */
  readonly busy: boolean
  /** The failure of the last read. Cleared when the next one starts. */
  readonly error: string | undefined
}

export const initialIvyUsage: IvyUsageState = { info: undefined, busy: false, error: undefined }

export type IvyUsageEvent =
  | { readonly type: "load" }
  | { readonly type: "load.succeeded"; readonly info: UsageLimitsInfo | null }
  | { readonly type: "load.failed"; readonly message: string }

/**
 * One reducer for the section: a load replaces the limits once it lands, and a failure never leaves a stale
 * success beside it.
 */
export function transitionIvyUsage(state: IvyUsageState, event: IvyUsageEvent): IvyUsageState {
  switch (event.type) {
    case "load":
      return { ...state, busy: true, error: undefined }
    case "load.succeeded":
      return { info: event.info, busy: false, error: undefined }
    case "load.failed":
      return { ...state, busy: false, error: event.message }
  }
}