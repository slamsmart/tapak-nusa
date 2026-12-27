'use client'

import dynamic from 'next/dynamic'
import Script from 'next/script'
import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  SiteAdventure as Adventure,
  SiteCard as CultureCard,
  SiteContent,
  SiteProvince as Province,
  SiteQuestion as QuizQuestion,
} from '@/lib/content'
import { isPremiumActive, isProvinceUnlocked, premiumPlans, type PremiumPlan } from '@/lib/premium'
import { playQuizSound } from '@/lib/quiz-audio'
import Modal from './modal'
import type { DashboardTab } from './nusa-dashboard'

// The landing hero never renders the dashboard, so its code (the whole map UI,
// liquid-gooey and Leaflet's stylesheet) must not ride along in the first
// payload. Next splits it into its own chunk and fetches it on the first
// "Masuk/Mulai" tap; it also renders on the client only, which the map needs.
const NusaDashboard = dynamic(() => import('./nusa-dashboard'), { ssr: false })

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string
          theme: 'light'
          callback: (token: string) => void
          'expired-callback': () => void
          'error-callback': () => void
        },
      ) => string
      remove: (widgetId: string) => void
      reset: (widgetId: string) => void
    }
  }
}

type View = 'map' | 'collection' | 'profile'
type PublicPage = 'culture' | 'stories' | 'map'
type ProvinceState = Province & {
  status: 'done' | 'open'
  score: number | null
}

type DemoUser = {
  email: string
  name: string
  avatar?: string | null
  premiumUntil?: string | null
}

type SessionUserPayload = {
  email?: string
  name?: string
  avatar?: string | null
  premiumUntil?: string | null
}

/**
 * Server session snapshot used by the UI. Premium is never read from
 * localStorage: every render that matters takes it from this payload.
 */
function toDemoUser(user: SessionUserPayload | null | undefined): DemoUser | null {
  if (!user?.email || !user.name) return null
  return {
    email: user.email,
    name: user.name,
    avatar: user.avatar ?? null,
    premiumUntil: user.premiumUntil ?? null,
  }
}

type ClearedProvinces = Record<string, number>
type StreakState = { days: number; lastActive: string; best?: number }
type DailyState = { date: string; answers: number }

type SavedPlayer = {
  v?: number
  started?: boolean
  alias?: string
  xp?: number
  cleared?: ClearedProvinces
  streak?: StreakState
  daily?: DailyState
  /** Question ids answered correctly, per province. */
  solved?: Record<string, number[]>
  /** XP earned per `dayKey()`. */
  xpLog?: Record<string, number>
}

/**
 * Saves without a version were seeded with sample progress (80 XP, Aceh done,
 * a 4-day streak). Subtract that seed so only what the player earned remains.
 */
function withoutSampleProgress(data: SavedPlayer): SavedPlayer {
  if (data.v === 2) return data
  const cleared = { ...data.cleared }
  if (cleared.aceh === 5) delete cleared.aceh
  const { days = 0, lastActive = '' } = data.streak ?? {}
  const realDays = lastActive ? (days >= 4 ? days - 3 : days) : 0
  return {
    ...data,
    xp: Math.max(0, (data.xp ?? 80) - 80),
    cleared,
    streak: { days: realDays, lastActive, best: realDays },
    daily: data.daily?.date ? data.daily : undefined,
  }
}

const dailyTarget = 3

// Level thresholds double as the progress bar targets in the profile view.
const levelLadder = [
  { min: 0, title: 'Penjelajah' },
  { min: 60, title: 'Penjelajah' },
  { min: 250, title: 'Pujangga' },
  { min: 600, title: 'Penjaga Cerita' },
]

function levelFor(xp: number) {
  let index = 0
  for (let i = 0; i < levelLadder.length; i += 1) {
    if (xp >= levelLadder[i].min) index = i
  }
  const next = levelLadder[index + 1]
  return {
    level: index + 1,
    title: levelLadder[index].title,
    nextTitle: next?.title ?? null,
    nextAt: next?.min ?? null,
  }
}

const monthAbbr = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
]

function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

function dayKeyBefore(days: number) {
  const date = new Date()
  date.setDate(date.getDate() - days)
  return dayKey(date)
}

function currentWeekLabel(now = new Date()) {
  const start = new Date(now)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return `${start.getDate()} ${monthAbbr[start.getMonth()]}–${end.getDate()} ${monthAbbr[end.getMonth()]}`
}

const ranking = [
  ['1', 'LangitSenja', '1.240'],
  ['2', 'RimbaRaya', '1.185'],
  ['3', 'PuspaNusa', '1.070'],
  ['4', 'JejakPagi', '940'],
  ['5', 'KelanaKita', '875'],
]

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    compass: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m15.5 8.5-2 5-5 2 2-5Z" />
      </>
    ),
    map: (
      <>
        <path d="m3 6 5-2 8 3 5-2v14l-5 2-8-3-5 2Z" />
        <path d="M8 4v14m8-11v14" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5Z" />
        <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5Z" />
      </>
    ),
    rank: (
      <>
        <path d="M8 21V10h4v11M3 21v-6h4v6m10 0V4h4v17" />
        <path d="M2 21h20" />
      </>
    ),
    user: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 8 0 0 1 16 0" />
      </>
    ),
    flame: (
      <path d="M12 22c4 0 7-3 7-7 0-3-2-6-5-9 0 3-2 4-3 5 0-3-1-6-3-9 0 5-3 7-3 12 0 4 3 8 7 8Z" />
    ),
    star: <path d="m12 2 3 6 7 .9-5 4.8 1.3 6.8L12 17.3l-6.3 3.2L7 13.7 2 8.9 9 8Z" />,
    lock: (
      <>
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </>
    ),
    eye: (
      <>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    'eye-off': (
      <>
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
        <circle cx="12" cy="12" r="3" />
        <path d="m4 4 16 16" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    arrow: <path d="m9 18 6-6-6-6" />,
    back: <path d="m15 18-6-6 6-6" />,
    trophy: (
      <>
        <path d="M8 4h8v5a4 4 0 0 1-8 0Z" />
        <path d="M8 6H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 1v5m-4 3h8" />
      </>
    ),
    dance: (
      <>
        <circle cx="12" cy="4" r="2" />
        <path d="m10 7-3 4-4-1m11-3 3 4 4-1M9 12l3 2 3-2m-3 2-2 7m2-7 3 7" />
      </>
    ),
    house: (
      <>
        <path d="m3 11 9-7 9 7" />
        <path d="M5 10v10h14V10M9 20v-6h6v6" />
      </>
    ),
    food: (
      <>
        <path d="M4 11h16a8 8 0 0 1-16 0Z" />
        <path d="M8 7c0-2 2-2 2-4m4 4c0-2 2-2 2-4M3 21h18" />
      </>
    ),
    attire: <path d="m8 4 4 2 4-2 5 4-3 4-2-2v11H8V10l-2 2-3-4Z" />,
    tradition: (
      <>
        <path d="M12 21V10m0 7c-5 0-8-3-8-7 5 0 8 3 8 7Zm0-4c4 0 7-3 7-7-4 0-7 3-7 7Z" />
      </>
    ),
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths[name]}
    </svg>
  )
}

function Logo() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <svg viewBox="0 0 32 32" aria-hidden>
          <path className="logo-island" d="m4.3 8.2 3-2.3 3.1 2.8-1.3 4.2-2.4 2.3-2.3-3.4Z" />
          <path className="logo-island" d="m12.5 8.2 4.2-2 3.7 2.8-.8 4.8-4 1.2-3.2-2.3Z" />
          <path
            className="logo-island"
            d="m22 9 2-2 1.7 2.1-1.1 2 2 1.2-1.1 3.6-2.1-2-2.2 1.3.7-3-1.5-1.1Z"
          />
          <path
            className="logo-island"
            d="M6.8 19.2c4.8-1.1 9.8-.7 14.2.8l-1.3 2.6c-4.2-.9-8.3-1.2-12.2-.5Z"
          />
          <path className="logo-island" d="m23.2 19.2 4.2-1.7.9 2.4-2 2.4-3.7.2-1-1.8Z" />
          <path className="logo-trail" d="M5.6 24.8c4.8-3 8.9-4.2 12.3-3.7 3.2.4 5.8-.4 8-2.4" />
          <circle cx="5.5" cy="24.8" r="1.8" />
          <circle cx="26.1" cy="18.6" r="1.4" />
        </svg>
      </span>
      <span>
        Tapak
        <br />
        Nusa
      </span>
    </div>
  )
}

function SupportBadge() {
  return (
    <aside className="support-badge" aria-label="Didukung oleh Budaya Go dan Puspresnas">
      <span>Didukung oleh</span>
      <img
        src="/images/supported-by-budaya-go-puspresnas.png"
        alt="Budaya Go dan Terkurasi Puspresnas"
        width="250"
        height="49"
      />
    </aside>
  )
}

type LandingNavItem = 'explore' | 'culture' | 'stories' | 'map' | 'premium' | 'about'

