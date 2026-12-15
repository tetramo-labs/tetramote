import {NativeModule, requireNativeModule} from "expo-modules-core"

import type {ConnectRequest, HardwareKeyEvent, HardwareMouseEvent, StartConfig} from "./types"

type Events = {
  onState: (event: {json: string}) => void
  onControl: (event: {json: string}) => void
  onStats: (event: {fps: number; kbps: number; dropped: number}) => void
  onKey: (event: HardwareKeyEvent) => void
  onKeyboard: (event: {connected: boolean}) => void
  onMouse: (event: HardwareMouseEvent) => void
  onMouseConnected: (event: {connected: boolean}) => void
}

declare class TetraRemoteNative extends NativeModule<Events> {
  generateSecretKey(): string
  endpointId(secretKey: string): string | null
  generateAccountKey(): string
  normalizeAccountKey(text: string): string | null
  transfer(requestJson: string): Promise<string>
  sync(requestJson: string): Promise<string>
  start(config: StartConfig): Promise<void>
  stop(): Promise<void>
  connect(request: ConnectRequest): void
  disconnect(): void
  sendControl(json: string): void
  sendInput(records: Uint8Array): void
  setAudioEnabled(enabled: boolean): void
  setHardwareKeyboard(enabled: boolean): void
  setHardwareMouse(enabled: boolean): void
  launchPairingUrl(): string | null
}

export const remote = requireNativeModule<TetraRemoteNative>("TetraRemote")
