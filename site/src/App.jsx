import {useEffect, useRef, useState} from "react"

import {APP_STORE, LATEST, PLAY_STORE, REPO, detectPlatform, fallbackLinks, latestRelease} from "./downloads.js"

const PLATFORM_NAMES = {mac: "macOS", windows: "Windows", linux: "Linux"}

export const lede =
  "Use your phone, another computer or a browser to access your Mac, Windows PC or Linux desktop. Free and open source, with no account required."

export const phoneNote = "Requires iOS 17 or later"

export const androidNote = "Requires Android 9 or later"

export const steps = [
  {
    title: "Open Tetramote on your computer",
    body: "Install the desktop app and click its icon in the menu bar on Mac or the system tray on Windows and Linux. Choose “Pair a device” to show the QR code.",
  },
  {
    title: "Scan the code with your phone",
    body: "Tap “Pair device” in the phone app, then “Scan the code”. You can also click “Copy pairing link” on the computer and paste the link into the app.",
  },
  {
    title: "Tap to reconnect",
    body: "Next time, tap the computer in Connections. To share your saved list across phones, computers and browsers, sign in with the same account key.",
  },
]

export const sharing = [
  {
    title: "Pick a window or a screen",
    body: "Choose “Create guest link” in the desktop menu, then select a preview. Share just a presentation, for example, while keeping the rest of your desktop private.",
    image: "choose",
    alt: "The window picker with an Alpine Trails presentation selected alongside Finder, Terminal and Safari.",
  },
  {
    title: "Set access for each link",
    body: "Guests start in view-only mode with sound off. Set the stream quality and expiration, choose whether to allow control or require approval, then click “Create and copy link”.",
    image: "share",
    alt: "Share settings for the presentation with approval required, a one-hour expiration and a 1080p stream at 30 FPS.",
  },
]

export const phoneFeatures = [
  {
    title: "A keyboard that doubles as a trackpad",
    body: "Tap to type or slide across the keys to move the pointer. Drag from the left mouse button to move a window. Hold an arrow key to keep moving, or tap fn for function keys.",
  },
  {
    title: "Switch apps and fit windows on a Mac",
    body: "Tap an app icon below the screen to switch apps. Open Actions to see all windows or cycle through them. Choose “Fit window” to resize a window for your phone. It returns to its original size when you disconnect.",
  },
  {
    title: "Send files and photos both ways",
    body: "Send a document, pick a photo or take one with your camera. Files arrive in Downloads/Tetramote on your computer. Choose “Get file” to save or share a file on your phone.",
  },
]

export const features = [
  {
    title: "Trackpad or direct touch",
    body: "Tap with two fingers to right-click or slide them to scroll. Switch to direct touch to tap the computer screen itself. Pinch to zoom in.",
  },
  {
    title: "Clipboard and shortcuts",
    body: "Copy text between devices in either direction. The Actions menu also lets you cut, paste and undo. On a Mac, take a screenshot, adjust playback and volume, or lock the screen.",
  },
  {
    title: "Screen and sound",
    body: "Pick a monitor, listen to system audio and adjust the resolution or frame rate. In full screen, the controls fade away. Tap with three fingers to bring them back.",
  },
  {
    title: "From another computer",
    body: "Connect to a saved computer from the same menu you use to share yours. Set keyboard and streaming preferences under Viewer. On macOS, the viewer also supports native full screen.",
  },
  {
    title: "From a browser",
    body: "Open a pairing link in a tab, or scan the code at remote.tetramote.com. Use your mouse, keyboard or touchscreen. Both the browser and desktop viewers let you switch Mac apps.",
  },
  {
    title: "Practice before you pair",
    body: "Choose “Try the keyboard and trackpad” in the phone app. Type a note, drag a window, scroll and switch apps on a practice desktop that runs entirely on your phone.",
  },
]

export const duo = {
  title: "Optimized for the iPhone Duo",
  body: "Half open, the Duo works like a laptop. Your desktop sits above the fold and the keyboard doubles as a trackpad below it. Fold it shut to keep working on the cover screen.",
}

export const downloads = [
  {
    id: "mac",
    name: "macOS",
    details: "Requires the Screen Recording and Accessibility permissions",
    files: [{key: "mac", label: "Download .dmg"}],
  },
  {
    id: "windows",
    name: "Windows",
    details: "Requires Windows 10 or later",
    files: [{key: "windows", label: "Download installer"}],
  },
  {
    id: "linux",
    name: "Linux",
    details:
      "Requires GNOME or KDE Plasma with PipeWire, on Wayland or X11, and Ubuntu 24.04, Debian 13, Fedora 40 or later",
    files: [
      {key: "appimage", label: "AppImage"},
      {key: "deb", label: ".deb"},
    ],
  },
]

