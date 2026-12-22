import {spawn} from "node:child_process"
import {once} from "node:events"
import {join} from "node:path"

import {createCanvas, loadImage, Path2D} from "@napi-rs/canvas"

const [dir, output] = process.argv.slice(2)
const [phone, proposal, notes] = await Promise.all(
  ["iphone", "proposal", "notes"].map((name) => loadImage(join(dir, name + ".png"))),
)
const canvas = createCanvas(656, 1364)
const ctx = canvas.getContext("2d")
const pointer = new Path2D("M1 1v15.6l3.7-3.6 2.6 6.2 2.6-1.1-2.6-6.1h5.2z")
const taps = [
  ["n", 305, 799],
  ["o", 368, 646],
  ["t", 199, 646],
  ["e", 114, 646],
  ["s", 93, 723],
]

function ease(time, start, end) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)))
  return t * t * (3 - 2 * t)
}

function key(label, x, y, w, h, fill, color, fontSize) {
  ctx.beginPath()
  ctx.roundRect(x - w / 2, y - h / 2, w, h, 8)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = "#525252"
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = color
  ctx.font = fontSize + 'px "Helvetica Neue", sans-serif'
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(label, x, y)
}

function point(time) {
  const angle = 2 * Math.PI * ease(time, 2.4, 4.9)
  return {x: 174 + 82 * (1 - Math.cos(angle)), y: 183 - 67 * Math.sin(angle)}
}

function circle(x, y, radius, opacity) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, 2 * Math.PI)
  ctx.fillStyle = "rgba(167,211,255," + opacity * 0.48 + ")"
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = "rgba(255,255,255," + opacity + ")"
  ctx.stroke()
}

// Use the simulator's 440 × 956 point coordinate system inside the phone frame.
function draw(time) {
  ctx.save()
  ctx.scale(canvas.width / phone.width, canvas.height / phone.height)
  ctx.drawImage(phone, 0, 0)
  ctx.translate(26, 22)
  ctx.scale(603 / 440, 1311 / 956)
  ctx.drawImage(time >= 0.65 && time < 5.1 ? notes : proposal, 0, 62, 440, 275)
  const {x, y} = point(time)
  const click = ease(time, 5.1, 5.5)
  if (click > 0 && click < 1) circle(x, y, 8 + 24 * click, 1 - click)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(1.15, 1.15)
  ctx.fillStyle = "#000"
  ctx.strokeStyle = "#fff"
  ctx.lineWidth = 1.2
  ctx.lineJoin = "round"
  ctx.fill(pointer)
  ctx.stroke(pointer)
  ctx.restore()

  const tap = (time - 0.5) / 0.32
  if (tap >= 0 && tap < taps.length && tap % 1 < 0.65) {
    const [letter, cx, cy] = taps[Math.floor(tap)]
    key(letter, cx, cy, 36, 65, "#fafafa", "#171717", 26)
    key(letter, cx, cy - 68, 54, 71, "#2e2e2e", "#fafafa", 30)
  }

  const fade = ease(time, 2.5, 2.65) - ease(time, 6.1, 6.35)
  ctx.fillStyle = "rgba(38,38,38," + 0.88 * fade + ")"
  ctx.fillRect(10, 612, 420, 298)
  const touch = ease(time, 2.35, 2.5) - ease(time, 4.86, 4.99) + ease(time, 5, 5.1) - ease(time, 5.1, 5.24)
  if (touch > 0) {
    for (let i = 4; i >= 0; i--) {
      const p = point(time - i / 30)
      circle(118 + (p.x - 174) * 1.25, 760 + (p.y - 183) * 1.25, 22 - 4 * i, touch * (i ? 0.32 / i : 1))
    }
  }
  ctx.restore()
}

const fps = 30
const encoder = spawn(
  "ffmpeg",
  [
    "-loglevel",
    "error",
    "-y",
    "-f",
    "rawvideo",
    "-pixel_format",
    "rgba",
    "-video_size",
    canvas.width + "x" + canvas.height,
    "-framerate",
    String(fps),
    "-i",
    "pipe:0",
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "16",
    "-movflags",
    "+faststart",
    output,
  ],
  {stdio: ["pipe", "ignore", "inherit"]},
)
const finished = once(encoder, "close")
for (let frame = 0; frame < 7 * fps; frame++) {
  draw(frame / fps)
  if (!encoder.stdin.write(canvas.data())) await once(encoder.stdin, "drain")
}
encoder.stdin.end()
const [code] = await finished
if (code !== 0) throw new Error("Video encoding failed. Check that ffmpeg includes libx264.")
