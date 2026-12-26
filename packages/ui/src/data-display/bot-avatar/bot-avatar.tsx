import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { mountAvatar, type MountedAvatar } from "open-bot-avatar/dom"
import type { AvatarDefinition, AvatarMood as EngineMood, AvatarState as EngineState } from "open-bot-avatar"
import "./bot-avatar.css"

export const BOT_AVATAR_SHAPES = [
  "controller",
  "barbell",
  "mug",
  "lightbulb",
  "chat",
  "sprout",
  "watering-can",
  "antenna",
  "cat",
  "owl",
  "rocket",
  "crown",
  "ghost",
  "fox",
  "alien",
  "knight",
] as const

export type BotAvatarShape = (typeof BOT_AVATAR_SHAPES)[number]

export const BOT_AVATAR_MOODS = ["neutral", "happy", "curious", "cool", "hyped", "love", "sleepy"] as const

export type BotAvatarMood = (typeof BOT_AVATAR_MOODS)[number]

export type BotAvatarState = "idle" | "thinking" | "working" | "waiting" | "blocked" | "done"

interface AvatarGeometry {
  readonly path: string
  readonly eyes: { readonly x: number; readonly y: number; readonly spacing: number; readonly scale: number }
}

// Core silhouette styles adapted from DominikScholz/open-bot-avatar (MIT License) plus extended character shapes.
const SHAPES: Record<BotAvatarShape, AvatarGeometry> = {
  controller: {
    path: "M28 22C38 20 44 23 50 23C56 23 62 20 72 22C84 24 90 34 91 48C92 62 91 76 82 80C75 83 69 78 66 72C63 67 58 66 50 66C42 66 37 67 34 72C31 78 25 83 18 80C9 76 8 62 9 48C10 34 16 24 28 22Z",
    eyes: { x: 50, y: 43, spacing: 17, scale: 1.05 },
  },
  barbell: {
    path:
      "M12 41H12A4 4 0 0 1 16 45V55A4 4 0 0 1 12 59H12A4 4 0 0 1 8 55V45A4 4 0 0 1 12 41Z" +
      "M18 29H18A4 4 0 0 1 22 33V67A4 4 0 0 1 18 71H18A4 4 0 0 1 14 67V33A4 4 0 0 1 18 29Z" +
      "M26 17H26A5 5 0 0 1 31 22V78A5 5 0 0 1 26 83H26A5 5 0 0 1 21 78V22A5 5 0 0 1 26 17Z" +
      "M38 33H62A10 10 0 0 1 72 43V57A10 10 0 0 1 62 67H38A10 10 0 0 1 28 57V43A10 10 0 0 1 38 33Z" +
      "M74 17H74A5 5 0 0 1 79 22V78A5 5 0 0 1 74 83H74A5 5 0 0 1 69 78V22A5 5 0 0 1 74 17Z" +
      "M82 29H82A4 4 0 0 1 86 33V67A4 4 0 0 1 82 71H82A4 4 0 0 1 78 67V33A4 4 0 0 1 82 29Z" +
      "M88 41H88A4 4 0 0 1 92 45V55A4 4 0 0 1 88 59H88A4 4 0 0 1 84 55V45A4 4 0 0 1 88 41Z",
    eyes: { x: 50, y: 50, spacing: 15, scale: 1.02 },
  },
  mug: {
    path:
      "M22 20H62C67 20 70 23 70 28V72C70 80 64 86 56 86H28C20 86 14 80 14 72V28C14 23 17 20 22 20Z" +
      "M68 36C80 34 87 42 87 53C87 64 80 72 68 70Z" +
      "M69 45L69 61C75.5 62 79 58.5 79 53C79 47.5 76 44 69 45Z",
    eyes: { x: 42, y: 49, spacing: 16, scale: 1.1 },
  },
  lightbulb: {
    path:
      "M36 72V66C36 60 18 55 18 40A32 32 0 0 1 82 40C82 55 64 60 64 66V72Z" +
      "M36 68H64V77A4 4 0 0 1 60 81H40A4 4 0 0 1 36 77Z" +
      "M43 78H57V84A4 4 0 0 1 53 88H47A4 4 0 0 1 43 84Z",
    eyes: { x: 50, y: 40, spacing: 17, scale: 1.15 },
  },
  chat: {
    path: "M28 14H72C82 14 90 22 90 32V54C90 64 82 72 72 72H42L25 86C23.5 87.3 21.5 86 22.3 84L27 71.5C17 70 10 63 10 54V32C10 22 18 14 28 14Z",
    eyes: { x: 50, y: 43, spacing: 18, scale: 1.2 },
  },
  sprout: {
    path:
      "M49.5 19H50.5A3 3 0 0 1 53.5 22V46H46.5V22A3 3 0 0 1 49.5 19Z" +
      "M49 38C36 41 22.5 36 17.6 23.4A1.4 1.4 0 0 1 18.4 21.6C29 17.5 41.5 21.5 49 34Z" +
      "M51 30C57 14.5 72 8.5 82.6 11.8A1.4 1.4 0 0 1 83.5 13.4C80.5 27.5 66 35.5 51 34Z" +
      "M24 44H76A4 4 0 0 1 80 48V54A4 4 0 0 1 76 58H24A4 4 0 0 1 20 54V48A4 4 0 0 1 24 44Z" +
      "M24 56H76L71 84C70.4 87.5 68 90 64.5 90H35.5C32 90 29.6 87.5 29 84Z",
    eyes: { x: 50, y: 71, spacing: 16, scale: 1.02 },
  },
  "watering-can": {
    path:
      "M32 38H62C68 38 71 41 72 47L74 76C74.5 82 70 86 64 86H30C24 86 19.5 82 20 76L22 47C23 41 26 38 32 38Z" +
      "M23 63C14 63 8.5 57 8.5 48C8.5 37 13 30.5 19 30.5C25 30.5 28.5 34 30 39.5L26 52Z" +
      "M23.5 42C22 38 20 36 17.5 36C15 36 14 41 14 48C14 54 16 57.5 22 58L23.5 47Z" +
      "M69 66C75 61 78 55 80 46.5L88 49.5C85 62 80 73 72 81Z" +
      "M78.7 43A7 4.5 25 0 1 91.3 49A7 4.5 25 0 1 78.7 43Z",
    eyes: { x: 47, y: 61, spacing: 16, scale: 1.1 },
  },
  antenna: {
    path:
      "M33 10A5 5 0 1 1 33 20A5 5 0 1 1 33 10Z" +
      "M67 10A5 5 0 1 1 67 20A5 5 0 1 1 67 10Z" +
      "M31.5 18H34.5V31H31.5Z" +
      "M65.5 18H68.5V31H65.5Z" +
      "M25 29H75A14 14 0 0 1 89 43V69A14 14 0 0 1 75 83H25A14 14 0 0 1 11 69V43A14 14 0 0 1 25 29Z" +
      "M11 48H15V64H11A3 3 0 0 1 8 61V51A3 3 0 0 1 11 48Z" +
      "M85 48H89A3 3 0 0 1 92 51V61A3 3 0 0 1 89 64H85Z",
    eyes: { x: 50, y: 55, spacing: 19, scale: 1.08 },
  },
  cat: {
    path:
      "M19 14C25 14 34 22 39 29H61C66 22 75 14 81 14C86 14 88 26 85 39C89 46 90 54 88 63C85 78 70 86 50 86C30 86 15 78 12 63C10 54 11 46 15 39C12 26 14 14 19 14Z",
    eyes: { x: 50, y: 55, spacing: 19, scale: 1.08 },
  },
  owl: {
    path:
      "M20 14C29 14 37 20 42 26H58C63 20 71 14 80 14C83 22 83 31 80 39C85 47 86 59 81 71C76 82 65 88 50 88C35 88 24 82 19 71C14 59 15 47 20 39C17 31 17 22 20 14Z",
    eyes: { x: 50, y: 49, spacing: 19, scale: 1.15 },
  },
  rocket: {
    path:
      "M50 8C64 20 72 38 72 58V73H28V58C28 38 36 20 50 8Z" +
      "M28 53L12 72C10 75 12 79 16 78L29 73Z" +
      "M72 53L88 72C90 75 88 79 84 78L71 73Z" +
      "M37 73H63L59 84A4 4 0 0 1 55 86H45A4 4 0 0 1 41 84Z",
    eyes: { x: 50, y: 47, spacing: 15, scale: 1.02 },
  },
  crown: {
    path:
      "M17 18L35 33L50 13L65 33L83 18L79 44H21Z" +
      "M21 42H79A10 10 0 0 1 89 52V67A18 18 0 0 1 71 85H29A18 18 0 0 1 11 67V52A10 10 0 0 1 21 42Z",
    eyes: { x: 50, y: 63, spacing: 18, scale: 1.06 },
  },
  ghost: {
    path:
      "M50 11C72 11 86 26 86 48V82C86 86 81 88 77 84C73 80 68 80 64 84C60 88 55 88 50 83C45 88 40 88 36 84C32 80 27 80 23 84C19 88 14 86 14 82V48C14 26 28 11 50 11Z",
    eyes: { x: 50, y: 46, spacing: 18, scale: 1.12 },
  },
  fox: {
    path:
      "M15 11C24 12 34 21 40 31H60C66 21 76 12 85 11C89 19 87 34 81 45L88 56C89 61 86 67 80 71L56 86C52 88 48 88 44 86L20 71C14 67 11 61 12 56L19 45C13 34 11 19 15 11Z",
    eyes: { x: 50, y: 55, spacing: 18, scale: 1.05 },
  },
  alien: {
    path:
      "M50 8A5 5 0 1 1 50 18A5 5 0 1 1 50 8Z" +
      "M48 16H52V25H48Z" +
      "M50 22C74 22 89 35 88 53C87 72 68 87 50 87C32 87 13 72 12 53C11 35 26 22 50 22Z",
    eyes: { x: 50, y: 54, spacing: 19, scale: 1.12 },
  },
  knight: {
    path:
      "M43 10H57C61 10 64 14 62 24H38C36 14 39 10 43 10Z" +
      "M23 23H77A12 12 0 0 1 89 35V62C89 75 72 87 50 88C28 87 11 75 11 62V35A12 12 0 0 1 23 23Z",
    eyes: { x: 50, y: 52, spacing: 17, scale: 1.02 },
  },
}