function LandingNav({
  active,
  onExplore,
  onCulture,
  onStories,
  onMap,
  onPremium,
  onAbout,
}: {
  active: LandingNavItem
  onExplore: () => void
  onCulture: () => void
  onStories: () => void
  onMap: () => void
  onPremium: () => void
  onAbout: () => void
}) {
  const items: Array<{
    key: LandingNavItem
    icon: string
    label: string
    onClick: () => void
  }> = [
    { key: 'explore', icon: 'compass', label: 'Jelajahi', onClick: onExplore },
    { key: 'culture', icon: 'star', label: 'Budaya', onClick: onCulture },
    { key: 'stories', icon: 'book', label: 'Cerita', onClick: onStories },
    { key: 'map', icon: 'map', label: 'Peta', onClick: onMap },
    { key: 'premium', icon: 'trophy', label: 'Premium', onClick: onPremium },
    { key: 'about', icon: 'user', label: 'Tentang', onClick: onAbout },
  ]

  return (
    <nav className="home-nav" aria-label="Navigasi utama">
      {items.map((item) => (
        <button
          key={item.key}
          className={active === item.key ? 'home-nav-active' : ''}
          aria-current={active === item.key ? 'page' : undefined}
          onClick={item.onClick}
        >
          <Icon name={item.icon} size={16} />
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}

function AuthModal({
  currentUser,
  onClose,
  onSuccess,
  onSignOut,
}: {
  currentUser: DemoUser | null
  onClose: () => void
  onSuccess: (user: DemoUser) => void
  onSignOut: () => void
}) {
  const [mode, setMode] = useState<'signin' | 'signup' | 'otp'>('signin')
  const [otpOrigin, setOtpOrigin] = useState<'signin' | 'signup'>('signup')
  const [email, setEmail] = useState('')
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', ''])
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [token, setToken] = useState('')
  const [scriptReady, setScriptReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resendIn, setResendIn] = useState(0)
  const turnstileRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const otpRefs = useRef<(HTMLInputElement | null)[]>([])
  const siteKey = process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = setInterval(() => setResendIn((seconds) => (seconds > 0 ? seconds - 1 : 0)), 1000)
    return () => clearInterval(timer)
  }, [resendIn])

  useEffect(() => {
    if (
      !scriptReady ||
      !siteKey ||
      !window.turnstile ||
      !turnstileRef.current ||
      currentUser ||
      mode !== 'signup'
    )
      return

    widgetIdRef.current = window.turnstile.render(turnstileRef.current, {
      sitekey: siteKey,
      theme: 'light',
      callback: (value) => {
        setToken(value)
        setError('')
      },
      'expired-callback': () => setToken(''),
      'error-callback': () => {
        setToken('')
        setError('Verifikasi keamanan gagal dimuat. Coba segarkan tantangan.')
      },
    })

    return () => {
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
    }
  }, [currentUser, scriptReady, siteKey, mode])

  type AuthApiResponse = {
    ok?: boolean
    status?: string
    error?: string
    message?: string
    user?: SessionUserPayload
    retryAfterSeconds?: number
  }

  function validEmail(value: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  }

  async function callAuthApi(path: string, body: Record<string, unknown>) {
    let response: Response
    try {
      response = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch {
      throw new Error('Koneksi ke server terputus. Periksa internet lalu coba lagi.')
    }
    const result = (await response.json().catch(() => null)) as AuthApiResponse | null
    if (!result) {
      throw new Error('Server tidak merespons dengan benar. Coba lagi.')
    }
    return { ok: response.ok, result }
  }

  function sessionUser(result: AuthApiResponse): DemoUser | null {
    return toDemoUser(result.user)
  }

  async function submitSignup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const normalizedEmail = email.trim().toLowerCase()
    if (!validEmail(normalizedEmail)) {
      setError('Gunakan alamat email yang valid, misalnya nama@email.com.')
      return
    }
    if (password.length < 8) {
      setError('Kata sandi minimal 8 karakter.')
      return
    }
    if (siteKey && !token) {
      setError('Selesaikan verifikasi Cloudflare terlebih dahulu.')
      return
    }

    setBusy(true)
    try {
      const { ok, result } = await callAuthApi('/api/auth/register', {
        email: normalizedEmail,
        password,
        turnstileToken: siteKey ? token : undefined,
      })
      if (!ok) throw new Error(result.message || 'Pendaftaran gagal. Coba lagi.')
      setOtpOrigin('signup')
      setMode('otp')
      clearOtpDigits()
      setResendIn(60)
      setNotice(typeof result.message === 'string' ? result.message : '')
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Pendaftaran gagal. Coba lagi.')
      if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current)
      setToken('')
    } finally {
      setBusy(false)
    }
  }

  async function submitSignin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const normalizedEmail = email.trim().toLowerCase()
    if (!validEmail(normalizedEmail)) {
      setError('Gunakan alamat email yang valid, misalnya nama@email.com.')
      return
    }
    if (!password) {
      setError('Masukkan kata sandi.')
      return
    }

    setBusy(true)
    try {
      const { ok, result } = await callAuthApi('/api/auth/login', {
        email: normalizedEmail,
        password,
      })
      if (!ok) throw new Error(result.message || 'Email atau kata sandi salah.')
      if (result.status === 'otp_required') {
        setOtpOrigin('signin')
        setMode('otp')
        clearOtpDigits()
        setResendIn(60)
        setNotice(typeof result.message === 'string' ? result.message : '')
        return
      }
      const user = sessionUser(result)
      if (!user) throw new Error('Sesi tidak dapat dibuat. Coba lagi.')
      onSuccess(user)
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Tidak dapat masuk. Coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  async function submitOtp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!/^\d{6}$/.test(otpCode)) {
      setError('Masukkan 6 digit kode verifikasi.')
      return
    }

    setBusy(true)
    try {
      const normalizedEmail = email.trim().toLowerCase()
      const { ok, result } = await callAuthApi('/api/auth/verify', {
        email: normalizedEmail,
        code: otpCode,
      })
      if (!ok) throw new Error(result.message || 'Kode verifikasi salah.')
      const login = await callAuthApi('/api/auth/login', { email: normalizedEmail, password })
      if (!login.ok || login.result.status !== 'ok') {
        throw new Error(
          login.result.message || 'Verifikasi berhasil, tetapi masuk gagal. Silakan masuk manual.',
        )
      }
      const user = sessionUser(login.result)
      if (!user) throw new Error('Sesi tidak dapat dibuat. Coba lagi.')
      onSuccess(user)
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Kode verifikasi salah.')
    } finally {
      setBusy(false)
    }
  }

  async function resendOtp() {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const { ok, result } = await callAuthApi('/api/auth/resend', {
        email: email.trim().toLowerCase(),
        password,
      })
      if (!ok) {
        if (result.error === 'resend_cooldown' && typeof result.retryAfterSeconds === 'number') {
          setResendIn(result.retryAfterSeconds)
        }
        throw new Error(result.message || 'Gagal mengirim ulang kode.')
      }
      clearOtpDigits()
      setResendIn(60)
      setNotice(
        typeof result.message === 'string' ? result.message : 'Kode verifikasi baru dikirim.',
      )
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Gagal mengirim ulang kode.')
    } finally {
      setBusy(false)
    }
  }

  const otpCode = otpDigits.join('')

  function focusOtpBox(index: number) {
    const box = otpRefs.current[index]
    if (box) {
      box.focus()
      box.select()
    }
  }

  function setOtpDigit(index: number, digit: string) {
    const next = [...otpDigits]
    next[index] = digit
    setOtpDigits(next)
  }

  function clearOtpDigits() {
    setOtpDigits(['', '', '', '', '', ''])
  }

  function handleOtpInput(index: number, event: React.ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, '')
    const digit = digits.slice(-1)
    setOtpDigit(index, digit)
    if (digit && index < 5) focusOtpBox(index + 1)
  }

  function handleOtpKeyDown(index: number, event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace' && !event.currentTarget.value && index > 0) {
      focusOtpBox(index - 1)
      return
    }
    if (event.key === 'Backspace' && event.currentTarget.value) {
      setOtpDigit(index, '')
      focusOtpBox(index)
      return
    }
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault()
      focusOtpBox(index - 1)
      return
    }
    if (event.key === 'ArrowRight' && index < 5) {
      event.preventDefault()
      focusOtpBox(index + 1)
    }
  }

  function handleOtpPaste(index: number, event: React.ClipboardEvent<HTMLInputElement>) {
    const digits = event.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, 6 - index)
    if (!digits) return
    event.preventDefault()
    const next = [...otpDigits]
    for (let offset = 0; offset < digits.length; offset += 1) {
      next[index + offset] = digits[offset] as string
    }
    setOtpDigits(next)
    focusOtpBox(Math.min(index + digits.length, 5))
  }

  return (
    <Modal label="Akun Tapak Nusa" className="auth-backdrop" onClose={onClose}>
      <div className="demo-auth-modal">
        <button className="close" onClick={onClose} aria-label="Tutup dialog akun">
          ×
        </button>
        <div className="auth-brand">
          <Logo />
          <span>Akun</span>
        </div>
        {currentUser ? (
          <div className="auth-account">
            <span className="auth-mark">{currentUser.name.charAt(0).toUpperCase()}</span>
            <p className="eyebrow">Akun penjelajah aktif</p>
            <h2>{currentUser.name}</h2>
            <p>{currentUser.email}</p>
            <small>
              Kamu masuk dengan email dan kata sandi. Sesi tersimpan aman di server Tapak Nusa.
            </small>
            <button className="secondary" onClick={onSignOut}>
              Keluar dari akun
            </button>
          </div>
        ) : mode === 'otp' ? (
          <>
            <p className="eyebrow">Verifikasi email</p>
            <h2>Cek email kamu.</h2>
            <p className="auth-intro">
              Kami mengirim kode verifikasi 6 digit ke <strong>{email}</strong>. Masukkan kodenya
              untuk mengaktifkan akun.
            </p>
            {notice && (
              <p className="auth-notice" role="status">
                {notice}
              </p>
            )}
            <form onSubmit={submitOtp}>
              <div className="otp-group" role="group" aria-label="Kode verifikasi 6 digit">
                {otpDigits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(element) => {
                      otpRefs.current[index] = element
                    }}
                    className={`otp-box${digit ? ' filled' : ''}`}
                    value={digit}
                    onChange={(event) => handleOtpInput(index, event)}
                    onKeyDown={(event) => handleOtpKeyDown(index, event)}
                    onPaste={(event) => handleOtpPaste(index, event)}
                    onFocus={(event) => event.target.select()}
                    aria-label={`Digit ${index + 1}`}
                    placeholder="•"
                    maxLength={index === 0 ? 6 : 1}
                    inputMode="numeric"
                    autoComplete={index === 0 ? 'one-time-code' : 'off'}
                    type="text"
                  />
                ))}
              </div>
              {error && (
                <p className="auth-error" role="alert">
                  {error}
                </p>
              )}
              <button
                className="auth-submit-button"
                type="submit"
                disabled={busy || otpDigits.some((digit) => !digit)}
              >
                {busy ? 'Memeriksa…' : 'Verifikasi & masuk'}
              </button>
            </form>
            <div className="otp-actions">
              <button type="button" onClick={resendOtp} disabled={busy || resendIn > 0}>
                {resendIn > 0 ? `Kirim ulang kode (${resendIn}s)` : 'Kirim ulang kode'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode(otpOrigin)
                  setError('')
                  setNotice('')
                }}
              >
                Ganti email
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="eyebrow">Akses platform Tapak Nusa</p>
            <h2>{mode === 'signin' ? 'Masuk.' : 'Buat akun penjelajah.'}</h2>
            <p className="auth-intro">
              {mode === 'signin'
                ? 'Masuk dengan email dan kata sandi untuk melanjutkan petualangan budaya.'
                : 'Daftar dengan email dan kata sandi. Kami kirim kode verifikasi 6 digit ke email kamu.'}
            </p>
            <div className="auth-tabs" role="group" aria-label="Pilih masuk atau daftar">
              <button
                type="button"
                aria-pressed={mode === 'signin'}
                className={mode === 'signin' ? 'active' : ''}
                onClick={() => {
                  setMode('signin')
                  setError('')
                  setNotice('')
                }}
              >
                Masuk
              </button>
              <button
                type="button"
                aria-pressed={mode === 'signup'}
                className={mode === 'signup' ? 'active' : ''}
                onClick={() => {
                  setMode('signup')
                  setError('')
                  setNotice('')
                }}
              >
                Daftar
              </button>
            </div>
            <form onSubmit={mode === 'signin' ? submitSignin : submitSignup}>
              <label>
                <span>Alamat email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="nama@email.com"
                  autoComplete="email"
                  inputMode="email"
                />
              </label>
              <label>
                <span>Kata sandi</span>
                <div className="password-field">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={mode === 'signup' ? 'Minimal 8 karakter' : 'Kata sandi kamu'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    <Icon name={showPassword ? 'eye-off' : 'eye'} size={18} />
                  </button>
                </div>
              </label>
              {mode === 'signup' && (
                <div className="turnstile-shell">
                  {siteKey ? (
                    <div ref={turnstileRef} />
                  ) : (
                    <p>Cloudflare Turnstile belum dikonfigurasi.</p>
                  )}
                </div>
              )}
              {error && (
                <p className="auth-error" role="alert">
                  {error}
                </p>
              )}
              <button className="auth-submit-button" type="submit" disabled={busy}>
                {busy ? 'Memproses…' : mode === 'signin' ? 'Masuk' : 'Daftar'}
              </button>
            </form>
            <p className="cloudflare-note">
              <Icon name="lock" size={13} /> Data akun disimpan aman di server Tapak Nusa
            </p>
            <Script
              src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
              strategy="afterInteractive"
              onReady={() => setScriptReady(true)}
              onError={() => setError('Skrip keamanan Cloudflare tidak dapat dimuat.')}
            />
          </>
        )}
      </div>
    </Modal>
  )
}

