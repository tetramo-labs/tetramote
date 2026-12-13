package com.tetramote.remote

import android.app.Activity
import android.content.Context
import android.hardware.input.InputManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import java.lang.ref.WeakReference

/**
 * While the focused window holds pointer capture, Android delivers mouse and touchpad events as
 * SOURCE_MOUSE_RELATIVE or SOURCE_TOUCHPAD, never as touches. Main thread only, as View's pointer capture is.
 */
object HardwareMouse : InputManager.InputDeviceListener {
    private const val FLUSH_MILLIS = 8L
    private const val ASSUMED_PAD_MM = 100.0
    private val sources = listOf(InputDevice.SOURCE_MOUSE, InputDevice.SOURCE_MOUSE_RELATIVE, InputDevice.SOURCE_TOUCHPAD)

    @Volatile var emit: ((String, Map<String, Any>) -> Unit)? = null
    private val handler = Handler.createAsync(Looper.getMainLooper())
    private val flush = Runnable { flushMotion() }
    private val touchpad = TouchpadGestures()
    private var enabled = false
    private var connected = false
    private var activity = WeakReference<Activity>(null)
    private var inputManager: InputManager? = null
    private var hover: Point? = null
    private var moveX = 0.0
    private var moveY = 0.0
    private var scrollX = 0.0
    private var scrollY = 0.0
    private var lastFlush = 0L
    private var flushPosted = false

    fun setEnabled(activity: Activity?, on: Boolean) {
        handler.post {
            if (activity != null) this.activity = WeakReference(activity)
            val manager = inputManager ?: activity?.getSystemService(Context.INPUT_SERVICE) as? InputManager
            inputManager = manager
            flushMotion()
            enabled = on
            touchpad.cancel()
            hover = null
            if (on) {
                manager?.registerInputDeviceListener(this, null)
                connected = anyConnected()
                emit?.invoke("onMouseConnected", mapOf("connected" to connected))
            } else {
                manager?.unregisterInputDeviceListener(this)
            }
            updateCapture()
        }
    }

    @JvmStatic
    fun onWindowFocusChanged(activity: Activity, hasFocus: Boolean) {
        this.activity = WeakReference(activity)
        if (hasFocus) updateCapture()
    }

    @JvmStatic
    fun handle(event: MotionEvent): Boolean {
        if (!enabled) return false
        when {
            event.isFromSource(InputDevice.SOURCE_MOUSE_RELATIVE) -> capturedMouse(event)
            event.isFromSource(InputDevice.SOURCE_MOUSE) -> uncaptured(event)
            event.isFromSource(InputDevice.SOURCE_TOUCHPAD) -> capturedTouchpad(event)
            else -> return false
        }
        return true
    }

