const {execFileSync} = require("node:child_process")

function untrackedModuleOutputs() {
  try {
    const listed = execFileSync(
      "git",
      ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "modules"],
      {cwd: module.path, encoding: "utf8"},
    )
    return listed
      .split("\n")
      .filter(Boolean)
      .flatMap((path) => (path.endsWith("/") ? [path.slice(0, -1), `${path}**`] : [path]))
  } catch {
    return []
  }
}

module.exports = {
  ignorePaths: untrackedModuleOutputs(),
  extraSources: [
    {type: "file", filePath: "certs/certificate.pem", reasons: ["updateCertificate"]},
    {type: "dir", filePath: "../core/src", reasons: ["rustCore"]},
    {type: "dir", filePath: "../core/include", reasons: ["rustCore"]},
    {type: "file", filePath: "../core/Cargo.toml", reasons: ["rustCore"]},
    {type: "file", filePath: "../core/Cargo.lock", reasons: ["rustCore"]},
  ],
}
