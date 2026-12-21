import {useSessionStore} from "@/stores/session"

it("waits for guest access and resets it between sessions", () => {
  const session = useSessionStore.getState()
  const target = {
    id: "a".repeat(64),
    name: "Studio",
    ticket: "",
    pairingSecret: "guest-0123456789abcdef0123456789abcdef",
  }
  session.begin(target, "direct", false)
  expect(useSessionStore.getState().guestAccess).toBe("pending")
  const audio = {t: "audio", codec: "opus", sampleRate: 48000, channels: 2, frameMs: 20} as const
  session.applyHostMessage(audio)
  expect(useSessionStore.getState().guestSound).toBe(false)
  session.applyHostMessage({t: "guestAccess", access: "view"})
  expect(useSessionStore.getState().guestAccess).toBe("view")
  session.applyHostMessage(audio)
  expect(useSessionStore.getState().guestSound).toBe(true)
  session.begin({...target, pairingSecret: null}, "direct", false)
  expect(useSessionStore.getState().guestAccess).toBeNull()
  expect(useSessionStore.getState().guestSound).toBe(false)
  session.end()
})
