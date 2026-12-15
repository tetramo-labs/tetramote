import {FLAG_COMMAND, FLAG_SHIFT} from "@tetramote/remote"

import {keyPress, shortcutFor, windowShortcuts} from "@/services/keys"
import {isRelayUrl} from "@/services/relay"

describe("shortcutFor", () => {
  it("turns c with command into ⌘C on ANSI key 8", () => {
    expect(shortcutFor("c", ["command"])).toEqual(keyPress(0x08, FLAG_COMMAND))
  })

  it("adds shift for capitals", () => {
    expect(shortcutFor("Z", ["command"])).toEqual(keyPress(0x06, FLAG_COMMAND | FLAG_SHIFT))
  })

  it("has no shortcut for characters off the ANSI layout", () => {
    expect(shortcutFor("é", ["command"])).toBeNull()
  })
})

describe("isRelayUrl", () => {
  it("accepts empty and http(s) URLs only", () => {
    expect(isRelayUrl("")).toBe(true)
    expect(isRelayUrl("https://relay.example.com")).toBe(true)
    expect(isRelayUrl("https://relay.example.com/path")).toBe(true)
    expect(isRelayUrl("relay.example.com")).toBe(false)
    expect(isRelayUrl("ftp://relay")).toBe(false)
  })
})

describe("windowShortcuts", () => {
  it("opens Mission Control, switches apps and cycles windows on Macs without a tools message", () => {
    const shortcuts = windowShortcuts(undefined, false)
    expect(shortcuts.map((s) => s.key)).toEqual(["allWindows", "switchApp", "nextWindow"])
    expect(shortcuts[0].events).toEqual([
      {kind: "key", keyCode: 0x3b, down: true, flags: 0x40000},
      {kind: "key", keyCode: 0x7e, down: true, flags: 0x40000},
      {kind: "key", keyCode: 0x7e, down: false, flags: 0x40000},
      {kind: "key", keyCode: 0x3b, down: false, flags: 0},
    ])
    expect(shortcuts[1].events).toEqual([
      {kind: "key", keyCode: 0x37, down: true, flags: 0x100000},
      {kind: "key", keyCode: 0x30, down: true, flags: 0x100000},
      {kind: "key", keyCode: 0x30, down: false, flags: 0x100000},
      {kind: "key", keyCode: 0x37, down: false, flags: 0},
    ])
  })

  it("keeps window cycling alongside the Mac app icons", () => {
    const shortcuts = windowShortcuts("macos", true)
    expect(shortcuts.map((s) => s.key)).toEqual(["allWindows", "nextWindow"])
    expect(shortcuts[1].events).toEqual([
      {kind: "key", keyCode: 0x37, down: true, flags: 0x100000},
      {kind: "key", keyCode: 0x32, down: true, flags: 0x100000},
      {kind: "key", keyCode: 0x32, down: false, flags: 0x100000},
      {kind: "key", keyCode: 0x37, down: false, flags: 0},
    ])
  })

  it.each(["windows", "linux"] as const)("offers Alt-Tab on %s", (platform) => {
    expect(windowShortcuts(platform, false)).toEqual([
      {
        key: "switchApp",
        events: [
          {kind: "key", keyCode: 0x3a, down: true, flags: 0x80000},
          {kind: "key", keyCode: 0x30, down: true, flags: 0x80000},
          {kind: "key", keyCode: 0x30, down: false, flags: 0x80000},
          {kind: "key", keyCode: 0x3a, down: false, flags: 0},
        ],
      },
    ])
  })
})
