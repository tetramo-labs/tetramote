import GameController
import UIKit
import UIKit.UIGestureRecognizerSubclass

// external(iOS): GameController sees an iPhone's mouse only while AssistiveTouch is on and drops repeated wheel
// notches, so scroll comes from UIKit.
final class HardwareMouse: NSObject, UIGestureRecognizerDelegate {
  static let shared = HardwareMouse()

  var emit: ((String, [String: Any]) -> Void)?
  private var enabled = false
  private var observers: [NSObjectProtocol] = []
  private var motion = (dx: 0.0, dy: 0.0)
  private var wheel = (dx: 0.0, dy: 0.0)
  private var windowGestures: [UIGestureRecognizer] = []
  private var lastTravel: [UIPanGestureRecognizer: CGPoint] = [:]
  private var leftFromTouches = false
  private var lastSent = DispatchTime(uptimeNanoseconds: 0)
  private var flushQueued = false

  func setEnabled(_ on: Bool) {
    DispatchQueue.main.async {
      self.enabled = on
      if on {
        self.attach()
      } else {
        self.detach()
      }
    }
  }

  private func attach() {
    if observers.isEmpty {
      let center = NotificationCenter.default
      observers.append(center.addObserver(forName: .GCMouseDidConnect, object: nil, queue: .main) { [weak self] note in
        self?.bind(note.object as? GCMouse)
        self?.report()
      })
      observers.append(center.addObserver(forName: .GCMouseDidDisconnect, object: nil, queue: .main) { [weak self] note in
        self?.report(without: note.object as? GCMouse)
      })
    }
    GCMouse.mice().forEach(bind)
    if windowGestures.isEmpty, let window = UIApplication.shared.connectedScenes
      .compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first
    {
      let scrollPans = [UIScrollTypeMask.discrete, .continuous].map { type in
        let pan = UIPanGestureRecognizer(target: self, action: #selector(scrolled(_:)))
        pan.allowedScrollTypesMask = type
        pan.allowedTouchTypes = []
        return pan
      }
      let clicks = ClickTouches(target: nil, action: nil)
      clicks.claims = { [weak self] in self?.enabled == true && !GCMouse.mice().isEmpty }
      clicks.press = { [weak self] down in self?.touchClick(down) }
      windowGestures = scrollPans + [clicks]
      for gesture in windowGestures {
        gesture.cancelsTouchesInView = false
        gesture.delaysTouchesEnded = false
        gesture.delegate = self
        window.addGestureRecognizer(gesture)
      }
    }
    report()
  }

  private func detach() {
    for mouse in GCMouse.mice() {
      guard let input = mouse.mouseInput else { continue }
      input.mouseMovedHandler = nil
      [input.leftButton, input.rightButton, input.middleButton].forEach { $0?.pressedChangedHandler = nil }
    }
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    windowGestures.forEach { $0.view?.removeGestureRecognizer($0) }
    windowGestures = []
    lastTravel = [:]
    motion = (0, 0)
    wheel = (0, 0)
  }

  // external(iOS): GameController's y runs up.
  private func bind(_ mouse: GCMouse?) {
    guard let input = mouse?.mouseInput else { return }
    input.mouseMovedHandler = { [weak self] _, dx, dy in
      guard let self, enabled else { return }
      motion.dx += Double(dx)
      motion.dy -= Double(dy)
      queueFlush()
    }
    for (index, button) in [input.leftButton, input.rightButton, input.middleButton].enumerated() {
      button?.pressedChangedHandler = { [weak self] _, _, pressed in
        guard let self, enabled, index > 0 || !leftFromTouches else { return }
        flush()
        emit?("onMouse", ["type": "button", "button": index, "down": pressed])
      }
    }
  }

  // external(iOS): UIKit moves content up for a scroll toward the end, 3 points a wheel notch (measured on the iOS
  // 27.1 simulator). A trackpad's points become lines of 48, the finger travel JS scrolls a line by.
  @objc private func scrolled(_ pan: UIPanGestureRecognizer) {
    let travel = pan.translation(in: pan.view)
    let last = pan.state == .began ? .zero : lastTravel[pan] ?? .zero
    lastTravel[pan] = travel
    guard enabled else { return }
    let points = pan.allowedScrollTypesMask == .discrete ? 3.0 : 48.0
    wheel.dx -= Double(travel.x - last.x) / points
    wheel.dy -= Double(travel.y - last.y) / points
    queueFlush()
  }

  // external(iOS): AssistiveTouch makes an iPhone mouse's left click a touch, which GameController then reports
  // late or never.
  private func touchClick(_ down: Bool) {
    leftFromTouches = true
    flush()
    emit?("onMouse", ["type": "button", "button": 0, "down": down])
  }

  func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool {
    true
  }

  private func queueFlush() {
    guard !flushQueued else { return }
    let due = lastSent + .milliseconds(8)
    if due <= .now() {
      return flush()
    }
    flushQueued = true
    DispatchQueue.main.asyncAfter(deadline: due) { [weak self] in
      self?.flushQueued = false
      self?.flush()
    }
  }

  private func flush() {
    guard enabled, motion != (0, 0) || wheel != (0, 0) else { return }
    if motion != (0, 0) {
      emit?("onMouse", ["type": "move", "dx": motion.dx, "dy": motion.dy])
    }
    if wheel != (0, 0) {
      emit?("onMouse", ["type": "scroll", "dx": wheel.dx, "dy": wheel.dy])
    }
    motion = (0, 0)
    wheel = (0, 0)
    lastSent = .now()
  }

  private func report(without gone: GCMouse? = nil) {
    emit?("onMouseConnected", ["connected": GCMouse.mice().contains { $0 !== gone }])
  }
}

// external(iOS): AssistiveTouch's clicks are touches with zero majorRadiusTolerance, which a finger never has. This
// fails once it holds no click, since React Native's touch handler waits for every window gesture to fail.
private final class ClickTouches: UIGestureRecognizer {
  var claims: () -> Bool = { false }
  var press: (Bool) -> Void = { _ in }
  private var clicks: Set<UITouch> = []

  override func touchesBegan(_ touches: Set<UITouch>, with _: UIEvent) {
    for touch in touches where touch.type == .direct && touch.majorRadiusTolerance == 0 && claims() {
      clicks.insert(touch)
      press(true)
    }
    if clicks.isEmpty {
      state = .failed
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with _: UIEvent) {
    lift(touches)
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with _: UIEvent) {
    lift(touches)
  }

  private func lift(_ touches: Set<UITouch>) {
    for touch in touches where clicks.remove(touch) != nil {
      press(false)
    }
    if clicks.isEmpty {
      state = .failed
    }
  }

  override func reset() {
    super.reset()
    clicks = []
  }
}