const VALID_MOOD_SET = new Set<string>(BOT_AVATAR_MOODS)

export function botAvatarShapeFor(seed: string | undefined, preferred?: string): BotAvatarShape {
  if (preferred && preferred in SHAPES) return preferred as BotAvatarShape
  const text = (seed ?? "bot").trim() || "bot"
  let hash = 0
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0
  }
  return BOT_AVATAR_SHAPES[Math.abs(hash) % BOT_AVATAR_SHAPES.length] ?? "lightbulb"
}

export function botAvatarMoodFor(preferred?: string): BotAvatarMood {
  if (preferred && VALID_MOOD_SET.has(preferred)) return preferred as BotAvatarMood
  return "neutral"
}

function toEngineMood(mood: BotAvatarMood): EngineMood {
  if (mood === "happy" || mood === "hyped" || mood === "love") return "happy"
  return "neutral"
}

function canUseLiveEngine(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false
  if (typeof ResizeObserver === "undefined" || typeof requestAnimationFrame === "undefined") return false
  if ("happyDOM" in window) return false
  return typeof CanvasRenderingContext2D !== "undefined"
}

function heartPath(cx: number, cy: number, r: number): string {
  const top = cy - r * 0.25
  const bot = cy + r * 0.92
  return [
    `M ${cx} ${bot}`,
    `C ${cx - r * 1.15} ${cy + r * 0.25}, ${cx - r * 1.15} ${top - r * 0.65}, ${cx - r * 0.45} ${top - r * 0.65}`,
    `C ${cx - r * 0.12} ${top - r * 0.65}, ${cx} ${top - r * 0.25}, ${cx} ${top - r * 0.18}`,
    `C ${cx} ${top - r * 0.25}, ${cx + r * 0.12} ${top - r * 0.65}, ${cx + r * 0.45} ${top - r * 0.65}`,
    `C ${cx + r * 1.15} ${top - r * 0.65}, ${cx + r * 1.15} ${cy + r * 0.25}, ${cx} ${bot} Z`,
  ].join(" ")
}

