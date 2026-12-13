var name = typeof SHOT !== "undefined" && SHOT ? SHOT : "screenshot"
var base = typeof CAPTURE_URL !== "undefined" ? CAPTURE_URL : ""

if (base && base.indexOf("http") === 0) {
  http.get(base + "/capture?name=" + name)
} else {
  output.captureFallback = name
}