export const faq = [
  {
    q: "Does it cost anything?",
    a: "No. Tetramote is free, and its code is open source under the MIT license.",
  },
  {
    q: "Do I need an account?",
    a: "No. Pair directly with a code or link. If you want to sync saved computers, create an account key under Account & sync in the desktop menu. Keep it private. Anyone with the key can reach your computers.",
  },
  {
    q: "Does it work away from home?",
    a: "Yes. Your phone reaches the computer over the internet, directly when the networks allow it and through an encrypted relay when they don't. Leave the computer on with Tetramote running. During a session, Tetramote asks it to stay awake, but closing a laptop lid can still put it to sleep.",
  },
  {
    q: "Does my screen pass through your servers?",
    a: "No. Your devices encrypt the session end to end. A relay can forward the connection but can’t see the screen, hear the audio or read your files. You can choose your own relay in Network preferences.",
  },
  {
    q: "Where are Actions and file transfers?",
    a: "Tap the wand below the screen or in the toolbar. If you see the keyboard instead, turn your phone sideways or turn off Keyboard trackpad in Settings. A paired phone can transfer one file at a time, up to 2 GiB. Browser guests can’t transfer files.",
  },
  {
    q: "What can guests do?",
    a: "Guests can watch together in a browser or the app without pairing. Guest links don’t allow file transfers or clipboard sharing. If you allow control, guests share a pointer and keyboard. Window control targets the selected window. Screen control gives access to the whole computer, even when you share only one monitor.",
  },
  {
    q: "How do I revoke access?",
    a: "In the desktop menu, choose “Disconnect” beside a guest or “Stop” to end the link for everyone. All guest links end when Tetramote quits. For your own devices, use “Who has access” to remove a pairing and “Pair a device” → “New link” to replace the pairing link.",
  },
  {
    q: "Where do I get the phone app?",
    a: "Get it on the App Store for iPhone (iOS 17 or later) or on Google Play for Android (Android 9 or later).",
  },
  {
    q: "Can I use it without installing anything?",
    a: "The computer you share needs the desktop app. The device you control it from needs nothing installed. Open the computer's link in Chrome, Edge, Safari or Firefox and the screen opens in that tab. Browsers can't connect directly, so they always go through an encrypted relay.",
  },
  {
    q: "Will an automatic update interrupt my session?",
    a: "The desktop app checks for active sessions before it installs an automatic update and again before it restarts. You can change this setting under “Startup & updates”. The phone app can download fixes in the background and apply them the next time you open it.",
  },
  {
    q: "Which Linux desktops work?",
    a: "GNOME and KDE Plasma, on Wayland or X11. Tetramote shares the screen and takes input through the desktop portal, and wlroots compositors such as Sway don't offer remote input there yet.",
  },
]

function Mark({size = 28}) {
  return (
    <svg width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true">
      <rect width="1024" height="1024" rx="230" fill="#004dfc" />
      <path
        fill="#fff"
        fillRule="evenodd"
        d="M292 282H732A60 60 0 0 1 792 342V602A60 60 0 0 1 732 662H292A60 60 0 0 1 232 602V342A60 60 0 0 1 292 282ZM292 326A16 16 0 0 0 276 342V602A16 16 0 0 0 292 618H732A16 16 0 0 0 748 602V342A16 16 0 0 0 732 326Z"
      />
      <rect x="437" y="702" width="150" height="44" rx="22" fill="#fff" />
      <path d="M461 352 613 493H549L580 563 546 578 513 507 461 553Z" fill="#fff" />
    </svg>
  )
}

function Arrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8h9.5M8.5 3.5 13 8l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

function useRelease() {
  const [release, setRelease] = useState({version: null, links: fallbackLinks})
  const [platform, setPlatform] = useState(null)
  useEffect(() => {
    setPlatform(detectPlatform(navigator.userAgent))
    let live = true
    latestRelease().then((latest) => {
      if (live && latest) setRelease(latest)
    })
    return () => {
      live = false
    }
  }, [])
  return {...release, platform}
}

const wrap = "mx-auto w-full max-w-[1120px] px-6"
const section = `${wrap} pt-24 pb-8 max-sm:pt-18`
const h2 = "text-[clamp(32px,4.2vw,46px)] leading-[1.08] tracking-[-0.03em]"
const h3 = "text-xl leading-snug tracking-[-0.01em]"
const buttonBase =
  "inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[15px] font-semibold no-underline transition-opacity hover:opacity-85 motion-reduce:transition-none forced-colors:border forced-colors:border-[CanvasText]"