function AboutLanding({
  authModal,
  pricingModal,
  onBack,
  onExplore,
  onCollection,
  onCulture,
  onStories,
  onMap,
  onPremium,
}: {
  authModal: React.ReactNode
  pricingModal: React.ReactNode
  onBack: () => void
  onExplore: () => void
  onCollection: () => void
  onCulture: () => void
  onStories: () => void
  onMap: () => void
  onPremium: () => void
}) {
  const pillars = [
    {
      icon: 'map',
      title: 'Jelajah 38 provinsi',
      text: 'Pilih daerah melalui peta interaktif dan temukan pintu masuk ke budaya setempat.',
    },
    {
      icon: 'book',
      title: 'Belajar lewat cerita',
      text: 'Baca pengantar ringkas tentang busana, seni, arsitektur, tradisi, dan kuliner.',
    },
    {
      icon: 'star',
      title: 'Uji pemahaman',
      text: 'Selesaikan kuis bergambar, kumpulkan XP, dan bangun koleksi perjalanan budaya.',
    },
  ]

  return (
    <main className="about-landing">
      <header className="about-header">
        <button className="about-logo" onClick={onBack} aria-label="Kembali ke beranda">
          <Logo />
        </button>
        <button className="about-back" onClick={onBack}>
          <Icon name="back" size={16} /> <span>Kembali ke beranda</span>
        </button>
      </header>
      <div className="about-navrow">
        <LandingNav
          active="about"
          onExplore={onExplore}
          onCulture={onCulture}
          onStories={onStories}
          onMap={onMap}
          onPremium={onPremium}
          onAbout={onBack}
        />
      </div>

      <section className="about-hero">
        <div className="about-hero-copy">
          <p className="eyebrow">Tentang Tapak Nusa</p>
          <h1>Belajar budaya, satu jejak setiap hari.</h1>
          <p>
            Tapak Nusa adalah platform pembelajaran interaktif untuk mengenal kekayaan budaya
            Indonesia melalui peta, kartu cerita, dan kuis yang ringan serta menyenangkan.
          </p>
          <div className="about-actions">
            <button className="about-primary" onClick={onExplore}>
              Mulai menjelajah <Icon name="arrow" size={15} />
            </button>
            <button className="about-secondary" onClick={onCollection}>
              Lihat koleksi 38 provinsi
            </button>
          </div>
        </div>
        <figure className="about-photo">
          <img
            src="https://images.unsplash.com/photo-1549431971-f54b3f5c82d8?auto=format&fit=crop&w=1400&q=88"
            alt="Anak Indonesia membaca lembar pembelajaran"
          />
          <figcaption>
            <span>Untuk generasi yang ingin tahu</span>
            <small>Foto: Husniati Salma / Unsplash</small>
          </figcaption>
        </figure>
      </section>

      <section className="about-platform">
        <div className="about-section-heading">
          <p className="eyebrow">Cara Tapak Nusa bekerja</p>
          <h2>Dari rasa ingin tahu menjadi perjalanan.</h2>
        </div>
        <div className="about-pillars">
          {pillars.map((pillar, index) => (
            <article key={pillar.title}>
              <span className="about-number">{String(index + 1).padStart(2, '0')}</span>
              <i>
                <Icon name={pillar.icon} size={22} />
              </i>
              <h3>{pillar.title}</h3>
              <p>{pillar.text}</p>
            </article>
          ))}
        </div>
        <p className="about-principle">
          Dibuat untuk menumbuhkan rasa ingin tahu, penghargaan terhadap keberagaman, dan kebiasaan
          belajar budaya dari sumber yang dicantumkan pada setiap materi.
        </p>
      </section>
      <SupportBadge />
      {authModal}
      {pricingModal}
    </main>
  )
}

