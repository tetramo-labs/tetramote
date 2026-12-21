package com.tetramote.remote

import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.typedarray.Uint8Array
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

class StartConfig : Record {
    @Field val secretKey: String = ""

    @Field val relayUrl: String? = null
}

class ConnectRequest : Record {
    @Field val ticket: String? = null

    @Field val endpointId: String = ""

    @Field val pairingSecret: String? = null

    @Field val guest: Boolean = false

    @Field val deviceName: String = ""

    @Field val stream: Map<String, Any?>? = null
}

private const val NOT_RUNNING = """{"error":"Tetramote's connection engine isn't running. Restart Tetramote."}"""

class TetraRemoteModule : Module() {
    @Volatile private var handle = 0L

    @Volatile private var session: RemoteSession? = null

    override fun definition() = ModuleDefinition {
        Name("TetraRemote")

        Events("onState", "onControl", "onStats", "onKey", "onKeyboard", "onMouse", "onMouseConnected")

        OnCreate {
            val context = appContext.reactContext?.applicationContext
            if (TetraNative.loaded && context != null) TetraNative.init(context)
            HardwareKeyboard.emit = { name, body -> sendEvent(name, body) }
            HardwareMouse.emit = { name, body -> sendEvent(name, body) }
        }

        Function("setHardwareKeyboard") { enabled: Boolean ->
            HardwareKeyboard.setEnabled(appContext.reactContext?.applicationContext, enabled)
        }

        Function("setHardwareMouse") { enabled: Boolean ->
            HardwareMouse.setEnabled(appContext.currentActivity, enabled)
        }

        OnDestroy {
            HardwareMouse.setEnabled(null, false)
            Thread { stopSession() }.start()
        }

        Function("generateSecretKey") {
            requireLoaded().generateSecretKey()
        }

        Function("endpointId") { secretKey: String ->
            requireLoaded().endpointId(secretKey)
        }

        Function("generateAccountKey") {
            requireLoaded().generateAccountKey()
        }

        Function("normalizeAccountKey") { text: String ->
            requireLoaded().normalizeAccountKey(text)
        }

        AsyncFunction("transfer") Coroutine { json: String ->
            withContext(Dispatchers.IO) { requireLoaded().clientTransfer(requireHandle(), json) }
        }

        AsyncFunction("sync") Coroutine { json: String ->
            withContext(Dispatchers.IO) {
                val current = handle
                if (current == 0L) {
                    NOT_RUNNING
                } else {
                    requireLoaded().clientSync(current, json)
                }
            }
        }

        AsyncFunction("start") Coroutine { config: StartConfig ->
            withContext(Dispatchers.IO) { start(config) }
        }

        AsyncFunction("stop") Coroutine { ->
            withContext(Dispatchers.IO) { stopSession() }
        }

        Function("connect") { request: ConnectRequest ->
            val json = JSONObject()
                .put("ticket", request.ticket ?: JSONObject.NULL)
                .put("endpointId", request.endpointId)
                .put("pairingSecret", request.pairingSecret ?: JSONObject.NULL)
                .put("deviceName", request.deviceName)
                .put("guest", request.guest)
                .put("stream", request.stream?.let { JSONObject(it) } ?: JSONObject.NULL)
            val result = requireLoaded().clientConnect(requireHandle(), json.toString())
            if (result == TetraNative.ERR_INVALID) {
                throw CodedException("ERR_TETRA_CONNECT", "The connect request was malformed; pair the Mac again.", null)
            }
        }

        Function("disconnect") {
            if (handle != 0L) TetraNative.clientDisconnect(handle)
        }

        Function("sendControl") { json: String ->
            if (handle != 0L) TetraNative.clientSendControl(handle, json)
        }

        Function("sendInput") { records: Uint8Array ->
            if (handle != 0L && records.byteLength > 0) {
                val bytes = ByteArray(records.byteLength)
                records.read(bytes, 0, records.byteLength)
                TetraNative.clientSendInput(handle, bytes)
            }
        }

        Function("setAudioEnabled") { enabled: Boolean ->
            RemoteMedia.audio.setEnabled(enabled)
        }

        Function("launchPairingUrl") {
            appContext.currentActivity?.intent?.getStringExtra("TetramotePairURL")
        }

        View(RemoteScreenView::class) {}
    }

    private fun start(config: StartConfig) {
        val native = requireLoaded()
        stopSession()
        val json = JSONObject()
            .put("secretKey", config.secretKey)
            .put("relayUrl", config.relayUrl?.takeIf { it.isNotBlank() } ?: JSONObject.NULL)
        val result = JSONObject(native.clientStart(json.toString()))
        if (result.has("error")) {
            throw CodedException(
                "ERR_TETRA_START",
                "Couldn't start the iroh endpoint: ${result.getString("error")}. Check the relay URL in Settings and try again.",
                null,
            )
        }
        val started = result.getLong("handle")
        handle = started
        session = RemoteSession(started) { name, body -> sendEvent(name, body) }.also { it.start() }
    }

    @Synchronized
    private fun stopSession() {
        val current = handle
        handle = 0L
        if (current != 0L) TetraNative.stop(current)
        session?.stop()
        session = null
    }

    private fun requireHandle(): Long {
        val current = handle
        if (current == 0L) {
            throw CodedException("ERR_TETRA_NOT_STARTED", "The iroh endpoint isn't running. Call start() before connect().", null)
        }
        return current
    }

    private fun requireLoaded(): TetraNative {
        if (!TetraNative.loaded) {
            throw CodedException(
                "ERR_TETRA_MISSING",
                "The Tetramote core library is missing for this device's ABI. Rebuild it with `bun run build:core android`.",
                null,
            )
        }
        return TetraNative
    }
}