const buttonPrimary = `${buttonBase} bg-button text-button-text`
const buttonSecondary = `${buttonBase} border border-border bg-surface text-foreground dark:border-0`
const buttonOnSurface = `${buttonBase} border border-border bg-background text-foreground dark:border-0`
const actions = "flex flex-wrap gap-3 max-sm:*:flex-auto"
const group = "flex flex-col gap-1"
const navLink = "px-3 py-2.5 text-[15px] text-muted no-underline hover:text-foreground hover:opacity-100"
const groupItem =
  "rounded-[4px] bg-surface first:rounded-t-2xl last:rounded-b-2xl forced-colors:border forced-colors:border-[CanvasText]"

function Header() {
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-background">
      <div className={`${wrap} flex h-16 items-center gap-8 max-sm:gap-1 max-[370px]:px-3`}>
        <a
          className="inline-flex items-center gap-2.5 text-lg font-semibold tracking-[-0.01em] text-foreground no-underline hover:opacity-100"
          href="/"
          aria-label="Tetramote home">
          <Mark />
          <span>Tetramote</span>
        </a>
        <nav aria-label="Sections" className="ml-auto flex gap-1">
          {[
            ["#pairing", "How it works"],
            ["#guests", "Guest links"],
            ["#features", "Features"],
            ["/privacy", "Privacy"],
            ["#faq", "FAQ"],
            [REPO, "GitHub"],
          ].map(([href, label]) => (
            <a key={href} href={href} className={`${navLink} max-lg:hidden`}>
              {label}
            </a>
          ))}
          <a href="https://remote.tetramote.com" className={`${navLink} max-[370px]:px-1`}>
            Remote
          </a>
        </nav>
        <a className={`${buttonPrimary} min-h-[38px] px-4 text-sm max-[370px]:px-3`} href="#download">
          Download
        </a>
      </div>
    </header>
  )
}

function Hero({links, platform}) {
  const current = platform ?? "mac"
  const primary = {
    mac: {href: links.mac, label: "Download for macOS"},
    windows: {href: links.windows, label: "Download for Windows"},
    linux: {href: "#download", label: "Download for Linux"},
    phone: {href: APP_STORE, label: "App Store"},
  }[current]
  const others = Object.keys(PLATFORM_NAMES).filter((id) => id !== current)
  return (
    <section
      className={`${wrap} grid items-center gap-16 pt-22 pb-24 max-lg:gap-14 max-lg:pt-14 max-lg:pb-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]`}>
      <div>
        <h1 className="text-[clamp(44px,6.4vw,72px)] leading-[1.02] tracking-[-0.035em]">
          Control your computer from anywhere
        </h1>
        <p className="mt-7 max-w-[34em] text-[19px] text-muted max-sm:text-lg">{lede}</p>
        <div className={`${actions} mt-9`}>
          <a className={buttonPrimary} href={primary.href}>
            {primary.label}
          </a>
          {platform === "phone" ? (
            <a className={buttonSecondary} href={PLAY_STORE}>
              Google Play
            </a>
          ) : (
            <a className={buttonSecondary} href="#download">
              All downloads <Arrow />
            </a>
          )}
        </div>
        <p className="mt-5 text-sm text-muted">
          {platform === "phone" ? (
            <a href="#download">Download for macOS, Windows or Linux</a>
          ) : (
            <>
              Also for{" "}
              {others.map((id, i) => (
                <span key={id}>
                  {i > 0 ? " and " : ""}
                  <a href="#download">{PLATFORM_NAMES[id]}</a>
                </span>
              ))}
              {" · "}
              Phone apps for <a href={APP_STORE}>iPhone</a> and <a href={PLAY_STORE}>Android</a>
            </>
          )}
        </p>
      </div>
      <figure className="m-0 w-full max-w-[530px] justify-self-center">
        <img
          src="/screenshots/macbook.webp"
          width="1060"
          height="718"
          alt="A Mac desktop open in Chrome and on an iPhone, with apps and controls above a keyboard that doubles as a trackpad."
        />
      </figure>
    </section>
  )
}

