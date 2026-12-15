import {initialPractice, practiceInput} from "@/services/practice"
import {windowZoom} from "@/services/trackpad"
import {useSessionStore} from "@/stores/session"

it("types raw and translated keys once and deletes a whole character", () => {
  const state = practiceInput(initialPractice, [
    {kind: "key", keyCode: 0x04, down: true, flags: 0x20000},
    {kind: "key", keyCode: 0x04, down: false, flags: 0x20000},
    {kind: "text", text: "i👋"},
    {kind: "key", keyCode: 0x33, down: true, flags: 0},
    {kind: "key", keyCode: 0x08, down: true, flags: 0x100000},
  ])
  expect(state.text).toBe("Hi")
  expect(initialPractice.text).toBe("")
})

it("drags a window and releases it before moving and scrolling", () => {
  const state = practiceInput(initialPractice, [
    {kind: "button", button: 0, down: true, clicks: 1},
    {kind: "move", dx: 400, dy: 250},
    {kind: "button", button: 0, down: false, clicks: 1},
    {kind: "moveTo", x: 0.1, y: 0.1},
    {kind: "scroll", dx: 0, dy: -20, phase: 2},
  ])
  expect(state).toMatchObject({
    clicked: true,
    dragged: true,
    dragging: false,
    left: 0.22,
    top: 0.24,
    x: 0.1,
    y: 0.1,
    scrolled: true,
    scroll: 20,
  })
})

it("clears window state and file capability before reconnecting", () => {
  const session = useSessionStore.getState()
  session.applyHostMessage({t: "tools", platform: "macos", files: true})
  session.applyHostMessage({t: "apps", apps: [{id: 7, name: "Notes", active: true, icon: ""}]})
  session.applyHostMessage({t: "window", displayId: 4, rect: [0.25, 0.25, 0.5, 0.5]})
  expect(useSessionStore.getState().apps[0].name).toBe("Notes")
  session.setPhase("reconnecting")
  expect(useSessionStore.getState()).toMatchObject({apps: [], tools: null, fitted: null})
  session.end()
})

it("frames an off-center window without panning beyond the screen", () => {
  const frame = {width: 400, height: 250}
  expect(windowZoom(frame, [0, 0.25, 0.5, 0.5])).toEqual({zoom: 2, x: 200, y: 0})
  expect(windowZoom(frame, [0.75, 0.75, 0.25, 0.25])).toEqual({zoom: 4, x: -600, y: -375})
  expect(windowZoom(frame, null)).toEqual({zoom: 1, x: 0, y: 0})
})
