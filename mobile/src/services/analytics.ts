import PostHog from "posthog-react-native"

const posthog = new PostHog("phc_CgPN6GEjcAmbeVNni29PgWcoRnSM3MUrCu8FTxRDtXCh", {
  host: "https://z.tetramo.com",
  personProfiles: "never",
  enableSessionReplay: false,
  before_send: (event) => event && {...event, properties: {...event.properties, surface: "mobile"}},
})
void posthog.optIn()

type Properties = Record<string, string | number | boolean>

export function trackScreen(name: string) {
  posthog.screen(name)
}

export function track(event: string, properties?: Properties) {
  posthog.capture(event, properties)
}