function Pairing() {
  return (
    <section id="pairing" className={section} aria-labelledby="pairing-title">
      <h2 id="pairing-title" className={h2}>
        Pair once, then connect from anywhere
      </h2>
      <div className="mt-12 grid items-center gap-10 md:grid-cols-[1fr_0.85fr] lg:gap-20">
        <ol className="grid gap-8">
          {steps.map((step, i) => (
            <li key={step.title} className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2">
              <span className="row-span-2 grid size-8 place-items-center rounded-full bg-surface text-[15px] font-semibold text-link tabular-nums">
                {i + 1}
              </span>
              <h3 className={h3}>{step.title}</h3>
              <p className="text-muted">{step.body}</p>
            </li>
          ))}
        </ol>
        <figure className="flex justify-center rounded-3xl bg-surface p-8 max-sm:px-5">
          <img
            className="w-full max-w-[284px] rounded-2xl shadow-xl"
            src="/screenshots/menu.webp"
            width="720"
            height="1342"
            loading="lazy"
            alt="Tetramote’s Mac menu with saved computers, Copy pairing link, Create guest link and expandable preferences."
          />
        </figure>
      </div>
    </section>
  )
}

function GuestLinks() {
  return (
    <section id="guests" className={section} aria-labelledby="guests-title">
      <h2 id="guests-title" className={h2}>
        Share a window or screen with guests
      </h2>
      <div className="mt-12 grid gap-x-10 gap-y-12 md:grid-cols-2">
        {sharing.map((item) => (
          <article key={item.image} className="flex flex-col">
            <h3 className={h3}>{item.title}</h3>
            <p className="mt-2 mb-6 text-muted">{item.body}</p>
            <img
              className="mx-auto mt-auto w-full max-w-[520px] rounded-2xl shadow-lg ring-1 ring-border"
              src={`/screenshots/${item.image}.webp`}
              width="1040"
              height="1140"
              loading="lazy"
              alt={item.alt}
            />
          </article>
        ))}
      </div>
    </section>
  )
}

function KeyboardDemo() {
  const video = useRef(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => {
    const player = video.current
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const sync = () => {
      if (motion.matches) player.pause()
      else player.play().catch(() => {})
    }
    sync()
    motion.addEventListener("change", sync)
    return () => motion.removeEventListener("change", sync)
  }, [])

  return (
    <div className="relative self-start">
      <video
        ref={video}
        className="w-full aspect-[655/1363] object-fill"
        style={{mask: "url(/screenshots/iphone.webp) center / 100% 100% no-repeat"}}
        width="655"
        height="1363"
        muted
        loop
        playsInline
        poster="/screenshots/iphone.webp"
        src="/screenshots/keyboard.mp4"
        aria-label="Typing selects Notes on the Mac. Sliding across the same keys dims them and moves the desktop pointer."
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button
        type="button"
        className="group absolute inset-0 grid cursor-pointer place-items-center"
        aria-label={playing ? "Pause keyboard demo" : "Play keyboard demo"}
        onClick={() => (playing ? video.current.pause() : video.current.play().catch(() => {}))}>
        <svg
          className={`size-11 rounded-full bg-black/70 p-3 text-white ${playing ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" : ""}`}
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true">
          <path d={playing ? "M4 2h4v16H4zM12 2h4v16h-4z" : "M4 1l14 9-14 9z"} />
        </svg>
      </button>
    </div>
  )
}

function Features() {
  return (
    <section id="features" className={section} aria-labelledby="features-title">
      <h2 id="features-title" className={h2}>
        What it does
      </h2>
      <div className="mt-12 grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <figure className="grid w-full max-w-[500px] grid-cols-2 gap-4 justify-self-center">
          <KeyboardDemo />
          <img
            src="/screenshots/actions.webp"
            width="655"
            height="1363"
            loading="lazy"
            alt="The Actions menu with Fit window, clipboard, playback controls, Send file, Send photo, Take photo and Get file."
          />
        </figure>
        <div className="grid gap-8">
          {phoneFeatures.map((feature) => (
            <article key={feature.title}>
              <h3 className="text-2xl">{feature.title}</h3>
              <p className="mt-2 text-muted">{feature.body}</p>
            </article>
          ))}
        </div>
      </div>
      <div className="mt-16 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
        {features.map((feature) => (
          <article key={feature.title} className="border-t border-border pt-6">
            <h3 className={h3}>{feature.title}</h3>
            <p className="mt-2 text-muted">{feature.body}</p>
          </article>
        ))}
      </div>
      <div className="mt-18 grid items-center gap-12 rounded-3xl bg-surface p-12 max-lg:px-8 max-lg:py-10 max-sm:px-6 max-sm:py-8 lg:grid-cols-2 forced-colors:border forced-colors:border-[CanvasText]">
        <div className="max-w-[30em]">
          <h3 className="text-[clamp(26px,3vw,32px)] tracking-[-0.025em]">{duo.title}</h3>
          <p className="mt-2 text-lg text-muted">{duo.body}</p>
        </div>
        <figure className="m-0 w-full max-w-[405px] justify-self-center">
          <img
            src="/screenshots/duo.webp"
            width="810"
            height="804"
            loading="lazy"
            alt="Half-open and folded iPhone Duos showing a Mac desktop with the app switcher, mouse buttons and keyboard."
          />
        </figure>
      </div>
    </section>
  )
}