function starPath(cx: number, cy: number, r: number): string {
  const inner = r * 0.36
  return [
    `M ${cx} ${cy - r}`,
    `L ${cx + inner} ${cy - inner}`,
    `L ${cx + r} ${cy}`,
    `L ${cx + inner} ${cy + inner}`,
    `L ${cx} ${cy + r}`,
    `L ${cx - inner} ${cy + inner}`,
    `L ${cx - r} ${cy}`,
    `L ${cx - inner} ${cy - inner} Z`,
  ].join(" ")
}

export function BotAvatar(props: {
  readonly name: string
  readonly shape?: BotAvatarShape
  readonly mood?: BotAvatarMood
  readonly color?: string
  readonly state?: BotAvatarState
  readonly size?: number
  readonly animated?: boolean
  readonly interactive?: boolean
  readonly chief?: boolean
  readonly class?: string
}) {
  const crownGradientId = `bot-chief-crown-grad-${createUniqueId()}`
  const color = () => props.color?.trim() || "#7c3aed"
  const shapeKey = createMemo(() => botAvatarShapeFor(props.name, props.shape))
  const geometry = createMemo(() => SHAPES[shapeKey()])
  const mood = () => botAvatarMoodFor(props.mood)
  const dim = () => props.size ?? 42
  const animated = () => props.animated ?? true
  const state = (): EngineState => props.state ?? "idle"
  const [hovered, setHovered] = createSignal(false)
  const liveEngine = () => animated() && (state() !== "idle" || hovered())
  const eyeW = () => 4.4 * geometry().eyes.scale
  const eyeH = () => 10.6 * geometry().eyes.scale
  const leftX = () => geometry().eyes.x - geometry().eyes.spacing / 2
  const rightX = () => geometry().eyes.x + geometry().eyes.spacing / 2
  const eyeY = () => geometry().eyes.y
  const midX = () => geometry().eyes.x

  const useDoneFace = () => state() === "done"

  const definition = createMemo<AvatarDefinition>(() => ({
    version: 1,
    id: shapeKey(),
    name: props.name || shapeKey(),
    body: { path: geometry().path },
    eyes: { ...geometry().eyes },
  }))

  let engineHost: HTMLSpanElement | undefined
  let mountedEngine: MountedAvatar | undefined
  const [engineReady, setEngineReady] = createSignal(false)

  onMount(() => {
    if (!canUseLiveEngine() || !engineHost) return
    mountedEngine = mountAvatar(engineHost, {
      definition: definition(),
      color: color(),
      state: state(),
      mood: toEngineMood(mood()),
      followPointer: liveEngine(),
      depth: 6,
      still: !liveEngine(),
      label: "",
    })
    setEngineReady(true)
  })

  createEffect(() => {
    if (!mountedEngine) return
    mountedEngine.update({
      definition: definition(),
      color: color(),
      state: state(),
      mood: toEngineMood(mood()),
      followPointer: liveEngine(),
      depth: 6,
      still: !liveEngine(),
      label: "",
    })
  })

  onCleanup(() => {
    mountedEngine?.destroy()
    mountedEngine = undefined
  })

  return (
    <span
      data-component="bot-avatar"
      data-state={state()}
      data-mood={mood()}
      data-animated={animated() ? "true" : "false"}
      data-interactive={props.interactive ? "true" : undefined}
      data-chief={props.chief ? "true" : undefined}
      data-engine={engineReady() ? "open-bot-avatar" : "svg"}
      class={props.class}
      style={{
        width: `${dim()}px`,
        height: `${dim()}px`,
        "--bot-color": color(),
      }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      role="img"
      aria-label={props.chief ? `${props.name} (Chief)` : props.name}
    >
      <Show when={props.chief}>
        <svg class="bot-avatar-crown" viewBox="0 0 24 16" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id={crownGradientId} x1="2" y1="2" x2="22" y2="15" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#fde047" />
              <stop offset="55%" stop-color="#f59e0b" />
              <stop offset="100%" stop-color="#d97706" />
            </linearGradient>
          </defs>
          <path
            d="M3 13L1.5 4.5L7.5 8.5L12 2L16.5 8.5L22.5 4.5L21 13H3Z"
            fill={`url(#${crownGradientId})`}
            stroke="#78350f"
            stroke-width="1.35"
            stroke-linejoin="round"
          />
          <rect x="3" y="12.2" width="18" height="2.4" rx="1.1" fill="#f59e0b" stroke="#78350f" stroke-width="1.1" />
          <circle cx="1.5" cy="3.8" r="1.3" fill="#fef08a" />
          <circle cx="12" cy="1.7" r="1.5" fill="#fef08a" />
          <circle cx="22.5" cy="3.8" r="1.3" fill="#fef08a" />
        </svg>
      </Show>

      <span ref={engineHost} class="bot-avatar-engine-host" aria-hidden="true" />

      <Show when={engineReady() && state() !== "thinking" && state() !== "blocked"}>
        <Show when={mood() === "hyped"}>
          <span class="bot-avatar-mood-badge" aria-hidden="true">✨</span>
        </Show>
        <Show when={mood() === "love"}>
          <span class="bot-avatar-mood-badge" aria-hidden="true">♥</span>
        </Show>
        <Show when={mood() === "sleepy"}>
          <span class="bot-avatar-mood-badge bot-avatar-zzz" aria-hidden="true">z</span>
        </Show>
        <Show when={mood() === "curious"}>
          <span class="bot-avatar-mood-badge" aria-hidden="true">?</span>
        </Show>
        <Show when={mood() === "cool"}>
          <span class="bot-avatar-mood-badge" aria-hidden="true">★</span>
        </Show>
      </Show>

      <Show when={!engineReady()}>
        <svg class="bot-avatar-fallback-svg" viewBox="0 0 100 100" fill="none">
          <Switch
            fallback={
              <g class="bot-avatar-figure">
                <path d={geometry().path} fill={color()} fill-rule="evenodd" />
                <g class="bot-avatar-eyes" style={{ "transform-origin": `${midX()}px ${eyeY()}px` }}>
                  <Show
                    when={!useDoneFace()}
                    fallback={
                      <>
                        <path
                          d={`M ${leftX() - eyeW() * 0.85} ${eyeY()} Q ${leftX()} ${eyeY() - eyeH() * 0.58} ${leftX() + eyeW() * 0.85} ${eyeY()}`}
                          stroke="#151515"
                          stroke-width="3.2"
                          stroke-linecap="round"
                        />
                        <path
                          d={`M ${rightX() - eyeW() * 0.85} ${eyeY()} Q ${rightX()} ${eyeY() - eyeH() * 0.58} ${rightX() + eyeW() * 0.85} ${eyeY()}`}
                          stroke="#151515"
                          stroke-width="3.2"
                          stroke-linecap="round"
                        />
                        <path
                          d={`M ${leftX()} ${eyeY() + eyeH() * 0.65} Q ${midX()} ${eyeY() + eyeH() * 1.15} ${rightX()} ${eyeY() + eyeH() * 0.65}`}
                          stroke="#151515"
                          stroke-width="3"
                          stroke-linecap="round"
                        />
                      </>
                    }
                  >
                    <Switch
                      fallback={
                        <>
                          <rect
                            x={leftX() - eyeW() / 2}
                            y={eyeY() - eyeH() / 2}
                            width={eyeW()}
                            height={state() === "waiting" ? eyeH() * 0.45 : eyeH()}
                            rx={eyeW() / 2}
                            fill="#151515"
                          />
                          <rect
                            x={rightX() - eyeW() / 2}
                            y={eyeY() - eyeH() / 2}
                            width={eyeW()}
                            height={state() === "waiting" ? eyeH() * 0.45 : eyeH()}
                            rx={eyeW() / 2}
                            fill="#151515"
                          />
                          <Show when={state() !== "waiting"}>
                            <circle cx={leftX() - 0.6} cy={eyeY() - eyeH() * 0.22} r={1.25} fill="#ffffff" opacity="0.85" />
                            <circle cx={rightX() - 0.6} cy={eyeY() - eyeH() * 0.22} r={1.25} fill="#ffffff" opacity="0.85" />
                          </Show>
                          <Show when={state() === "working"}>
                            <path
                              d={`M ${leftX()} ${eyeY() + eyeH() * 0.72} Q ${midX()} ${eyeY() + eyeH() * 1.12} ${rightX()} ${eyeY() + eyeH() * 0.72}`}
                              stroke="#151515"
                              stroke-width="2.6"
                              stroke-linecap="round"
                            />
                          </Show>
                        </>
                      }
                    >
                      <Match when={mood() === "happy"}>
                        <path
                          d={`M ${leftX() - eyeW() * 0.9} ${eyeY() + 1} Q ${leftX()} ${eyeY() - eyeH() * 0.56} ${leftX() + eyeW() * 0.9} ${eyeY() + 1}`}
                          stroke="#151515"
                          stroke-width="3.2"
                          stroke-linecap="round"
                        />
                        <path
                          d={`M ${rightX() - eyeW() * 0.9} ${eyeY() + 1} Q ${rightX()} ${eyeY() - eyeH() * 0.56} ${rightX() + eyeW() * 0.9} ${eyeY() + 1}`}
                          stroke="#151515"
                          stroke-width="3.2"
                          stroke-linecap="round"
                        />
                        <path
                          d={`M ${leftX() - 1} ${eyeY() + eyeH() * 0.58} Q ${midX()} ${eyeY() + eyeH() * 1.2} ${rightX() + 1} ${eyeY() + eyeH() * 0.58}`}
                          stroke="#151515"
                          stroke-width="2.8"
                          stroke-linecap="round"
                        />
                      </Match>

                      <Match when={mood() === "curious"}>
                        <circle cx={leftX()} cy={eyeY() - 0.8} r={eyeW() * 0.72} fill="#151515" />
                        <circle cx={leftX() - 0.8} cy={eyeY() - 2} r={1.3} fill="#ffffff" opacity="0.9" />
                        <rect
                          x={rightX() - eyeW() * 0.65}
                          y={eyeY() - eyeH() * 0.12}
                          width={eyeW() * 1.3}
                          height={3}
                          rx={1.5}
                          fill="#151515"
                        />
                        <path
                          d={`M ${leftX() - eyeW()} ${eyeY() - eyeH() * 0.72} Q ${leftX()} ${eyeY() - eyeH() * 0.95} ${leftX() + eyeW()} ${eyeY() - eyeH() * 0.66}`}
                          stroke="#151515"
                          stroke-width="2"
                          stroke-linecap="round"
                        />
                        <circle cx={midX() + 2} cy={eyeY() + eyeH() * 0.85} r={2} fill="#151515" />
                      </Match>

                      <Match when={mood() === "cool"}>
                        <rect
                          x={leftX() - eyeW() * 1.25}
                          y={eyeY() - eyeH() * 0.38}
                          width={eyeW() * 2.4}
                          height={eyeH() * 0.74}
                          rx={2.5}
                          fill="#111115"
                        />
                        <rect
                          x={rightX() - eyeW() * 1.15}
                          y={eyeY() - eyeH() * 0.38}
                          width={eyeW() * 2.4}
                          height={eyeH() * 0.74}
                          rx={2.5}
                          fill="#111115"
                        />
                        <rect
                          x={leftX() + eyeW() * 0.9}
                          y={eyeY() - eyeH() * 0.22}
                          width={geometry().eyes.spacing - eyeW() * 1.8}
                          height={2.4}
                          rx={1.2}
                          fill="#111115"
                        />
                        <line
                          x1={leftX() - eyeW() * 0.6}
                          y1={eyeY() - eyeH() * 0.22}
                          x2={leftX() + eyeW() * 0.35}
                          y2={eyeY() + eyeH() * 0.14}
                          stroke="#ffffff"
                          stroke-width="1.5"
                          stroke-linecap="round"
                          opacity="0.7"
                        />
                        <path
                          d={`M ${midX() - 4} ${eyeY() + eyeH() * 0.82} Q ${midX() + 2} ${eyeY() + eyeH() * 0.98} ${midX() + 6.5} ${eyeY() + eyeH() * 0.68}`}
                          stroke="#151515"
                          stroke-width="2.4"
                          stroke-linecap="round"
                        />
                      </Match>

                      <Match when={mood() === "hyped"}>
                        <path d={starPath(leftX(), eyeY(), eyeW() * 1.25)} fill="#151515" />
                        <path d={starPath(rightX(), eyeY(), eyeW() * 1.25)} fill="#151515" />
                        <path
                          d={`M ${leftX() - 1.5} ${eyeY() + eyeH() * 0.62} Q ${midX()} ${eyeY() + eyeH() * 1.3} ${rightX() + 1.5} ${eyeY() + eyeH() * 0.62} Z`}
                          fill="#151515"
                        />
                      </Match>

                      <Match when={mood() === "love"}>
                        <path d={heartPath(leftX(), eyeY(), eyeW() * 0.95)} fill="#151515" />
                        <path d={heartPath(rightX(), eyeY(), eyeW() * 0.95)} fill="#151515" />
                        <ellipse
                          cx={leftX() - eyeW() * 0.95}
                          cy={eyeY() + eyeH() * 0.52}
                          rx={3.1}
                          ry={1.9}
                          fill="#151515"
                          opacity="0.28"
                        />
                        <ellipse
                          cx={rightX() + eyeW() * 0.95}
                          cy={eyeY() + eyeH() * 0.52}
                          rx={3.1}
                          ry={1.9}
                          fill="#151515"
                          opacity="0.28"
                        />
                        <path
                          d={`M ${midX() - 4} ${eyeY() + eyeH() * 0.72} Q ${midX()} ${eyeY() + eyeH() * 1.05} ${midX() + 4} ${eyeY() + eyeH() * 0.72}`}
                          stroke="#151515"
                          stroke-width="2.4"
                          stroke-linecap="round"
                        />
                      </Match>

                      <Match when={mood() === "sleepy"}>
                        <path
                          d={`M ${leftX() - eyeW() * 0.9} ${eyeY()} Q ${leftX()} ${eyeY() + eyeH() * 0.38} ${leftX() + eyeW() * 0.9} ${eyeY()}`}
                          stroke="#151515"
                          stroke-width="3"
                          stroke-linecap="round"
                        />
                        <path
                          d={`M ${rightX() - eyeW() * 0.9} ${eyeY()} Q ${rightX()} ${eyeY() + eyeH() * 0.38} ${rightX() + eyeW() * 0.9} ${eyeY()}`}
                          stroke="#151515"
                          stroke-width="3"
                          stroke-linecap="round"
                        />
                        <circle cx={midX()} cy={eyeY() + eyeH() * 0.8} r={1.8} fill="#151515" opacity="0.75" />
                      </Match>
                    </Switch>
                  </Show>
                </g>
                <Show when={mood() === "hyped"}>
                  <circle class="bot-avatar-spark" cx={midX() + 26} cy={eyeY() - 20} r="3" fill={color()} />
                  <circle class="bot-avatar-spark bot-avatar-spark-delay" cx={midX() - 27} cy={eyeY() - 18} r="2.2" fill={color()} />
                </Show>
                <Show when={mood() === "sleepy"}>
                  <text
                    class="bot-avatar-zzz"
                    x={midX() + 22}
                    y={eyeY() - 16}
                    fill={color()}
                    font-size="12"
                    font-weight="700"
                  >
                    z
                  </text>
                </Show>
              </g>
            }
          >
            <Match when={state() === "thinking"}>
              <circle class="bot-avatar-dot" cx="28" cy="50" r="8.5" fill={color()} />
              <circle class="bot-avatar-dot bot-avatar-dot-2" cx="50" cy="50" r="8.5" fill={color()} opacity="0.72" />
              <circle class="bot-avatar-dot bot-avatar-dot-3" cx="72" cy="50" r="8.5" fill={color()} opacity="0.45" />
            </Match>
            <Match when={state() === "blocked"}>
              <rect x="44" y="16" width="12" height="44" rx="6" fill={color()} />
              <circle cx="50" cy="76" r="7" fill={color()} />
            </Match>
          </Switch>
        </svg>
      </Show>
    </span>
  )
}
