import {ChevronDown, ChevronRight, type LucideIcon} from "lucide-react"
import type {ComponentPropsWithRef, ReactNode, SelectHTMLAttributes} from "react"

type Kind = "default" | "secondary" | "destructive" | "primary" | "link"

const kinds: Record<Kind, string> = {
  default: "bg-foreground text-background",
  secondary: "bg-background text-foreground border border-border",
  primary: "bg-primary text-white dark:bg-brand-secondary dark:text-black",
  link: "text-primary dark:text-brand-secondary !px-0 !py-0.5",
  destructive: "bg-destructive text-white",
}

export function Button({kind = "default", className = "", ...rest}: ComponentPropsWithRef<"button"> & {kind?: Kind}) {
  return (
    <button
      {...rest}
      className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium transition-opacity hover:opacity-80 active:opacity-60 disabled:opacity-40 ${kinds[kind]} ${className}`}
    />
  )
}

export function GroupTitle({children, action}: {children: ReactNode; action?: ReactNode}) {
  return (
    <div className="mb-1.5 flex min-h-5 items-center justify-between gap-2 px-1 text-[13px] font-medium text-muted">
      <h2>{children}</h2>
      {action}
    </div>
  )
}

export function Group({children}: {children: ReactNode}) {
  return <div className="divide-y divide-border/70 overflow-hidden rounded-2xl bg-surface">{children}</div>
}

export function Row({children, className = ""}: {children: ReactNode; className?: string}) {
  return <div className={`flex min-h-11 items-center gap-2.5 px-3 py-2.5 text-[13px] ${className}`}>{children}</div>
}

export function Disclosure({
  icon: Icon,
  title,
  detail,
  children,
}: {
  icon: LucideIcon
  title: string
  detail?: string
  children: ReactNode
}) {
  return (
    <details
      className="group scroll-my-3"
      onToggle={({currentTarget}) => {
        if (currentTarget.open) currentTarget.scrollIntoView({block: "nearest"})
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !e.currentTarget.open) return
        e.currentTarget.open = false
        e.currentTarget.querySelector("summary")?.focus()
      }}>
      <summary className="flex min-h-11 list-none items-center gap-2.5 px-3 py-2.5 text-[13px] outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-brand-secondary focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <Icon size={16} className="shrink-0" />
        <span className="shrink-0">{title}</span>
        <span className="ml-auto truncate text-[11px] text-muted">{detail}</span>
        <ChevronRight size={15} className="shrink-0 text-muted group-open:rotate-90" />
      </summary>
      <div className="divide-y divide-border/70 border-t border-border/70">{children}</div>
    </details>
  )
}

export function Select({children, ...props}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative inline-flex shrink-0 items-center">
      <select
        {...props}
        className="min-w-20 cursor-pointer appearance-none rounded-lg border border-border bg-background py-1.5 pr-10 pl-3 text-[12px] text-foreground outline-none focus-visible:border-brand-secondary">
        {children}
      </select>
      <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-3 text-muted" />
    </span>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? "bg-primary dark:bg-brand-secondary" : "bg-border"}`}>
      <span
        className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-background shadow transition-[left] ${checked ? "left-[18px]" : "left-[2px]"}`}
      />
    </button>
  )
}

export function Dot({tone}: {tone: "success" | "warning" | "primary" | "muted" | "destructive"}) {
  const tones = {
    success: "bg-success",
    warning: "bg-warning",
    primary: "bg-primary",
    muted: "bg-muted",
    destructive: "bg-destructive",
  }
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${tones[tone]}`} />
}