function PublicDiscoveryLanding({
  page,
  content,
  authModal,
  pricingModal,
  onBack,
  onDashboard,
  onMap,
  onExplore,
  onCulture,
  onStories,
  onPremium,
  onAbout,
}: {
  page: PublicPage
  content: SiteContent
  authModal: React.ReactNode
  pricingModal: React.ReactNode
  onBack: () => void
  onDashboard: () => void
  onMap: () => void
  onExplore: () => void
  onCulture: () => void
  onStories: () => void
  onPremium: () => void
  onAbout: () => void
}) {
  const copy = {
    culture: {
      eyebrow: 'Budaya Nusantara',
      title: 'Ragam yang hidup, cerita yang terus diwariskan.',
      text: 'Kenali seni, rumah adat, kuliner, busana, dan tradisi sebagai pintu awal memahami keberagaman Indonesia.',
      action: 'Jelajahi budaya di dashboard',
    },
    stories: {
      eyebrow: 'Cerita budaya',
      title: 'Setiap daerah punya suara untuk didengarkan.',
      text: 'Tapak Nusa merangkum pengantar budaya dalam kartu singkat dengan sumber dan konteks yang mudah dipelajari.',
      action: 'Buka koleksi di dashboard',
    },
    map: {
      eyebrow: 'Peta budaya',
      title: `${content.provinces.length} provinsi, satu perjalanan Nusantara.`,
      text: 'Lihat cakupan provinsi yang tersedia, lalu masuk ke peta interaktif untuk memilih materi dan memulai petualangan.',
      action: 'Buka peta interaktif',
    },
  }[page]
  const previewSlugs =
    page === 'culture' ? ['aceh', 'sumbar', 'bali'] : ['yogya', 'jakarta', 'aceh']
  const previewCards = previewSlugs.flatMap((slug) => {
    const adventure = content.adventures[slug]
    const card = adventure?.cards[0]
    return card ? [{ province: adventure.province, card }] : []
  })

  return (
    <main className={`public-discovery public-discovery--${page}`}>
      <header className="about-header">
        <button className="about-logo" onClick={onBack} aria-label="Kembali ke beranda">
          <Logo />
        </button>
        <button className="about-back" onClick={onBack}>
          <Icon name="back" size={16} /> <span>Kembali ke beranda</span>
        </button>
      </header>
      <div className="about-navrow">
        <LandingNav
          active={page}
          onExplore={onExplore}
          onCulture={onCulture}
          onStories={onStories}
          onMap={onMap}
          onPremium={onPremium}
          onAbout={onAbout}
        />
      </div>

      <section className="public-discovery__hero">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p>{copy.text}</p>
          <button className="about-primary" onClick={onDashboard}>
            {copy.action} <Icon name="arrow" size={15} />
          </button>
          <small>
            <Icon name="check" size={14} /> Bisa langsung dicoba tanpa akun.
          </small>
        </div>
        <aside>
          <span>
            <b>{content.provinces.length}</b>
            <small>Provinsi</small>
          </span>
          <span>
            <b>
              {Object.values(content.adventures).reduce(
                (total, adventure) => total + adventure.cards.length,
                0,
              )}
            </b>
            <small>Cerita pengantar</small>
          </span>
          <span>
            <b>{content.regionCount}</b>
            <small>Rumpun budaya</small>
          </span>
        </aside>
      </section>

      {page === 'map' ? (
        <section className="public-province-browser">
          <div className="public-section-heading">
            <p className="eyebrow">Cakupan perjalanan</p>
            <h2>Provinsi yang dapat dijelajahi</h2>
          </div>
          <div className="public-province-grid">
            {content.provinces.map((province, index) => (
              <span key={province.id}>
                <i style={{ background: province.tone }} />
                <small>{String(index + 1).padStart(2, '0')}</small>
                <b>{province.name}</b>
                <em>{province.island}</em>
              </span>
            ))}
          </div>
        </section>
      ) : (
        <section className="public-preview">
          <div className="public-section-heading">
            <p className="eyebrow">
              {page === 'culture' ? 'Pilihan kategori' : 'Cuplikan koleksi'}
            </p>
            <h2>
              {page === 'culture'
                ? 'Lima cara memulai perjalanan budaya'
                : 'Cerita singkat untuk memantik rasa ingin tahu'}
            </h2>
          </div>
          {page === 'culture' && (
            <div className="public-category-row">
              {[
                ['dance', 'Tari & seni'],
                ['house', 'Rumah adat'],
                ['food', 'Kuliner'],
                ['attire', 'Pakaian adat'],
                ['tradition', 'Tradisi'],
              ].map(([icon, label]) => (
                <span key={label}>
                  <i>
                    <Icon name={icon} size={20} />
                  </i>
                  {label}
                </span>
              ))}
            </div>
          )}
          <div className="public-card-grid">
            {previewCards.map(({ province, card }) => (
              <article key={`${province}-${card.title}`}>
                <img src={card.image} alt={card.alt} loading="lazy" />
                <div>
                  <small>
                    {province} · {card.label}
                  </small>
                  <h3>{card.title}</h3>
                  <p>{card.text}</p>
                  <em>{card.credit}</em>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      <SupportBadge />
      {authModal}
      {pricingModal}
    </main>
  )
}

export default function TapakNusa({ content }: { content: SiteContent }) {
  const adventures = content.adventures
  // Prevents opening an adventure that has no material yet.
  const provinces = content.provinces.filter((province) => adventures[province.id]?.cards.length)
  const [started, setStarted] = useState(false)
  const [alias, setAlias] = useState('Kelana')
  const [homeSearch, setHomeSearch] = useState('')
  const [collectionQuery, setCollectionQuery] = useState('')
  const [showAbout, setShowAbout] = useState(false)
  const [pricingOpen, setPricingOpen] = useState(false)
  const [publicPage, setPublicPage] = useState<PublicPage | null>(null)
  const [view, setView] = useState<View>('map')
  const [selected, setSelected] = useState<Province | null>(null)
  const [learn, setLearn] = useState<number | null>(null)
  const [quiz, setQuiz] = useState(false)
  const [qIndex, setQIndex] = useState(0)
  const [choice, setChoice] = useState<number | null>(null)
  const [verdict, setVerdict] = useState<{ correct: boolean; explanation: string } | null>(null)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [correctAnswers, setCorrectAnswers] = useState<boolean[]>([])
  const [showResult, setShowResult] = useState(false)
  const [xp, setXp] = useState(0)
  const [cleared, setCleared] = useState<ClearedProvinces>({})
  const [streak, setStreak] = useState<StreakState>({ days: 0, lastActive: '' })
  const [daily, setDaily] = useState<DailyState>({ date: '', answers: 0 })
  const [solved, setSolved] = useState<Record<string, number[]>>({})
  const [xpLog, setXpLog] = useState<Record<string, number>>({})
  const [demoUser, setDemoUser] = useState<DemoUser | null>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [pendingQuiz, setPendingQuiz] = useState(false)
  const [pendingPremium, setPendingPremium] = useState(false)
  const [restored, setRestored] = useState(false)
  const [premiumClock, setPremiumClock] = useState(() => Date.now())
  const isSignedIn = demoUser !== null
  const isPremium = isPremiumActive(demoUser?.premiumUntil, premiumClock)
  const adventure = adventures[selected?.id ?? provinces[0]?.id ?? '']
  const collectionCards = provinces.map((province, index) => {
    const cards = adventures[province.id].cards
    return {
      id: province.id,
      province: province.name.toLocaleUpperCase('id'),
      card: cards[index % cards.length],
    }
  })
  // Hero stories track the CMS order: first matching card of the province.
  const storyCard = (slug: string, label: string) => {
    const cards = adventures[slug]?.cards ?? []
    return cards.find((card) => card.label.toLowerCase().includes(label)) ?? cards[0]
  }
  const houseStory = storyCard('sumbar', 'arsitektur')
  const danceStory = storyCard('bali', 'seni')
  const foodStory = storyCard('sumbar', 'kuliner')

  const provincesWithState = useMemo<ProvinceState[]>(
    () =>
      provinces.map((province) => {
        const best = cleared[province.id]
        return {
          ...province,
          status: typeof best === 'number' ? 'done' : 'open',
          score: typeof best === 'number' ? best : null,
        }
      }),
    [cleared, provinces],
  )
  const clearedCount = provincesWithState.filter((province) => province.status === 'done').length
  const level = levelFor(xp)
  const dailyDone = daily.date === dayKey() ? daily.answers : 0
  // A missed day breaks the streak now, not only at the next correct answer.
  const streakDays =
    streak.lastActive === dayKey() || streak.lastActive === dayKeyBefore(1) ? streak.days : 0
  // Last 30 days, oldest first; the final entry is today.
  const recentXp = Array.from({ length: 30 }, (_, i) => xpLog[dayKeyBefore(29 - i)] ?? 0)
  const dailyRatio = Math.min(dailyDone / dailyTarget, 1)

  useEffect(() => {
    // Clean up the retired fake-user marker, then hydrate the real session.
    localStorage.removeItem('tapak-nusa-demo-user')

    const savedPlayer = localStorage.getItem('nusantara-quest-player')
    if (savedPlayer) {
      try {
        const data = withoutSampleProgress(JSON.parse(savedPlayer) as SavedPlayer)
        setStarted(Boolean(data.started))
        setAlias(data.alias || 'Kelana')
        if (typeof data.xp === 'number') setXp(data.xp)
        if (data.cleared && typeof data.cleared === 'object') setCleared(data.cleared)
        if (typeof data.streak?.days === 'number') setStreak(data.streak)
        if (typeof data.daily?.answers === 'number') setDaily(data.daily)
        if (data.solved && typeof data.solved === 'object') setSolved(data.solved)
        if (data.xpLog && typeof data.xpLog === 'object') setXpLog(data.xpLog)
      } catch {
        localStorage.removeItem('nusantara-quest-player')
      }
    }

    let cancelled = false
    async function hydrateSession() {
      try {
        const response = await fetch('/api/users/me', {
          credentials: 'same-origin',
          cache: 'no-store',
        })
        if (!response.ok) return
        const data = (await response.json()) as { user?: SessionUserPayload | null }
        if (cancelled) return
        const user = toDemoUser(data.user)
        if (!user) return
        setDemoUser(user)
        if (!savedPlayer) {
          setAlias(user.name)
          setStarted(true)
        }
      } catch {
        // No session or network hiccup: stay signed out.
      }
    }
    hydrateSession()

    setRestored(true)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!restored) return
    localStorage.setItem(
      'nusantara-quest-player',
      JSON.stringify({ v: 2, started, alias, xp, cleared, streak, daily, solved, xpLog }),
    )
  }, [alias, cleared, daily, restored, solved, started, streak, xp, xpLog])

  // Premium lives on the server. Keep this tab in sync so an admin grant or
  // expiry does not need a manual reload, without ever trusting local storage.
  useEffect(() => {
    if (!isSignedIn) return
    let cancelled = false
    let inFlight = false

    async function syncSession() {
      if (cancelled || inFlight || document.visibilityState === 'hidden') return
      inFlight = true
      try {
        const response = await fetch('/api/users/me', {
          credentials: 'same-origin',
          cache: 'no-store',
        })
        if (cancelled) return
        if (response.status === 401) {
          setDemoUser(null)
          return
        }
        if (!response.ok) return
        const data = (await response.json()) as { user?: SessionUserPayload | null }
        if (cancelled) return
        const next = toDemoUser(data.user)
        if (!next) {
          setDemoUser(null)
          return
        }
        setDemoUser((previous) => {
          if (
            previous &&
            previous.email === next.email &&
            previous.name === next.name &&
            previous.avatar === next.avatar &&
            previous.premiumUntil === next.premiumUntil
          ) {
            return previous
          }
          return next
        })
      } catch {
        // Keep the last server-confirmed snapshot; the next interval retries.
      } finally {
        inFlight = false
      }
    }

    const interval = window.setInterval(() => void syncSession(), 5 * 60_000)
    const syncWhenVisible = () => {
      if (document.visibilityState === 'visible') void syncSession()
    }
    window.addEventListener('focus', syncWhenVisible)
    document.addEventListener('visibilitychange', syncWhenVisible)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.removeEventListener('focus', syncWhenVisible)
      document.removeEventListener('visibilitychange', syncWhenVisible)
    }
  }, [isSignedIn])

  // Re-render exactly when the paid period ends, even without a page reload.
  useEffect(() => {
    const expiresAt = demoUser?.premiumUntil ? Date.parse(demoUser.premiumUntil) : Number.NaN
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return
    const timer = window.setTimeout(
      () => setPremiumClock(Date.now()),
      Math.min(expiresAt - Date.now() + 1000, 2_147_483_647),
    )
    return () => window.clearTimeout(timer)
  }, [demoUser?.premiumUntil, premiumClock])

  // These views swap in place without a navigation, so nothing resets the scroll
  // position: opening "Budaya" from mid-page used to land mid-page.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [publicPage, showAbout, started])

  const score = useMemo(() => correctAnswers.filter(Boolean).length, [correctAnswers])

  async function refreshPremiumStatus() {
    try {
      const response = await fetch('/api/users/me', {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) return
      const data = (await response.json()) as { user?: SessionUserPayload | null }
      const user = toDemoUser(data.user)
      if (!user) return
      setDemoUser(user)
    } catch {
      // The payment is already recorded server-side; refresh on the next load.
    }
  }

  function requestPremiumAuth() {
    setPricingOpen(false)
    setPendingPremium(true)
    setAuthOpen(true)
  }

  function enterView(nextView: View) {
    setView(nextView)
    setStarted(true)
    setShowAbout(false)
    setPublicPage(null)
  }

  function browseCollection(query: string) {
    setCollectionQuery(query)
    enterView('collection')
  }

  function openProvince(provinceId: string) {
    const province = provinces.find((item) => item.id === provinceId)
    if (!province) return
    if (!isProvinceUnlocked(province.id, isPremium)) {
      setPricingOpen(true)
      return
    }
    setSelected(province)
    setView('map')
    setStarted(true)
    setShowAbout(false)
    setPublicPage(null)
  }

  function exploreSearch() {
    const query = homeSearch.trim().toLocaleLowerCase('id')
    if (!query) {
      enterView('map')
      return
    }

    const provinceMatch = provinces.find((province) =>
      province.name.toLocaleLowerCase('id').includes(query),
    )
    const adventureMatch = Object.entries(adventures).find(([, item]) =>
      item.cards.some((card) => card.title.toLocaleLowerCase('id').includes(query)),
    )
    const match = provinceMatch ?? provinces.find((province) => province.id === adventureMatch?.[0])
    if (match) openProvince(match.id)
    else browseCollection(homeSearch.trim())
  }

  function returnHome() {
    setStarted(false)
    setCollectionQuery('')
    setShowAbout(false)
    setPublicPage(null)
    setSelected(null)
    setLearn(null)
    setAuthOpen(false)
    setPendingQuiz(false)
    setPendingPremium(false)
    resetQuiz()
  }

  function openProfile() {
    enterView('profile')
  }

  function handleLandingUserAction() {
    if (demoUser) {
      enterView('map')
      return
    }
    setAuthOpen(true)
  }

  function openProfileSettings() {
    setAuthOpen(true)
  }

  function requestQuiz() {
    setLearn(null)
    if (!adventure.questions.length) return
    if (demoUser) {
      setQuiz(true)
      return
    }
    setPendingQuiz(true)
    setAuthOpen(true)
  }

  function completeAuth(user: DemoUser) {
    setDemoUser(user)
    setAlias(user.name)
    setAuthOpen(false)
    if (!started) {
      setStarted(true)
      setShowAbout(false)
      setPublicPage(null)
      setView('map')
    }
    if (pendingQuiz) {
      setQuiz(true)
      setPendingQuiz(false)
    }
    if (pendingPremium) {
      setPendingPremium(false)
      setPricingOpen(true)
    }
  }

  async function signOutDemoUser() {
    setDemoUser(null)
    setAlias('Kelana')
    setShowAbout(false)
    setPublicPage(null)
    setSelected(null)
    setLearn(null)
    setPendingPremium(false)
    resetQuiz()
    setAuthOpen(false)
    try {
      await fetch('/api/users/logout', { method: 'POST' })
    } catch {
      // Session cleanup is best-effort; local state is already reset.
    }
  }

  function resetQuiz() {
    setQuiz(false)
    setQIndex(0)
    setChoice(null)
    setVerdict(null)
    setCheckError(null)
    setCorrectAnswers([])
    setShowResult(false)
  }

  async function chooseAnswer(question: QuizQuestion, index: number) {
    setChoice(index)
    setVerdict(null)
    setCheckError(null)
    try {
      const response = await fetch('/api/quiz/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ questionId: question.id, choice: index }),
      })
      const data = (await response.json()) as {
        correct?: boolean
        explanation?: string
        error?: string
      }
      if (!response.ok) throw new Error(data.error ?? 'Gagal memeriksa jawaban.')
      const isCorrect = Boolean(data.correct)
      setVerdict({ correct: isCorrect, explanation: data.explanation ?? '' })
      playQuizSound(isCorrect)
    } catch {
      setChoice(null)
      setCheckError('Jawaban belum bisa diperiksa. Periksa koneksi lalu coba lagi.')
    }
  }

  function nextQuestion() {
    if (!verdict) return
    const updated = [...correctAnswers, verdict.correct]
    setCorrectAnswers(updated)
    if (qIndex === adventure.questions.length - 1) {
      const finalScore = updated.filter(Boolean).length
      setXp((old) => old + finalScore * 10 + (finalScore >= 4 ? 30 : 0))
      const provinceId = selected?.id
      if (provinceId) {
        setCleared((old) => {
          const previous = old[provinceId]
          if (typeof previous === 'number' && previous >= finalScore) return old
          return { ...old, [provinceId]: finalScore }
        })
      }
      const today = dayKey()
      setDaily((old) => ({
        date: today,
        answers: (old.date === today || old.date === '' ? old.answers : 0) + finalScore,
      }))
      setStreak((old) => {
        if (old.lastActive === today) return old
        if (old.lastActive === '' && old.days > 0) return { days: old.days, lastActive: today }
        const resumed = old.lastActive === dayKeyBefore(1)
        return { days: resumed ? old.days + 1 : 1, lastActive: today }
      })
      setShowResult(true)
    } else {
      setQIndex((i) => i + 1)
      setChoice(null)
      setVerdict(null)
      setCheckError(null)
    }
  }

  const authModal = authOpen ? (
    <AuthModal
      currentUser={demoUser}
      onClose={() => {
        setAuthOpen(false)
        setPendingQuiz(false)
        setPendingPremium(false)
      }}
      onSuccess={completeAuth}
      onSignOut={signOutDemoUser}
    />
  ) : null

  const pricingModal = pricingOpen ? (
    <PricingModal
      user={demoUser}
      onClose={() => setPricingOpen(false)}
      onRequireAuth={requestPremiumAuth}
      onPremiumActivated={() => void refreshPremiumStatus()}
    />
  ) : null

  if (!started && publicPage) {
    return (
      <PublicDiscoveryLanding
        page={publicPage}
        content={content}
        authModal={authModal}
        pricingModal={pricingModal}
        onBack={() => setPublicPage(null)}
        onDashboard={() => enterView(publicPage === 'stories' ? 'collection' : 'map')}
        onExplore={() => enterView('map')}
        onCulture={() => setPublicPage('culture')}
        onPremium={() => setPricingOpen(true)}
        onStories={() => setPublicPage('stories')}
        onMap={() => setPublicPage('map')}
        onAbout={() => {
          setPublicPage(null)
          setShowAbout(true)
        }}
      />
    )
  }

  if (!started && showAbout) {
    return (
      <AboutLanding
        authModal={authModal}
        pricingModal={pricingModal}
        onBack={() => setShowAbout(false)}
        onExplore={() => enterView('map')}
        onCollection={() => enterView('collection')}
        onCulture={() => {
          setShowAbout(false)
          setPublicPage('culture')
        }}
        onStories={() => {
          setShowAbout(false)
          setPublicPage('stories')
        }}
        onMap={() => {
          setShowAbout(false)
          setPublicPage('map')
        }}
        onPremium={() => setPricingOpen(true)}
      />
    )
  }

  if (!started) {
    return (
      <main className="home-landing">
        <img
          className="home-background"
          src="https://images.unsplash.com/photo-1655289112205-d3b56c6b61f8?auto=format&fit=crop&w=1400&q=75"
          srcSet="https://images.unsplash.com/photo-1655289112205-d3b56c6b61f8?auto=format&fit=crop&w=800&q=70 800w, https://images.unsplash.com/photo-1655289112205-d3b56c6b61f8?auto=format&fit=crop&w=1400&q=75 1400w, https://images.unsplash.com/photo-1655289112205-d3b56c6b61f8?auto=format&fit=crop&w=2200&q=80 2200w"
          sizes="100vw"
          alt="Kompleks pura Bali di tengah lanskap pegunungan"
          fetchPriority="high"
          decoding="async"
        />
        <div className="home-light" aria-hidden />

        <header className="home-header">
          <div className="home-brand">
            <Logo />
          </div>
          <LandingNav
            active="explore"
            onExplore={() => enterView('map')}
            onCulture={() => setPublicPage('culture')}
            onStories={() => setPublicPage('stories')}
            onMap={() => setPublicPage('map')}
            onPremium={() => setPricingOpen(true)}
            onAbout={() => {
              setPublicPage(null)
              setShowAbout(true)
            }}
          />
          <div className="home-actions">
            <button
              onClick={() => document.getElementById('home-search')?.focus()}
              aria-label="Fokus ke pencarian"
            >
              <span className="home-search-icon" />
            </button>
            <button
              onClick={handleLandingUserAction}
              aria-label={demoUser ? 'Buka dashboard penjelajah' : 'Masuk ke dashboard penjelajah'}
              title={demoUser ? 'Buka dashboard' : 'Masuk ke dashboard'}
            >
              <Icon name="user" size={22} />
            </button>
          </div>
        </header>

        <section className="home-copy" id="tentang-home">
          <span className="home-copy-accent" aria-hidden />
          <h1>
            Kenali Budaya
            <br />
            Indonesia
            <br />
            <em>Lebih Dekat</em>
          </h1>
          <p>Jelajahi kekayaan budaya Nusantara melalui teknologi yang menyenangkan.</p>
        </section>

        <div className="home-person">
          <img
            src="https://images.unsplash.com/photo-1641704093560-2ccd641efd96?auto=format&fit=crop&w=600&q=75"
            srcSet="https://images.unsplash.com/photo-1641704093560-2ccd641efd96?auto=format&fit=crop&w=400&q=70 400w, https://images.unsplash.com/photo-1641704093560-2ccd641efd96?auto=format&fit=crop&w=600&q=75 600w, https://images.unsplash.com/photo-1641704093560-2ccd641efd96?auto=format&fit=crop&w=1000&q=80 1000w"
            sizes="(max-width: 900px) 60vw, 42vw"
            alt="Anak perempuan mengenakan busana merah sebagai wajah penjelajah budaya"
            decoding="async"
          />
          <span>Generasi baru, cerita yang terus hidup.</span>
        </div>

        <svg className="home-route" viewBox="0 0 300 700" aria-hidden>
          <path d="M126 145 C112 218 256 265 240 345 C226 416 134 462 156 545" />
          <circle cx="126" cy="145" r="7" />
          <circle cx="240" cy="345" r="7" />
          <circle cx="156" cy="545" r="7" />
        </svg>

        <button className="home-story-card story-house" onClick={() => openProvince('sumbar')}>
          <img
            src={houseStory?.image}
            alt={houseStory?.alt}
            loading="lazy"
            fetchPriority="low"
            decoding="async"
          />
          <span>
            <small>{houseStory?.label}</small>
            <b>{houseStory?.title}</b>
            <em>{adventures['sumbar']?.province}</em>
          </span>
          <i>
            <Icon name="arrow" size={15} />
          </i>
        </button>
        <button className="home-story-card story-dance" onClick={() => openProvince('bali')}>
          <img
            src={danceStory?.image}
            alt={danceStory?.alt}
            loading="lazy"
            fetchPriority="low"
            decoding="async"
          />
          <span>
            <small>{danceStory?.label}</small>
            <b>{danceStory?.title}</b>
            <em>{adventures['bali']?.province}</em>
          </span>
          <i>
            <Icon name="arrow" size={15} />
          </i>
        </button>
        <button className="home-story-card story-food" onClick={() => openProvince('sumbar')}>
          <img
            src={foodStory?.image}
            alt={foodStory?.alt}
            loading="lazy"
            fetchPriority="low"
            decoding="async"
          />
          <span>
            <small>{foodStory?.label}</small>
            <b>{foodStory?.title}</b>
            <em>{adventures['sumbar']?.province}</em>
          </span>
          <i>
            <Icon name="arrow" size={15} />
          </i>
        </button>

        <section className="home-explore" id="jelajahi-home">
          <p className="home-kicker">
            <span>
              <Icon name="map" size={15} />
            </span>
            Mulai jelajahi budaya
          </p>
          <h2>
            Setiap langkah
            <br /> penuh cerita
          </h2>
          <p>Temukan budaya, tradisi, dan kearifan lokal di seluruh Indonesia dengan mudah.</p>
          <div className="home-metrics">
            <span>
              <Icon name="map" size={20} />
              <b>{content.provinces.length}</b>
              <small>Provinsi</small>
            </span>
            <span>
              <Icon name="user" size={20} />
              <b>{content.regionCount}</b>
              <small>Rumpun budaya</small>
            </span>
            <span>
              <Icon name="book" size={20} />
              <b>{Object.values(adventures).reduce((sum, item) => sum + item.cards.length, 0)}</b>
              <small>Cerita budaya</small>
            </span>
          </div>
          <form
            className="home-search"
            onSubmit={(event) => {
              event.preventDefault()
              exploreSearch()
            }}
          >
            <span className="home-search-icon" />
            <input
              id="home-search"
              value={homeSearch}
              onChange={(event) => setHomeSearch(event.target.value)}
              placeholder="Cari provinsi atau budaya…"
              aria-label="Cari provinsi atau budaya"
            />
            <button type="submit">
              Mulai jelajahi <Icon name="arrow" size={14} />
            </button>
          </form>
          <div className="home-divider">
            <span>atau jelajahi berdasarkan kategori</span>
          </div>
          <div className="home-categories" id="budaya-home">
            {/* [icon, visible label, collection query matching the CMS card labels] */}
            {[
              ['dance', 'Tari & seni', 'Seni'],
              ['house', 'Rumah adat', 'Arsitektur'],
              ['food', 'Kuliner', 'Makanan lokal'],
              ['attire', 'Pakaian adat', 'Pakaian'],
              ['tradition', 'Tradisi', 'Tradisi'],
            ].map(([icon, label, query]) => (
              <button key={label} onClick={() => browseCollection(query)}>
                <b>
                  <Icon name={icon} size={21} />
                </b>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </section>

        <button className="home-map-cta" onClick={() => enterView('map')}>
          <span>
            <Icon name="map" size={25} />
          </span>
          Peta budaya
        </button>
        <p className="home-credit">Foto: Reena Yadav & Anh Vy / Unsplash</p>
        <SupportBadge />
        {authModal}
        {pricingModal}
      </main>
    )
  }

  const viewToTab: Record<View, DashboardTab> = {
    map: 'beranda',
    collection: 'koleksi',
    profile: 'profil',
  }

  function handleDashboardQuizWin(provinceId: string, questionId: number) {
    const today = dayKey()
    const done = new Set(solved[provinceId]).add(questionId)
    setSolved((old) => ({ ...old, [provinceId]: [...done] }))
    // A province counts as finished once every one of its questions is solved.
    if (adventures[provinceId]?.questions.every((question) => done.has(question.id))) {
      setCleared((old) => ({ ...old, [provinceId]: done.size }))
    }
    setXp((old) => old + 15)
    setXpLog((old) => ({ ...old, [today]: (old[today] ?? 0) + 15 }))
    setDaily((old) => ({ date: today, answers: (old.date === today ? old.answers : 0) + 1 }))
    setStreak((old) => {
      if (old.lastActive === today) return old
      const days = old.lastActive === dayKeyBefore(1) ? old.days + 1 : 1
      return { days, lastActive: today, best: Math.max(old.best ?? 0, days) }
    })
  }

  return (
    <>
      <NusaDashboard
        key={view}
        provinces={provinces}
        adventures={adventures}
        alias={alias}
        demoUser={demoUser}
        xp={xp}
        level={level}
        streakDays={streakDays}
        bestStreak={streak.best ?? streak.days}
        recentXp={recentXp}
        solved={solved}
        dailyDone={dailyDone}
        dailyTarget={dailyTarget}
        cleared={cleared}
        initialTab={viewToTab[view]}
        initialSearch={collectionQuery}
        selectedProvince={selected}
        onSelectProvince={setSelected}
        onReturnHome={returnHome}
        onOpenAuth={() => setAuthOpen(true)}
        onOpenPremium={() => setPricingOpen(true)}
        isPremium={isPremium}
        onCompleteQuizQuestion={handleDashboardQuizWin}
      />
      {authModal}
      {pricingModal}
    </>
  )
}

type QrisSession = {
  plan: PremiumPlan
  paymentId: string
  qrString: string
  amount: number
  expiresAt: string | null
}

type QrisPhase = 'idle' | 'creating' | 'ready' | 'paid' | 'error'

function PricingModal({
  user,
  onClose,
  onRequireAuth,
  onPremiumActivated,
}: {
  user: DemoUser | null
  onClose: () => void
  onRequireAuth: () => void
  onPremiumActivated: () => void
}) {
  const [phase, setPhase] = useState<QrisPhase>('idle')
  const [session, setSession] = useState<QrisSession | null>(null)
  const [qrSvg, setQrSvg] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const activatedRef = useRef(false)

  async function startSession(plan: PremiumPlan) {
    if (!user) {
      onRequireAuth()
      return
    }
    setPhase('creating')
    setError('')
    try {
      const res = await fetch('/api/premium/qris', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: plan.id }),
      })
      const data = (await res.json().catch(() => null)) as {
        paymentId?: string
        amount?: number
        qrString?: string
        expiresAt?: string | null
        error?: string
      } | null
      if (data?.error === 'login_required') {
        onRequireAuth()
        return
      }
      if (!res.ok || !data?.paymentId || !data.qrString) {
        throw new Error(data?.error || 'Gagal membuat QRIS.')
      }
      // ~40 KB of QR encoder that only the checkout path needs; keep it out of
      // the landing payload and fetch it when a payment session starts.
      const { default: QRCode } = await import('qrcode')
      const svg = await QRCode.toString(data.qrString, {
        type: 'svg',
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 232,
        color: { dark: '#0b3945', light: '#ffffff' },
      })
      setSession({
        plan,
        paymentId: data.paymentId,
        qrString: data.qrString,
        amount: data.amount ?? plan.amount,
        expiresAt: data.expiresAt ?? null,
      })
      setQrSvg(svg)
      setNow(Date.now())
      setPhase('ready')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Gagal membuat QRIS.')
      setPhase('error')
    }
  }

  useEffect(() => {
    if (phase !== 'ready' || !session) return
    let cancelled = false
    const timer = setInterval(async () => {
      // Re-render on every poll so an expired QR offers "Perbarui QR" by itself.
      setNow(Date.now())
      try {
        const res = await fetch(`/api/premium/qris?paymentId=${session.paymentId}`)
        const data = (await res.json().catch(() => null)) as { status?: string } | null
        if (!cancelled && res.ok && data?.status === 'paid') setPhase('paid')
      } catch {
        // A missed poll is not a payment failure; the interval keeps running.
      }
    }, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [phase, session])

  useEffect(() => {
    if (phase !== 'paid' || activatedRef.current) return
    activatedRef.current = true
    onPremiumActivated()
  }, [phase, onPremiumActivated])

  const expired = session?.expiresAt != null && new Date(session.expiresAt).getTime() < now

  return (
    <Modal label="Paket langganan Tapak Nusa" className="auth-backdrop" onClose={onClose}>
      <div className="demo-auth-modal pricing-modal">
        <button className="close" onClick={onClose} aria-label="Tutup paket langganan">
          ×
        </button>
        <div className="auth-brand">
          <Logo />
          <span>Premium</span>
        </div>
        {phase === 'idle' || phase === 'creating' || phase === 'error' ? (
          <>
            <p className="eyebrow">Berlangganan Tapak Nusa</p>
            <h2>Pilih paket langganan.</h2>
            <p className="auth-intro">
              Akun gratis membuka Jawa Timur, Bali, dan Sumatera Barat. Berlangganan membuka seluruh
              38 provinsi: materi budaya, kuis bergambar, dan koleksi lengkap.
            </p>
            <div className="pricing-grid">
              {premiumPlans.map((plan) => (
                <article
                  key={plan.id}
                  className={plan.badge ? 'pricing-plan featured' : 'pricing-plan'}
                >
                  {plan.badge && <span className="pricing-badge">{plan.badge}</span>}
                  <h3>{plan.name}</h3>
                  <p className="pricing-price">
                    <b>{plan.price}</b>
                    {plan.per && <small>{plan.per}</small>}
                  </p>
                  <p className="pricing-note">{plan.note}</p>
                  <button
                    className="pricing-cta"
                    onClick={() => startSession(plan)}
                    disabled={phase === 'creating'}
                  >
                    Berlangganan
                  </button>
                </article>
              ))}
            </div>
            {phase === 'creating' && (
              <p className="pricing-footnote" role="status">
                Membuat kode QRIS…
              </p>
            )}
            {phase === 'error' && (
              <p className="pricing-footnote is-error" role="alert">
                {error}{' '}
                <button className="qris-retry" onClick={() => setPhase('idle')}>
                  Coba lagi
                </button>
              </p>
            )}
            <p className="pricing-footnote">
              Pembayaran aman diproses oleh Mayar. Langganan bisa berhenti kapan saja, kecuali paket
              Lifetime yang berlaku selamanya.
            </p>
          </>
        ) : (
          session && (
            <div className="qris-view">
              <p className="eyebrow">Pembayaran {session.plan.name}</p>
              <h2>Scan QRIS ini.</h2>
              {phase === 'paid' ? (
                <div className="qris-paid" role="status">
                  <b>Pembayaran diterima.</b>
                  <p>Premium aktif. Seluruh 38 provinsi kini terbuka untuk akunmu.</p>
                </div>
              ) : (
                <>
                  <div className="qr-wrap">
                    {qrSvg && (
                      <img
                        src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`}
                        alt="Kode QRIS pembayaran"
                      />
                    )}
                  </div>
                  <p className="qris-amount">
                    <b>Rp{session.amount.toLocaleString('id-ID')}</b>
                  </p>
                  <p className="qris-status" role="status">
                    {expired ? 'QRIS kedaluwarsa.' : 'Menunggu pembayaran…'}
                  </p>
                  {expired && (
                    <button
                      className="pricing-cta qris-renew"
                      onClick={() => startSession(session.plan)}
                    >
                      Perbarui QR
                    </button>
                  )}
                  <button className="qris-back" onClick={() => setPhase('idle')}>
                    Kembali ke paket
                  </button>
                </>
              )}
            </div>
          )
        )}
      </div>
    </Modal>
  )
}

function ProvinceModal({
  province,
  adventure,
  onClose,
  onLearn,
  onQuiz,
}: {
  province: Province
  adventure: Adventure
  onClose: () => void
  onLearn: () => void
  onQuiz: () => void
}) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="province-modal" onMouseDown={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Tutup">
          ×
        </button>
        <div className="modal-art">
          <img
            src={adventure.cards[0].image}
            alt={adventure.cards[0].alt}
            className="province-cover"
          />
          <span className="photo-credit">{adventure.cards[0].credit}</span>
          <span className="chapter">Jelajah {province.name}</span>
        </div>
        <div className="modal-body">
          <p className="eyebrow">{province.island}</p>
          <h2>{province.name}</h2>
          <p>{adventure.intro}</p>
          <div className="mini-stats">
            <span>
              <b>{adventure.cards.length}</b>
              <small>Cerita</small>
            </span>
            <span>
              <b>{adventure.questions.length}</b>
              <small>Soal</small>
            </span>
            <span>
              <b>{adventure.questions.length * 10 + 30}</b>
              <small>XP tersedia</small>
            </span>
          </div>
          <button className="primary" onClick={onLearn}>
            Mulai belajar <Icon name="arrow" size={14} />
          </button>
          <button className="secondary" onClick={onQuiz}>
            Langsung ke kuis latihan
          </button>
        </div>
      </div>
    </div>
  )
}

function LearnModal({
  index,
  adventure,
  onClose,
  onNext,
}: {
  index: number
  adventure: Adventure
  onClose: () => void
  onNext: () => void
}) {
  const card = adventure.cards[index]
  return (
    <div className="modal-backdrop">
      <div className="learn-modal">
        <div className="knowledge-art">
          <img src={card.image} alt={card.alt} />
          <span className="photo-credit">{card.credit}</span>
          <button className="back" onClick={onClose}>
            <Icon name="back" size={16} /> Kembali
          </button>
          <span className="card-count">
            {index + 1} / {adventure.cards.length}
          </span>
        </div>
        <div className="knowledge-copy">
          <p className="eyebrow">{card.label}</p>
          <h2>{card.title}</h2>
          <p>{card.text}</p>
          <blockquote>
            “Kenali bentuknya, pahami konteksnya.”
            <small>Budaya hidup bersama komunitas yang menjaganya.</small>
          </blockquote>
          <div className="source">Sumber: {card.source}</div>
          <button className="primary" onClick={onNext}>
            {index === adventure.cards.length - 1 ? 'Mulai kuis' : 'Cerita berikutnya'}{' '}
            <Icon name="arrow" size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}

function QuizModal({
  qIndex,
  adventure,
  choice,
  verdict,
  checkError,
  onChoice,
  onNext,
  onClose,
  result,
  score,
  xp,
}: {
  qIndex: number
  adventure: Adventure
  choice: number | null
  verdict: { correct: boolean; explanation: string } | null
  checkError: string | null
  onChoice: (i: number) => void
  onNext: () => void
  onClose: () => void
  result: boolean
  score: number
  xp: number
}) {
  const q = adventure.questions[qIndex]
  if (result)
    return (
      <div className="modal-backdrop">
        <div className="result-modal">
          <div className="burst">
            <Icon name="trophy" size={38} />
          </div>
          <p className="eyebrow">Perjalanan selesai</p>
          <h2>{score >= 4 ? 'Luar biasa, Penjelajah.' : 'Sedikit lagi, Penjelajah.'}</h2>
          <p>
            {score >= 4
              ? `Kamu telah menyelesaikan pengantar budaya ${adventure.province}.`
              : 'Baca kembali ceritanya dan coba sekali lagi. Setiap jawaban adalah bagian dari belajar.'}
          </p>
          <div className="scoreboard">
            <span>
              <b>
                {score}/{adventure.questions.length}
              </b>
              <small>Jawaban benar</small>
            </span>
            <span>
              <b>+{score * 10 + (score >= 4 ? 30 : 0)}</b>
              <small>XP diperoleh</small>
            </span>
            <span>
              <b>{xp}</b>
              <small>Total XP</small>
            </span>
          </div>
          <div className="badge-earned">
            <span className="badge-mark">
              {adventure.province
                .split(' ')
                .map((word) => word[0])
                .join('')
                .slice(0, 2)}
            </span>
            <p>
              <small>LEN­CANA BARU</small>
              <b>Jejak {adventure.province}</b>
            </p>
          </div>
          <button className="primary" onClick={onClose}>
            Kembali ke peta <Icon name="arrow" size={14} />
          </button>
        </div>
      </div>
    )
  const answered = choice !== null
  return (
    <div className="modal-backdrop">
      <div className="quiz-modal">
        <header>
          <button onClick={onClose} aria-label="Tutup kuis">
            ×
          </button>
          <div className="quiz-progress">
            <i style={{ width: `${((qIndex + 1) / adventure.questions.length) * 100}%` }} />
          </div>
          <span>
            {qIndex + 1} dari {adventure.questions.length}
          </span>
        </header>
        <div className="quiz-content">
          <p className="eyebrow">Kuis reguler · {adventure.province}</p>
          <figure className="quiz-image">
            <img src={q.image} alt={q.alt} />
            <figcaption>
              Foto pendukung · {q.credit}
              <span>Amati detail gambar sebelum menjawab</span>
            </figcaption>
          </figure>
          <h2>{q.q}</h2>
          <div className="options">
            {q.options.map((o, i) => (
              <button
                key={o}
                onClick={() => !answered && onChoice(i)}
                className={answered && choice === i ? (verdict?.correct ? 'correct' : 'wrong') : ''}
              >
                <span>{String.fromCharCode(65 + i)}</span>
                {o}
                {answered && choice === i && verdict?.correct && <Icon name="check" size={18} />}
              </button>
            ))}
          </div>
          {answered && !verdict && !checkError && (
            <div className="feedback">
              <b>Memeriksa jawaban…</b>
            </div>
          )}
          {answered && verdict && (
            <div className={`feedback ${verdict.correct ? 'yes' : 'no'}`}>
              <b>{verdict.correct ? 'Tepat sekali.' : 'Belum tepat.'}</b>
              <p>{verdict.explanation}</p>
              <small>Sumber materi: referensi pada kartu pembelajaran {adventure.province}</small>
            </div>
          )}
          {checkError && (
            <div className="feedback no">
              <b>Belum bisa diperiksa.</b>
              <p>{checkError}</p>
            </div>
          )}
          <button className="primary next" disabled={!verdict} onClick={onNext}>
            {qIndex === adventure.questions.length - 1 ? 'Lihat hasil' : 'Lanjutkan'}{' '}
            <Icon name="arrow" size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}

function Collection({
  cleared,
  onOpenProvince,
  collectionCards,
}: {
  cleared: ClearedProvinces
  onOpenProvince: (provinceId: string) => void
  collectionCards: { id: string; province: string; card: CultureCard }[]
}) {
  return (
    <>
      <div className="section-heading simple">
        <div>
          <p className="eyebrow">Koleksi budaya</p>
          <h1>{collectionCards.length} cerita pembuka dari Nusantara.</h1>
          <p>
            Jelajahi satu kartu pilihan dari setiap provinsi dan buka kembali materi perjalananmu.
          </p>
        </div>
        <span className="collection-count">
          <b>{Object.keys(cleared).length}</b> dari {collectionCards.length} provinsi tuntas
        </span>
      </div>
      <div className="collection-subhead">
        <div>
          <p className="eyebrow">Pilihan dari setiap provinsi</p>
          <h2>Catatan perjalananmu</h2>
        </div>
        <span>{collectionCards.length} kartu</span>
      </div>
      <div className="collection-grid">
        {collectionCards.map(({ id, card: c, province }, i) => (
          <article key={id} className={cleared[id] === undefined ? '' : 'is-cleared'}>
            <div className="card-art">
              <img src={c.image} alt={c.alt} loading="lazy" decoding="async" />
              <span>{String(i + 1).padStart(2, '0')}</span>
              <small>{c.credit}</small>
            </div>
            <div>
              <small>
                {province} · {c.label}
              </small>
              <h3>{c.title}</h3>
              <p>{c.text.slice(0, 84)}...</p>
              <button onClick={() => onOpenProvince(id)}>
                Baca kembali <Icon name="arrow" size={12} />
              </button>
            </div>
          </article>
        ))}
      </div>
    </>
  )
}

function Leaderboard({
  alias,
  xp,
  clearedCount,
  level,
}: {
  alias: string
  xp: number
  clearedCount: number
  level: ReturnType<typeof levelFor>
}) {
  const standings = useMemo(
    () =>
      [
        ...ranking.map(([place, name, score]) => ({
          place,
          name,
          score: Number(score.replace('.', '')),
          you: false,
        })),
        { place: '—', name: alias, score: xp, you: true },
      ].sort((a, b) => b.score - a.score),
    [alias, xp],
  )
  const myPlace = standings.findIndex((row) => row.you) + 1
  const ahead = standings[myPlace - 2]
  const behind = standings[myPlace]

  return (
    <>
      <div className="section-heading simple">
        <div>
          <p className="eyebrow">Peringkat mingguan</p>
          <h1>Belajar bersama para penjelajah.</h1>
          <p>Peringkat berdasarkan XP minggu ini. Minggu baru dimulai Senin pukul 00.00 WIB.</p>
        </div>
        <div className="week-chip">{currentWeekLabel()}</div>
      </div>
      <div className="rank-layout">
        <div className="leaderboard">
          {standings.map((row, i) => (
            <div
              key={`${row.place}-${row.name}`}
              className={`${i < 3 ? 'top' : ''} ${row.you ? 'you' : ''}`.trim()}
            >
              <span className="place">{i + 1}</span>
              <span className="rank-avatar">{row.name.slice(0, 1)}</span>
              <p>
                <b>
                  {row.name} {row.you && <em>Kamu</em>}
                </b>
                <small>
                  {i < 3
                    ? 'Pendekar Budaya'
                    : row.you
                      ? `${level.title} Lv. ${level.level}`
                      : 'Penjelajah'}
                </small>
              </p>
              <strong>{row.score.toLocaleString('id-ID')} XP</strong>
            </div>
          ))}
        </div>
        <aside className="rank-aside">
          <Icon name="trophy" size={32} />
          <h3>Tetap penasaran.</h3>
          <p>
            Peringkat bukan tujuan akhir. Setiap cerita yang kamu pahami adalah kemajuan yang
            sesungguhnya.
          </p>
          <div className="rank-stat">
            <b>#{myPlace}</b>
            <small>Peringkatmu minggu ini</small>
          </div>
          <div className="rank-stat">
            <b>{ahead ? `${(ahead.score - xp).toLocaleString('id-ID')} XP` : 'Puncak'}</b>
            <small>{ahead ? `Untuk menyalip ${ahead.name}` : 'Kamu di peringkat teratas'}</small>
          </div>
          <div className="rank-stat">
            <b>{clearedCount}</b>
            <small>Provinsi tuntas · {behind ? `di atas ${behind.name}` : 'terakhir'}</small>
          </div>
        </aside>
      </div>
    </>
  )
}

function Profile({
  alias,
  xp,
  level,
  clearedCount,
  streakDays,
  dailyDone,
  onEdit,
}: {
  alias: string
  xp: number
  level: ReturnType<typeof levelFor>
  clearedCount: number
  streakDays: number
  dailyDone: number
  onEdit: () => void
}) {
  const span = level.nextAt === null ? null : level.nextAt - levelLadder[level.level - 1].min
  const into = level.nextAt === null ? 1 : (xp - levelLadder[level.level - 1].min) / span!
  return (
    <>
      <div className="profile-hero">
        <div className="big-avatar">{alias[0]}</div>
        <div>
          <p className="eyebrow">Profil penjelajah</p>
          <h1>{alias}</h1>
          <p>
            {level.title} · Level {level.level}
          </p>
        </div>
        <button className="secondary" onClick={onEdit}>
          Ubah profil
        </button>
      </div>
      <div className="profile-grid">
        <section>
          <p className="eyebrow">Perjalananmu</p>
          <div className="profile-numbers">
            <span>
              <b>{xp}</b>
              <small>Total XP</small>
            </span>
            <span>
              <b>{streakDays}</b>
              <small>Nyala obor</small>
            </span>
            <span>
              <b>{clearedCount}</b>
              <small>Daerah selesai</small>
            </span>
          </div>
          <div className="level-line">
            <p>
              <b>{level.nextTitle ? `Menuju ${level.nextTitle}` : 'Level tertinggi'}</b>
              <small>{level.nextAt === null ? `${xp} XP` : `${xp} / ${level.nextAt} XP`}</small>
            </p>
            <div className="meter">
              <i style={{ width: `${Math.min(into * 100, 100)}%` }} />
            </div>
            <p className="level-note">
              <small>
                {Math.min(dailyDone, dailyTarget)}/{dailyTarget} misi hari ini selesai
              </small>
            </p>
          </div>
        </section>
        <section>
          <p className="eyebrow">Lencana</p>
          <div className="badges">
            <span>
              <i>AC</i>
              <b>Jejak Aceh</b>
            </span>
            <span>
              <i>5/5</i>
              <b>Skor Sempurna</b>
            </span>
            <span className="locked">
              <i>
                <Icon name="lock" />
              </i>
              <b>7 Hari Menyala</b>
            </span>
          </div>
        </section>
      </div>
    </>
  )
}
