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
  session.applyHostMessage({t: "guestAccess", access: "view"})
  expect(useSessionStore.getState().guestAccess).toBe("view")
  session.begin({...target, pairingSecret: null}, "direct", false)
  expect(useSessionStore.getState().guestAccess).toBeNull()
  session.end()
})
