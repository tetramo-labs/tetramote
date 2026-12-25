import {execSync} from "node:child_process"

import {withAndroidManifest, withAppBuildGradle, withMainActivity, type ConfigPlugin} from "@expo/config-plugins"
import type {ConfigContext, ExpoConfig} from "expo/config"

const SIGNING = `
        release {
            def keystorePath = project.findProperty("TETRAMOTE_UPLOAD_STORE_FILE")
            def home = System.getProperty("user.home")
            def keystore = keystorePath ? new File(keystorePath) : [
                new File(home, ".tetramo/credentials/android/tetramote-upload.jks"),
                new File(home, ".tetramote/credentials/upload-keystore.jks"),
            ].find { it.exists() }
            def password = project.findProperty("TETRAMOTE_UPLOAD_STORE_PASSWORD") ?: ""
            if (keystore?.exists() && password) {
                storeFile keystore
                storePassword password
                keyAlias "upload"
                keyPassword password
            } else {
                storeFile file("debug.keystore")
                storePassword "android"
                keyAlias "androiddebugkey"
                keyPassword "android"
            }
        }`

const withReleaseSigning: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (mod) => {
    let gradle = mod.modResults.contents
    if (!gradle.includes("TETRAMOTE_UPLOAD_STORE_FILE")) {
      gradle = gradle.replace(/(signingConfigs\s*\{\s*debug\s*\{[^}]*\})/, `$1${SIGNING}`)
      gradle = gradle.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
        "$1signingConfig signingConfigs.release",
      )
    }
    mod.modResults.contents = gradle
    return mod
  })

const OPTIONAL_FEATURES = [
  "android.hardware.camera",
  "android.hardware.camera.autofocus",
  "android.hardware.screen.portrait",
  "android.hardware.wifi",
]

// external(Google Play): Play hides an app from devices that lack a feature its manifest implies, and pairing by
// link needs none of these.
const withOptionalFeatures: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest
    const declared = (manifest["uses-feature"] ?? []).filter(
      (f) => !OPTIONAL_FEATURES.includes(f.$["android:name"] ?? ""),
    )
    manifest["uses-feature"] = [
      ...declared,
      ...OPTIONAL_FEATURES.map((name) => ({$: {"android:name": name, "android:required": "false" as const}})),
    ]
    return mod
  })

const KEY_DISPATCH = `
  override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean =
    com.tetramote.remote.HardwareKeyboard.handle(event) || super.dispatchKeyEvent(event)
`

const MOUSE_DISPATCH = `
  override fun dispatchTouchEvent(event: android.view.MotionEvent): Boolean =
    com.tetramote.remote.HardwareMouse.handle(event) || super.dispatchTouchEvent(event)

  override fun dispatchGenericMotionEvent(event: android.view.MotionEvent): Boolean =
    com.tetramote.remote.HardwareMouse.handle(event) || super.dispatchGenericMotionEvent(event)

  override fun dispatchTrackballEvent(event: android.view.MotionEvent): Boolean =
    com.tetramote.remote.HardwareMouse.handle(event) || super.dispatchTrackballEvent(event)

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    com.tetramote.remote.HardwareMouse.onWindowFocusChanged(this, hasFocus)
  }
`

const INPUT_DISPATCH = [
  {addedUnlessPresent: "HardwareKeyboard.handle", members: KEY_DISPATCH},
  {addedUnlessPresent: "HardwareMouse.handle", members: MOUSE_DISPATCH},
]

const withHardwareInput: ConfigPlugin = (config) =>
  withMainActivity(config, (mod) => {
    for (const {addedUnlessPresent, members} of INPUT_DISPATCH) {
      if (!mod.modResults.contents.includes(addedUnlessPresent)) {
        mod.modResults.contents = mod.modResults.contents.replace(/\n}\s*$/, `\n${members}}\n`)
      }
    }
    return mod
  })

const version = require("./package.json").version as string
const {runtimeVersion} = require("./runtime-version.json") as {runtimeVersion: string}
const updateServer = require("./updates.json") as {url: string; appId: string}

// external(App Store): an upload's build number must exceed every earlier one, as Google Play's versionCode must.
function buildNumber(): number {
  const pinned = Number(process.env.TETRAMOTE_BUILD_NUMBER)
  if (Number.isInteger(pinned) && pinned > 0) return pinned
  try {
    return Number(execSync("git rev-list --count HEAD", {cwd: __dirname}).toString().trim()) || 1
  } catch {
    return 1
  }
}

const build = buildNumber()

module.exports = ({config}: ConfigContext): ExpoConfig =>
  withHardwareInput(
    withOptionalFeatures(
      withReleaseSigning({
        ...config,
        name: "Tetramote",
        slug: "tetramote",
        version,
        runtimeVersion,
        updates: {
          url: updateServer.url,
          codeSigningCertificate: "./certs/certificate.pem",
          codeSigningMetadata: {keyid: "main", alg: "rsa-v1_5-sha256"},
          requestHeaders: {
            "expo-channel-name": "production",
            "expo-app-id": updateServer.appId,
            "xprem-branch": "",
          },
        },
        scheme: "tetramote",
        orientation: "default",
        userInterfaceStyle: "automatic",
        icon: "./assets/app-icons/icon.png",
        ios: {
          bundleIdentifier: "com.tetramo.tetramote",
          associatedDomains: ["applinks:remote.tetramote.com"],
          buildNumber: String(build),
          appleTeamId: process.env.EXPO_PUBLIC_APPLE_TEAM_ID || "B8446S9493",
          supportsTablet: false,
          requireFullScreen: false,
          infoPlist: {
            NSCameraUsageDescription: "Scan pairing codes and take photos to send to your computer.",
            NSLocalNetworkUsageDescription:
              "Tetramote connects straight to your computer when it is on the same network.",
            UIBackgroundModes: ["audio"],
            ITSAppUsesNonExemptEncryption: false,
          },
        },
        android: {
          package: "com.tetramo.tetramote",
          versionCode: build,
          adaptiveIcon: {
            foregroundImage: "./assets/app-icons/icon-foreground.png",
            backgroundColor: "#004dfc",
          },
          permissions: [
            "CAMERA",
            "INTERNET",
            "ACCESS_NETWORK_STATE",
            "ACCESS_WIFI_STATE",
            "CHANGE_WIFI_MULTICAST_STATE",
          ],
          blockedPermissions: [
            "android.permission.RECORD_AUDIO",
            "android.permission.SYSTEM_ALERT_WINDOW",
            "android.permission.USE_BIOMETRIC",
            "android.permission.USE_FINGERPRINT",
          ],
          allowBackup: false,
        },
        plugins: [
          "expo-router",
          [
            "expo-image-picker",
            {
              photosPermission: "Choose photos to send to your computer.",
              cameraPermission: "Scan pairing codes and take photos to send to your computer.",
              microphonePermission: false,
            },
          ],
          "expo-secure-store",
          ["expo-camera", {cameraPermission: "Scan pairing codes and take photos to send to your computer."}],
          [
            "expo-splash-screen",
            {
              backgroundColor: "#ffffff",
              dark: {backgroundColor: "#171717"},
              image: "./assets/app-icons/splash.png",
              imageWidth: 120,
            },
          ],
          [
            "expo-build-properties",
            {
              ios: {deploymentTarget: "17.0"},
              android: {minSdkVersion: 28, targetSdkVersion: 36, compileSdkVersion: 37},
            },
          ],
        ],
        experiments: {
          tsconfigPaths: true,
          typedRoutes: true,
        },
      } as ExpoConfig),
    ),
  )
