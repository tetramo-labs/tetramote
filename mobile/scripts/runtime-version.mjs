#!/usr/bin/env node
import {readFileSync, writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {dirname, join} from "node:path"
import {fileURLToPath} from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const file = join(root, "runtime-version.json")
const KEPT_ENV = new Set(["PATH", "HOME", "TMPDIR"])

async function readNativeSources() {
  for (const key of Object.keys(process.env)) {
    if (!KEPT_ENV.has(key)) delete process.env[key]
  }
  process.env.EXPO_NO_DOTENV = "1"
  const {createFingerprintAsync, SourceSkips} = createRequire(join(root, "package.json"))("@expo/fingerprint")
  const {sources} = await createFingerprintAsync(root, {
    platforms: ["ios", "android"],
    silent: true,
    sourceSkips:
      SourceSkips.ExpoConfigVersions |
      SourceSkips.ExpoConfigRuntimeVersionIfString |
      SourceSkips.PackageJsonScriptsAll |
      SourceSkips.GitIgnore,
  })
  const entries = sources
    .filter((source) => source.hash)
    .map((source) => [source.type === "contents" ? source.id : source.filePath, source.hash])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return Object.fromEntries(entries)
}

function changedSources(before, after) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...names].filter((name) => before[name] !== after[name]).sort()
}

const command = process.argv[2]
const recorded = JSON.parse(readFileSync(file, "utf8"))
const current = await readNativeSources()
const changed = changedSources(recorded.sources, current)

if (command === "check") {
  if (changed.length === 0) {
    console.log(`Runtime version ${recorded.runtimeVersion}: native inputs unchanged, so this can ship over the air.`)
    process.exit(0)
  }
  console.error(`Native inputs changed since runtime version ${recorded.runtimeVersion}:`)
  for (const name of changed) console.error(`  ${name}`)
  console.error("Installed builds cannot load this code, so it needs a store release.")
  console.error("Run `bun runtime-version bump` and commit runtime-version.json.")
  process.exit(1)
}

if (command === "bump") {
  if (changed.length === 0) {
    console.log(`Runtime version ${recorded.runtimeVersion} already matches the native inputs.`)
    process.exit(0)
  }
  const runtimeVersion = String(Number(recorded.runtimeVersion) + 1)
  writeFileSync(file, `${JSON.stringify({runtimeVersion, sources: current}, null, 2)}\n`)
  console.log(
    `Runtime version ${recorded.runtimeVersion} -> ${runtimeVersion}: ${changed.length} native inputs changed.`,
  )
  process.exit(0)
}

console.error("Usage: runtime-version.mjs check | bump")
process.exit(2)
