import type {PathKind, RejectReason} from "@tetramote/remote"
import PostHog from "posthog-react-native"

const posthog = new PostHog("phc_CgPN6GEjcAmbeVNni29PgWcoRnSM3MUrCu8FTxRDtXCh", {
  host: "https://z.tetramo.com",
  personProfiles: "never",
  enableSessionReplay: false,
  before_send: (event) => event && {...event, properties: {...event.properties, surface: "mobile"}},
})
function clearOldToggleOptOut() {
  void posthog.optIn()
}
clearOldToggleOptOut()

export type ConnectionError = RejectReason | "timedOut"

export type AnalyticsEvents = {
  "connection failed": {reason: ConnectionError | "other"}
  "session connected": {path: PathKind | "unknown"; reconnect: boolean}
  "session ended": {seconds: number}
}

export function trackScreen(name: string) {
  posthog.screen(name)
}

export function track<E extends keyof AnalyticsEvents>(event: E, properties: AnalyticsEvents[E]) {
  posthog.capture(event, properties)
}