function Downloads({links, version}) {
  const row = `${groupItem} grid items-start gap-x-8 gap-y-2 p-6 lg:grid-cols-[170px_minmax(0,1fr)_auto]`
  const rowActions = `${actions} max-lg:mt-3 lg:justify-end`
  return (
    <section id="download" className={section} aria-labelledby="download-title">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <h2 id="download-title" className={h2}>
          Download
        </h2>
        <a className={buttonSecondary} href={LATEST}>
          {version ? `Release notes for ${version}` : "Release notes"} <Arrow />
        </a>
      </div>
      <ul className={`${group} mt-10`}>
        {downloads.map((platform) => (
          <li key={platform.id} className={row}>
            <h3 className={`${h3} pt-0.5`}>{platform.name}</h3>
            <p className="max-w-[36em] text-muted">{platform.details}</p>
            <div className={rowActions}>
              {platform.files.map((file, i) => (
                <a key={file.key} className={i === 0 ? buttonPrimary : buttonOnSurface} href={links[file.key]}>
                  {file.label}
                </a>
              ))}
            </div>
          </li>
        ))}
        <li className={row}>
          <h3 className={`${h3} pt-0.5`}>iPhone</h3>
          <p className="max-w-[36em] text-muted">{phoneNote}</p>
          <div className={rowActions}>
            <a href={APP_STORE} className="inline-block rounded-[10px]">
              <img
                src="/app-store-badge.png"
                width="135"
                height="40"
                alt="Download on the App Store"
                className="block h-10 w-auto"
              />
            </a>
          </div>
        </li>
        <li className={row}>
          <h3 className={`${h3} pt-0.5`}>Android</h3>
          <p className="max-w-[36em] text-muted">{androidNote}</p>
          <div className={rowActions}>
            <a href={PLAY_STORE} className="inline-block rounded-[10px]">
              <img
                src="/google-play-badge.png"
                width="134"
                height="40"
                alt="Get it on Google Play"
                className="block h-10 w-auto"
              />
            </a>
          </div>
        </li>
      </ul>
    </section>
  )
}

function Faq() {
  return (
    <section id="faq" className={`${section} max-w-[808px]`} aria-labelledby="faq-title">
      <h2 id="faq-title" className={h2}>
        Questions
      </h2>
      <div className={`${group} mt-10`}>
        {faq.map((item) => (
          <details key={item.q} className={`${groupItem} group`}>
            <summary className="flex min-h-15 cursor-pointer list-none items-center justify-between gap-6 px-5 py-4 text-lg font-semibold after:text-2xl after:leading-none after:font-normal after:text-muted after:content-['+'] group-open:after:content-['−'] [&::-webkit-details-marker]:hidden">
              {item.q}
            </summary>
            <p className="max-w-[40em] px-5 pb-5 text-muted">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}

function Footer() {
  return (
    <footer className="mt-28 border-t border-border">
      <div
        className={`${wrap} flex flex-wrap items-center justify-between gap-x-8 gap-y-4 pt-8 pb-12 text-sm text-muted`}>
        <p>© 2026 Tetramo, Inc.</p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-1">
          {[
            [REPO, "GitHub"],
            [`${REPO}/releases`, "Releases"],
            [`${REPO}/blob/main/PROTOCOL.md`, "Protocol"],
            [`${REPO}/blob/main/LICENSE`, "License"],
            ["/privacy", "Privacy policy"],
            ["https://tetramo.com", "Tetramo"],
          ].map(([href, label]) => (
            <a key={href} href={href} className="inline-block py-3 text-muted hover:text-foreground hover:opacity-100">
              {label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  )
}

export default function App() {
  const {links, platform, version} = useRelease()
  return (
    <>
      <a
        className="absolute -top-16 left-4 z-20 rounded-full bg-button px-4 py-2.5 font-semibold text-button-text no-underline focus:top-3"
        href="#main">
        Skip to content
      </a>
      <Header />
      <main id="main">
        <Hero links={links} platform={platform} />
        <Pairing />
        <GuestLinks />
        <Features />
        <Downloads links={links} version={version} />
        <Faq />
      </main>
      <Footer />
    </>
  )
}