    private fun capturedMouse(event: MotionEvent) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP ->
                move(total(event, MotionEvent.AXIS_RELATIVE_X), total(event, MotionEvent.AXIS_RELATIVE_Y))
            MotionEvent.ACTION_BUTTON_PRESS, MotionEvent.ACTION_BUTTON_RELEASE -> button(event)
            MotionEvent.ACTION_SCROLL -> wheel(event)
        }
    }

    private fun capturedTouchpad(event: MotionEvent) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN,
            MotionEvent.ACTION_POINTER_DOWN,
            MotionEvent.ACTION_MOVE,
            MotionEvent.ACTION_POINTER_UP,
            MotionEvent.ACTION_UP,
            -> touchpad.touch(event.eventTime, fingers(event)).forEach(::send)
            MotionEvent.ACTION_CANCEL -> touchpad.cancel()
            MotionEvent.ACTION_BUTTON_PRESS -> contractButton(event.actionButton)?.let { send(touchpad.press(it)) }
            MotionEvent.ACTION_BUTTON_RELEASE ->
                contractButton(event.actionButton)?.let { touchpad.release(it)?.let(::send) }
        }
    }

    private fun uncaptured(event: MotionEvent) {
        val gesture = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            event.classification != MotionEvent.CLASSIFICATION_NONE
        when (event.actionMasked) {
            MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_DOWN -> hover = Point(event.x.toDouble(), event.y.toDouble())
            MotionEvent.ACTION_HOVER_MOVE, MotionEvent.ACTION_MOVE -> if (!gesture) {
                val position = Point(event.x.toDouble(), event.y.toDouble())
                hover?.let { move(position.x - it.x, position.y - it.y) }
                hover = position
            }
            MotionEvent.ACTION_BUTTON_PRESS, MotionEvent.ACTION_BUTTON_RELEASE -> button(event)
            MotionEvent.ACTION_SCROLL -> wheel(event)
        }
    }

    private fun button(event: MotionEvent) {
        val button = contractButton(event.actionButton) ?: return
        send(MouseInput.Button(button, event.actionMasked == MotionEvent.ACTION_BUTTON_PRESS))
    }

    private fun wheel(event: MotionEvent) {
        scroll(
            event.getAxisValue(MotionEvent.AXIS_HSCROLL).toDouble(),
            -event.getAxisValue(MotionEvent.AXIS_VSCROLL).toDouble(),
        )
    }

    private fun contractButton(actionButton: Int): Int? = when (actionButton) {
        MotionEvent.BUTTON_PRIMARY -> 0
        MotionEvent.BUTTON_SECONDARY -> 1
        MotionEvent.BUTTON_TERTIARY -> 2
        else -> null
    }

    private fun total(event: MotionEvent, axis: Int): Double =
        (0 until event.historySize).sumOf { event.getHistoricalAxisValue(axis, it).toDouble() } +
            event.getAxisValue(axis)

    private fun fingers(event: MotionEvent): Map<Int, Point> {
        val lifted = when (event.actionMasked) {
            MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> event.actionIndex
            else -> -1
        }
        val xPerMm = unitsPerMm(event.device, MotionEvent.AXIS_X)
        val yPerMm = unitsPerMm(event.device, MotionEvent.AXIS_Y)
        return (0 until event.pointerCount).filter { it != lifted }.associate {
            event.getPointerId(it) to Point(event.getX(it) / xPerMm, event.getY(it) / yPerMm)
        }
    }

    private fun unitsPerMm(device: InputDevice?, axis: Int): Double {
        val range = device?.getMotionRange(axis, InputDevice.SOURCE_TOUCHPAD) ?: return 1.0
        return when {
            range.resolution > 0 -> range.resolution.toDouble()
            range.range > 0 -> range.range / ASSUMED_PAD_MM
            else -> 1.0
        }
    }

    private fun send(input: MouseInput) {
        when (input) {
            is MouseInput.Move -> move(input.dx, input.dy)
            is MouseInput.Scroll -> scroll(input.dx, input.dy)
            is MouseInput.Button -> {
                flushMotion()
                emit?.invoke("onMouse", mapOf("type" to "button", "button" to input.button, "down" to input.down))
            }
        }
    }

    private fun move(dx: Double, dy: Double) {
        if (dx == 0.0 && dy == 0.0) return
        moveX += dx
        moveY += dy
        postFlush()
    }

    private fun scroll(dx: Double, dy: Double) {
        if (dx == 0.0 && dy == 0.0) return
        scrollX += dx
        scrollY += dy
        postFlush()
    }

    private fun postFlush() {
        if (flushPosted) return
        flushPosted = true
        handler.postAtTime(flush, maxOf(SystemClock.uptimeMillis(), lastFlush + FLUSH_MILLIS))
    }

    private fun flushMotion() {
        handler.removeCallbacks(flush)
        flushPosted = false
        lastFlush = SystemClock.uptimeMillis()
        if (moveX != 0.0 || moveY != 0.0) {
            emit?.invoke("onMouse", mapOf("type" to "move", "dx" to moveX, "dy" to moveY))
        }
        if (scrollX != 0.0 || scrollY != 0.0) {
            emit?.invoke("onMouse", mapOf("type" to "scroll", "dx" to scrollX, "dy" to scrollY))
        }
        moveX = 0.0
        moveY = 0.0
        scrollX = 0.0
        scrollY = 0.0
    }

    private fun updateCapture() {
        val view = activity.get()?.window?.decorView ?: return
        if (enabled && connected) {
            if (view.hasWindowFocus() && !view.hasPointerCapture()) view.requestPointerCapture()
        } else if (view.hasPointerCapture()) {
            view.releasePointerCapture()
        }
    }

    private fun isMouse(device: InputDevice?): Boolean =
        device != null && !device.isVirtual && sources.any(device::supportsSource)

    private fun anyConnected() = InputDevice.getDeviceIds().any { isMouse(InputDevice.getDevice(it)) }

    private fun refresh() {
        if (!enabled) return
        val now = anyConnected()
        if (now == connected) return
        connected = now
        emit?.invoke("onMouseConnected", mapOf("connected" to now))
        updateCapture()
    }

    override fun onInputDeviceAdded(deviceId: Int) = refresh()

    override fun onInputDeviceRemoved(deviceId: Int) = refresh()

    override fun onInputDeviceChanged(deviceId: Int) = refresh()
}
