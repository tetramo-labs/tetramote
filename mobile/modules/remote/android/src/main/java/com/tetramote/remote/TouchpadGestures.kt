package com.tetramote.remote

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

sealed interface MouseInput {
    data class Move(val dx: Double, val dy: Double) : MouseInput

    data class Button(val button: Int, val down: Boolean) : MouseInput

    data class Scroll(val dx: Double, val dy: Double) : MouseInput
}

data class Point(val x: Double, val y: Double)

// external(Android): a captured touchpad reports raw fingers, without the system's pointing, scrolling and
// tap-to-click.
class TouchpadGestures {
    private class Gesture(val start: Long) {
        var mostFingers = 0
        var clicked = false
        var scrolled = false
        val travel = mutableMapOf<Int, Double>()
    }

    private var fingers = emptyMap<Int, Point>()
    private var lastTime = 0L
    private var gesture: Gesture? = null
    private val held = mutableMapOf<Int, Int>()

    fun touch(time: Long, next: Map<Int, Point>): List<MouseInput> {
        val current = gesture ?: Gesture(time).also { gesture = it }
        val elapsed = (time - lastTime).coerceAtLeast(1)
        val moved = next.mapNotNull { (id, finger) ->
            fingers[id]?.let { id to Point(finger.x - it.x, finger.y - it.y) }
        }
        fingers = next
        lastTime = time
        current.mostFingers = max(current.mostFingers, next.size)
        for ((id, delta) in moved) current.travel[id] = (current.travel[id] ?: 0.0) + hypot(delta.x, delta.y)

        val out = mutableListOf<MouseInput>()
        val dx = moved.sumOf { it.second.x }
        val dy = moved.sumOf { it.second.y }
        if (dx != 0.0 || dy != 0.0) {
            when {
                held.isNotEmpty() || (next.size == 1 && !current.scrolled) -> out += point(dx, dy, elapsed)
                next.size == 2 -> {
                    current.scrolled = true
                    out += MouseInput.Scroll(-dx / moved.size / MM_PER_LINE, -dy / moved.size / MM_PER_LINE)
                }
            }
        }
        if (next.isEmpty()) {
            gesture = null
            if (isTap(current, time)) {
                val button = current.mostFingers - 1
                out += MouseInput.Button(button, true)
                out += MouseInput.Button(button, false)
            }
        }
        return out
    }

    fun press(button: Int): MouseInput.Button {
        val sent = if (button == 0 && fingers.size >= 2) 1 else button
        held[button] = sent
        gesture?.clicked = true
        return MouseInput.Button(sent, true)
    }

    fun release(button: Int): MouseInput.Button? = held.remove(button)?.let { MouseInput.Button(it, false) }

    fun cancel() {
        fingers = emptyMap()
        gesture = null
        held.clear()
    }

    private fun isTap(gesture: Gesture, time: Long) =
        !gesture.clicked &&
            gesture.mostFingers in 1..3 &&
            time - gesture.start <= TAP_MILLIS &&
            gesture.travel.values.all { it <= TAP_TRAVEL_MM }

    private fun point(dx: Double, dy: Double, elapsed: Long): MouseInput.Move {
        val speed = hypot(dx, dy) * 1000 / elapsed
        val gain = min(MAX_GAIN, MIN_GAIN + speed * GAIN_PER_SPEED)
        return MouseInput.Move(dx * gain, dy * gain)
    }

    companion object {
        const val MIN_GAIN = 3.0
        const val GAIN_PER_SPEED = 0.05
        const val MAX_GAIN = 15.0
        const val MM_PER_LINE = 4.0
        const val TAP_MILLIS = 200L
        const val TAP_TRAVEL_MM = 2.0
    }
}
