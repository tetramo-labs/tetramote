import {ChevronDown} from "lucide-react"
import {useState, type SelectHTMLAttributes} from "react"

import {api, type StreamQuality} from "@/ipc"
import {useAppStore} from "@/store"
import {Row, Toggle} from "@/ui/Kit"

const RESOLUTIONS = [
  {value: "auto", label: "Auto"},
  {value: "640", label: "360p"},
  {value: "854", label: "480p"},
  {value: "1280", label: "720p"},
  {value: "1920", label: "1080p"},
  {value: "2560", label: "1440p"},
]
const FRAME_RATES = [5, 15, 30, 60, 120]
const PHONE_DEFAULTS: StreamQuality = {resolution: null, fps: 60, bitrateAuto: true, bitrateMbps: 8}
const SELECT =
  "cursor-pointer appearance-none rounded-md border border-border bg-background py-1 pr-8 pl-3 text-[12px] text-foreground outline-none"

function Select({children, ...props}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative inline-flex shrink-0 items-center">
      <select {...props} className={SELECT}>
        {children}
      </select>
      <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-2.5 text-muted" />
    </span>
  )
}

export function QualityRows() {
  const quality = useAppStore((s) => s.client?.streamQuality) ?? PHONE_DEFAULTS
  const [drag, setDrag] = useState<{from: number; mbps: number} | null>(null)
  const mbps = drag && drag.from === quality.bitrateMbps ? drag.mbps : quality.bitrateMbps
  const set = (change: Partial<StreamQuality>) => void api.setStreamQuality({...quality, ...change})
  const commitBitrate = () => {
    if (mbps !== quality.bitrateMbps) set({bitrateMbps: mbps})
  }

  return (
    <>
      <Row>
        <div className="flex-1 text-[13px]">Resolution</div>
        <Select
          aria-label="Resolution"
          value={quality.resolution?.toString() ?? "auto"}
          onChange={(e) => set({resolution: e.target.value === "auto" ? null : Number(e.target.value)})}>
          {RESOLUTIONS.map(({value, label}) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </Row>
      <Row>
        <div className="flex-1 text-[13px]">Max FPS</div>
        <Select aria-label="Max FPS" value={quality.fps} onChange={(e) => set({fps: Number(e.target.value)})}>
          {FRAME_RATES.map((fps) => (
            <option key={fps} value={fps}>
              {fps}
            </option>
          ))}
        </Select>
      </Row>
      <Row>
        <div className="flex-1 text-[13px]">Automatic bitrate</div>
        <Toggle
          label="Automatic bitrate"
          checked={quality.bitrateAuto}
          onChange={(bitrateAuto) => set({bitrateAuto})}
        />
      </Row>
      {!quality.bitrateAuto && (
        <Row className="flex-col !items-stretch gap-1.5">
          <div className="flex items-center">
            <div className="flex-1 text-[13px]">Max bitrate</div>
            <div className="text-[12px] text-muted">Up to {mbps} Mbps</div>
          </div>
          <input
            type="range"
            aria-label="Max bitrate"
            min={1}
            max={25}
            step={1}
            value={mbps}
            onChange={(e) => setDrag({from: quality.bitrateMbps, mbps: Number(e.target.value)})}
            onPointerUp={commitBitrate}
            onKeyUp={commitBitrate}
            className="accent-brand-secondary"
          />
          <div className="text-[11px] text-muted">
            Higher looks sharper and needs a faster connection, and the stream steps down when the network can't keep
            up.
          </div>
        </Row>
      )}
    </>
  )
}
