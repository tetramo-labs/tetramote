import {describe, expect, it} from "vitest"

import {fragmentFor, parseAccountFragment, parseFragment, parseLink} from "@/link"

const ID = "20335dac186d6285c52b0dbe2f7b91a73dadbea6abe08d6e9aa777fe2bfe99e5"
const SECRET = "0123456789abcdef0123456789abcdef"
const LINK = `https://remote.tetramote.com/#id=${ID}&secret=${SECRET}&name=Fosse%E2%80%99s%20Mac`

describe("links", () => {
  it("reads the link core/src/link.rs writes", () => {
    expect(parseLink(LINK)).toEqual({endpointId: ID, secret: SECRET, name: "Fosse’s Mac"})
    expect(parseFragment(`#id=${ID}&secret=${SECRET}&name=Fosse%E2%80%99s%20Mac`)?.name).toBe("Fosse’s Mac")
  })

  it("accepts loose forms and defaults the name", () => {
    expect(parseLink(`  remote.tetramote.com#id=${ID.toUpperCase()}&secret=${SECRET.toUpperCase()}  `)).toEqual({
      endpointId: ID,
      secret: SECRET,
      name: "Computer",
    })
  })

  it("rejects other hosts and malformed values", () => {
    expect(parseLink(`https://example.com/#id=${ID}&secret=${SECRET}`)).toBeNull()
    expect(parseLink(`https://remote.tetramote.com/?id=${ID}&secret=${SECRET}`)).toBeNull()
    expect(parseLink(`https://remote.tetramote.com/#id=${ID}`)).toBeNull()
    expect(parseLink(`https://remote.tetramote.com/#id=abc&secret=${SECRET}`)).toBeNull()
    expect(parseLink(`https://remote.tetramote.com/#id=${ID}&secret=${SECRET}&name=%E0%A4%A`)).toBeNull()
    expect(parseLink("tetramote://pair?ticket=t&secret=0123456789abcdef0123456789abcdef")).toBeNull()
  })

  it("writes a fragment that reads back", () => {
    expect(fragmentFor({endpointId: ID, secret: SECRET, name: "Studio Mac"})).toBe(
      `#id=${ID}&secret=${SECRET}&name=Studio%20Mac`,
    )
  })
})

describe("machine ids", () => {
  it("keeps a well-formed machine id and drops anything else", () => {
    const link = {endpointId: ID, secret: SECRET, name: "kevin", machine: "0f1e2d3c4b5a6978"}
    expect(fragmentFor(link)).toBe(`#id=${ID}&secret=${SECRET}&name=kevin&machine=0f1e2d3c4b5a6978`)
    expect(parseFragment(fragmentFor(link))).toEqual(link)
    expect(parseFragment(`#id=${ID}&secret=${SECRET}&machine=xyz`)?.machine).toBeUndefined()
  })
})

describe("parseAccountFragment", () => {
  it("reads the key from an account link and nothing from a pairing link", () => {
    expect(parseAccountFragment("#account=0012-4567-89AB-CDEF-GHJK-MNPQ")).toBe("0012-4567-89AB-CDEF-GHJK-MNPQ")
    expect(parseAccountFragment(`#id=${ID}&secret=${SECRET}`)).toBeNull()
    expect(parseAccountFragment("#account=")).toBeNull()
  })
})

it("keeps guest credentials distinct when opening a pasted link", () => {
  const guest = parseLink(`https://remote.tetramote.com/#id=${ID}&secret=guest-${SECRET}&name=Studio`)
  expect(guest?.secret).toBe("guest-0123456789abcdef0123456789abcdef")
  expect(fragmentFor(guest!)).toBe(`#id=${ID}&secret=guest-${SECRET}&name=Studio`)
  expect(parseFragment(`#id=${ID}&secret=guest-123`)).toBeNull()
})
