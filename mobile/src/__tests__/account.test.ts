import {changesBetween, seed, withChanges} from "@/services/account"
import {makeAccountUrl, makePairingUrl, parseAccountUrl, parsePairingUrl} from "@/services/pairingUrl"
import {useHostsStore, type PairedMac} from "@/stores/hosts"

jest.mock("@/services/remote", () => ({ensureStarted: jest.fn()}))
jest.mock("expo-secure-store", () => ({}))
jest.mock("@/utils/storage", () => ({load: () => ({value_or: (v: unknown) => v}), save: jest.fn()}))

const A = "2222222222222222222222222222222222222222222222222222222222222222"
const B = "3333333333333333333333333333333333333333333333333333333333333333"
const C = "4444444444444444444444444444444444444444444444444444444444444444"
const SECRET = "0123456789abcdef0123456789abcdef"
const OTHER = "fedcba9876543210fedcba9876543210"

function host(id: string, name: string, secret?: string): PairedMac {
  return {id, name, ticket: "", secret, pairedAt: 100, lastConnectedAt: 250}
}

describe("account links", () => {
  it("reads the key from an account link and nothing from a pairing link", () => {
    expect(parseAccountUrl("https://remote.tetramote.com/#account=0012-4567-89AB-CDEF-GHJK-MNPQ")).toBe(
      "0012-4567-89AB-CDEF-GHJK-MNPQ",
    )
    expect(makeAccountUrl("0012-4567-89AB-CDEF-GHJK-MNPQ")).toBe(
      "https://remote.tetramote.com/#account=0012-4567-89AB-CDEF-GHJK-MNPQ",
    )
    expect(parseAccountUrl(`https://remote.tetramote.com/#id=${A}&secret=${SECRET}`)).toBeNull()
    expect(parseAccountUrl("https://example.com/#account=0012")).toBeNull()
  })
})

describe("changesBetween", () => {
  it("records additions, renames, new secrets and removals", () => {
    const before = [host(A, "Desk", SECRET), host(B, "Book", SECRET)]
    const after = [host(A, "Desk", OTHER)]
    expect(changesBetween(before, after, 900)).toEqual([
      {id: A, name: "Desk", secret: OTHER, updatedAt: 900},
      {id: B, name: "", updatedAt: 900, removed: true},
    ])
  })

  it("ignores a reconnect that changed nothing it syncs, and computers without a secret", () => {
    const before = [host(A, "Desk", SECRET)]
    const after = [{...host(A, "Desk", SECRET), lastConnectedAt: 999}, host(B, "Old")]
    expect(changesBetween(before, after, 900)).toEqual([])
  })
})

describe("seed and withChanges", () => {
  it("dates seeded computers by their last use and replaces changed entries", () => {
    const seeded = seed([host(A, "Desk", SECRET), host(B, "Old")])
    expect(seeded).toEqual([{id: A, name: "Desk", secret: SECRET, updatedAt: 250}])
    expect(withChanges(seeded, [{id: A, name: "", updatedAt: 900, removed: true}])).toEqual([
      {id: A, name: "", updatedAt: 900, removed: true},
    ])
  })
})

describe("machine ids", () => {
  const M = "0f1e2d3c4b5a6978"

  it("reads and writes the machine id in pairing links", () => {
    const link = `https://remote.tetramote.com/#id=${A}&secret=${SECRET}&name=kevin&machine=${M}`
    expect(parsePairingUrl(link)).toEqual({endpointId: A, secret: SECRET, name: "kevin", machine: M})
    expect(makePairingUrl({endpointId: A, secret: SECRET, name: "kevin", machine: M})).toBe(link)
    expect(
      parsePairingUrl(`https://remote.tetramote.com/#id=${A}&secret=${SECRET}&machine=xyz`)?.machine,
    ).toBeUndefined()
  })

  it("replaces a computer's old entry when it pairs with a new key, and syncs the removal", () => {
    useHostsStore.setState({hosts: [{...host(A, "kevin", SECRET), machine: M}, host(B, "Book", SECRET)]})
    const before = useHostsStore.getState().hosts
    useHostsStore.getState().upsert({id: C, name: "kevin", ticket: "", secret: OTHER, machine: M})
    const after = useHostsStore.getState().hosts
    expect(after.map((h) => h.id)).toEqual([C, B])
    expect(changesBetween(before, after, 900)).toEqual([
      {id: C, name: "kevin", secret: OTHER, machine: M, updatedAt: 900},
      {id: A, name: "", updatedAt: 900, removed: true},
    ])
  })
})
