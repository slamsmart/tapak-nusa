'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Liquid } from 'liquid-gooey'
import 'leaflet/dist/leaflet.css'
import type * as LeafletNS from 'leaflet'
import type { DivIcon, Map as LeafletMap, Marker } from 'leaflet'
import type {
  SiteAdventure as Adventure,
  SiteCard as CultureCard,
  SiteProvince as Province,
  SiteQuestion as QuizQuestion,
} from '@/lib/content'
import { isProvinceUnlocked } from '@/lib/premium'
import { playQuizSound } from '@/lib/quiz-audio'
import Modal from './modal'

export type DashboardTab = 'beranda' | 'koleksi' | 'profil'
type MapRegion = 'all' | 'barat' | 'tengah' | 'timur'

type DemoUser = {
  email: string
  name: string
  avatar?: string | null
  premiumUntil?: string | null
}

type LevelInfo = {
  level: number
  title: string
  nextTitle: string | null
  nextAt: number | null
}

type NusaDashboardProps = {
  provinces: Province[]
  adventures: Record<string, Adventure>
  alias: string
  demoUser: DemoUser | null
  xp: number
  level: LevelInfo
  streakDays: number
  bestStreak: number
  /** XP per day for the last 30 days, oldest first. */
  recentXp: number[]
  /** Question ids answered correctly, per province. */
  solved: Record<string, number[]>
  dailyDone: number
  dailyTarget: number
  cleared: Record<string, number>
  initialTab?: DashboardTab
  initialSearch?: string
  selectedProvince: Province | null
  onSelectProvince: (province: Province | null) => void
  onReturnHome: () => void
  onOpenAuth: () => void
  onOpenPremium: () => void
  isPremium: boolean
  onCompleteQuizQuestion: (provinceId: string, questionId: number) => void
}

const WESTERN_IDS = new Set([
  'aceh',
  'sumut',
  'sumbar',
  'riau',
  'kepri',
  'jambi',
  'sumsel',
  'babel',
  'bengkulu',
  'lampung',
  'banten',
  'jakarta',
  'jabar',
  'jateng',
  'yogya',
  'yogyakarta',
  'jatim',
])

const CENTRAL_IDS = new Set([
  'bali',
  'ntb',
  'ntt',
  'kalbar',
  'kalteng',
  'kalsel',
  'kaltim',
  'kaltara',
  'sulut',
  'gorontalo',
  'sulteng',
  'sulbar',
  'sulsel',
  'sultra',
])

function regionForProvince(id: string): 'barat' | 'tengah' | 'timur' {
  if (WESTERN_IDS.has(id)) return 'barat'
  if (CENTRAL_IDS.has(id)) return 'tengah'
  return 'timur'
}

function regionLabelFor(region: 'barat' | 'tengah' | 'timur'): string {
  if (region === 'barat') return 'Wilayah Barat'
  if (region === 'tengah') return 'Wilayah Tengah'
  return 'Wilayah Timur'
}
type PinAppearance = {
  done: boolean
  locked: boolean
  flip: boolean
  dim: boolean
}

function pinAppearance(
  p: Province,
  cleared: Record<string, number>,
  mapRegion: MapRegion,
  isPremium: boolean,
): PinAppearance {
  const locked = !isProvinceUnlocked(p.id, isPremium)
  return {
    done: !locked && cleared[p.id] !== undefined,
    locked,
    flip: (p.lng ?? 0) > 129,
    dim: mapRegion !== 'all' && mapRegion !== regionForProvince(p.id),
  }
}

function escapePinText(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

/** On phones the quiz verdict and its "next" button mount below the fold. */
function revealOnMount(element: HTMLElement | null) {
  element?.scrollIntoView({ block: 'nearest' })
}

/** Dark ink on light pin colours: white on the CMS gold measured 1.85:1. */
function pinInk(tone: string): string {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(tone.slice(at, at + 2), 16))
  return (red * 299 + green * 587 + blue * 114) / 1000 > 140 ? '#1c1917' : '#ffffff'
}

function buildPinIcon(
  leaflet: typeof LeafletNS,
  p: Province,
  appearance: PinAppearance,
  order: number,
): DivIcon {
  const tone = p.tone || '#0D5C46'
  const classes = [
    'pin',
    appearance.locked ? 'locked' : appearance.done ? 'done' : 'open',
    appearance.flip ? 'flip' : '',
    'cursor-pointer',
  ]
    .filter(Boolean)
    .join(' ')
  const badge = appearance.locked
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>'
    : appearance.done
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>'
      : `<span>${order + 1}</span>`
  // The visible province name is hidden until hover, which also removes it from
  // the accessible name — so label the button explicitly.
  const status = appearance.locked
    ? 'terkunci, khusus Premium'
    : appearance.done
      ? 'selesai'
      : 'terbuka'
  const label = `${p.name}, ${status}`
  return leaflet.divIcon({
    className: `pin-anchor${appearance.dim ? ' pin-dim' : ''}`,
    html:
      `<button type="button" class="${classes}" style="--pin:${tone};--pin-ink:${pinInk(tone)}" aria-label="${escapePinText(label)}">` +
      `<span>${badge}</span>` +
      `<b>${escapePinText(p.name)}</b>` +
      '</button>',
    iconSize: [0, 0],
  })
}

// Cheap fingerprint of everything buildPinIcon() reads. State changes (a quiz
// win, a region filter, a Premium unlock) touch a handful of pins, so markers
// whose fingerprint is unchanged skip setIcon() and the DOM swap it causes.
function pinSignature(p: Province, appearance: PinAppearance, order: number): string {
  return `${appearance.locked ? 'l' : appearance.done ? 'd' : 'o'}${appearance.flip ? 'f' : ''}${
    appearance.dim ? 'x' : ''
  }|${order}|${p.tone ?? ''}`
}

const PROVINCE_HIGHLIGHTS: Record<
  string,
  { tagline: string; house: string; dance: string; food: string }
> = {
  aceh: {
    tagline: 'Serambi Mekkah • Tari Saman & Masjid Raya Baiturrahman',
    house: 'Rumoh Aceh',
    dance: 'Tari Saman',
    food: 'Mie Aceh',
  },
  sumbar: {
    tagline: 'Ranah Minang • Rumah Gadang & Budaya Matrilineal',
    house: 'Rumah Gadang',
    dance: 'Tari Piring',
    food: 'Rendang',
  },
  bali: {
    tagline: 'Pulau Dewata • Pura Ulun Danu & Filosofi Tri Hita Karana',
    house: 'Gapura Candi Bentar',
    dance: 'Tari Kecak',
    food: 'Ayam Betutu',
  },
  jakarta: {
    tagline: 'Tanah Betawi • Ondel-ondel & Monumen Nasional',
    house: 'Rumah Kebaya',
    dance: 'Tari Topeng Betawi',
    food: 'Kerak Telor',
  },
  yogya: {
    tagline: 'Kota Budaya • Keraton Ngayogyakarta & Seni Batik',
    house: 'Rumah Joglo',
    dance: 'Tari Serimpi',
    food: 'Gudeg',
  },
  sulsel: {
    tagline: 'Bumi Anging Mammiri • Kapal Pinisi & Tongkonan Toraja',
    house: 'Tongkonan',
    dance: 'Tari Pakarena',
    food: 'Coto Makassar',
  },
  papua: {
    tagline: 'Mutiara Hitam dari Timur • Rumah Honai & Alat Musik Tifa',
    house: 'Rumah Honai',
    dance: 'Tari Yospan',
    food: 'Papeda',
  },
}

/** `span` days per chart point: 7 single days, or 5 blocks of 6 days. */
const CHART_RANGES = {
  '7days': { count: 7, span: 1 },
  '30days': { count: 5, span: 6 },
} as const

function LucideSvg({
  name,
  className = 'w-5 h-5',
  filled = false,
}: {
  name: string
  className?: string
  filled?: boolean
}) {
  switch (name) {
    case 'home':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <polyline points="9 22 9 12 15 12 15 22" />
        </svg>
      )
    case 'book-open':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
          <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
        </svg>
      )
    case 'bar-chart-3':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M3 3v18h18" />
          <path d="M18 17V9" />
          <path d="M13 17V5" />
          <path d="M8 17v-3" />
        </svg>
      )
    case 'user':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      )
    case 'star':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill={filled ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
      )
    case 'flame':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill={filled ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
        </svg>
      )
    case 'award':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <circle cx="12" cy="8" r="6" />
          <path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11" />
        </svg>
      )
    case 'map-pin':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill={filled ? 'currentColor' : 'none'}
          stroke={filled ? 'none' : 'currentColor'}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          {filled ? (
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z" />
          ) : (
            <>
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
              <circle cx="12" cy="10" r="3" />
            </>
          )}
        </svg>
      )
    case 'map':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
          <line x1="9" y1="3" x2="9" y2="18" />
          <line x1="15" y1="6" x2="15" y2="21" />
        </svg>
      )
    case 'trophy':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
          <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
          <path d="M4 22h16" />
          <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
          <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
          <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
        </svg>
      )
    case 'arrow-right':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M5 12h14" />
          <path d="m12 5 7 7-7 7" />
        </svg>
      )
    case 'sliders-horizontal':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <line x1="21" x2="14" y1="4" y2="4" />
          <line x1="10" x2="3" y1="4" y2="4" />
          <line x1="21" x2="12" y1="12" y2="12" />
          <line x1="8" x2="3" y1="12" y2="12" />
          <line x1="21" x2="16" y1="20" y2="20" />
          <line x1="12" x2="3" y1="20" y2="20" />
          <line x1="14" x2="14" y1="2" y2="6" />
          <line x1="8" x2="8" y1="10" y2="14" />
          <line x1="16" x2="16" y1="18" y2="22" />
        </svg>
      )
    case 'plus':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M5 12h14" />
          <path d="M12 5v14" />
        </svg>
      )
    case 'minus':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M5 12h14" />
        </svg>
      )
    case 'navigation':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <polygon points="3 11 22 2 13 21 11 13 3 11" />
        </svg>
      )
    case 'search':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
      )
    case 'menu':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <line x1="4" x2="20" y1="12" y2="12" />
          <line x1="4" x2="20" y1="6" y2="6" />
          <line x1="4" x2="20" y1="18" y2="18" />
        </svg>
      )
    case 'x':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      )
    case 'sparkles':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
          <path d="M5 3v4" />
          <path d="M19 17v4" />
          <path d="M3 5h4" />
          <path d="M17 19h4" />
        </svg>
      )
    case 'help-circle':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
          <path d="M12 17h.01" />
        </svg>
      )
    case 'check-circle-2':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <circle cx="12" cy="12" r="10" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      )
    case 'lock':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      )
    case 'pencil':
      return (
        <svg
          className={className}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
          <path d="m15 5 4 4" />
        </svg>
      )
    default:
      return null
  }
}

const AVATAR_MAX_BYTES = 2 * 1024 * 1024

/**
 * Editable profile picture. The picture lives in the Cloudflare R2 bucket
 * (avatars/<userId>) and is served by /api/profile/avatar for the signed-in
 * session, so guests only see the initial-letter fallback until they upload.
 */
function AvatarEdit({
  user,
  onOpenAuth,
  onToast,
  onlineDot = false,
  className = 'w-16 h-16 sm:w-20 sm:h-20',
}: {
  user: DemoUser | null
  onOpenAuth: () => void
  onToast: (text: string, error?: boolean) => void
  onlineDot?: boolean
  className?: string
}) {
  const [version, setVersion] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [broken, setBroken] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const hasPhoto = Boolean(user?.avatar) && !broken

  function pickFile() {
    if (!user) {
      onOpenAuth()
      return
    }
    inputRef.current?.click()
  }

  async function upload(file: File) {
    if (!user) return
    if (file.size > AVATAR_MAX_BYTES) {
      onToast('Ukuran foto maksimal 2MB.', true)
      return
    }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      onToast('Format foto harus JPEG, PNG, atau WebP.', true)
      return
    }
    setUploading(true)
    try {
      const body = new FormData()
      body.append('file', file)
      const response = await fetch('/api/profile/avatar', { method: 'POST', body })
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as { message?: string } | null
        throw new Error(result?.message || 'Unggah foto gagal. Coba lagi.')
      }
      setBroken(false)
      setVersion((v) => v + 1)
      onToast('Foto profil berhasil diperbarui.')
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Unggah foto gagal. Coba lagi.', true)
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className={`relative shrink-0 ${className}`}>
      <div className="w-full h-full rounded-full p-1 bg-white shadow-soft">
        {hasPhoto ? (
          <img
            src={`/api/profile/avatar?v=${version}`}
            alt={`Foto profil ${user?.name ?? ''}`}
            className="w-full h-full object-cover rounded-full"
            decoding="async"
            onError={() => setBroken(true)}
          />
        ) : (
          <span className="w-full h-full rounded-full bg-[#0D5C46] text-white grid place-items-center font-extrabold">
            {(user?.name ?? 'K').charAt(0).toUpperCase()}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={pickFile}
        disabled={uploading}
        title="Ubah foto profil"
        aria-label="Ubah foto profil"
        className="avatar-edit"
      >
        <LucideSvg name="pencil" className="w-3.5 h-3.5" />
      </button>
      {onlineDot && (
        <span
          className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white shadow-xs"
          title="Online"
        />
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void upload(file)
          event.target.value = ''
        }}
      />
    </div>
  )
}

function NusaBrandPinLogo() {
  return (
    <div className="flex items-center gap-3">
      {/* Same mark as the landing page, favicon and installed app icon */}
      <img src="/favicon.svg" alt="" width={44} height={44} className="shrink-0 -mx-1" />
      <div className="leading-tight text-left">
        <span className="font-extrabold text-[#0D5C46] text-lg tracking-tight block">Tapak</span>
        <span className="font-extrabold text-[#0D5C46] text-lg tracking-tight block -mt-1">
          Nusa
        </span>
      </div>
    </div>
  )
}

export default function NusaDashboard({
  provinces,
  adventures,
  alias,
  demoUser,
  xp,
  level,
  streakDays,
  bestStreak,
  recentXp,
  solved,
  dailyDone,
  dailyTarget,
  cleared,
  initialTab = 'beranda',
  initialSearch = '',
  selectedProvince,
  onSelectProvince,
  onReturnHome,
  onOpenAuth,
  onOpenPremium,
  isPremium,
  onCompleteQuizQuestion,
}: NusaDashboardProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [mapRegion, setMapRegion] = useState<MapRegion>('all')
  const [timeframe, setTimeframe] = useState<'7days' | '30days'>('7days')
  const [selectedPointIdx, setSelectedPointIdx] = useState(6)
  const [koleksiSearch, setKoleksiSearch] = useState(initialSearch)
  const [koleksiRegion, setKoleksiRegion] = useState<MapRegion>('all')
  const [toasts, setToasts] = useState<{ id: number; text: string; error: boolean }[]>([])

  // Modal state (Cultural intro + Picture Quiz)
  const [modalStep, setModalStep] = useState<'story' | 'quiz'>('story')
  const [cardIndex, setCardIndex] = useState(0)
  const [quizIndex, setQuizIndex] = useState(0)
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null)
  const [verdict, setVerdict] = useState<{ correct: boolean; explanation: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState(false)
  const [timeLeft, setTimeLeft] = useState(10)

  const displayName = demoUser ? demoUser.name : alias
  const isCleared = (id: string) => cleared[id] !== undefined
  const clearedCount = provinces.filter((p) => isCleared(p.id)).length
  const exploredCount = provinces.filter((p) => isCleared(p.id) || solved[p.id]?.length).length
  const totalTopics = useMemo(
    () => Object.values(adventures).reduce((sum, adv) => sum + adv.cards.length, 0),
    [adventures],
  )
  // 25 points for every correct answer, which is worth 15 XP.
  const points = Math.round(xp / 15) * 25
  const achievements = [
    {
      title: 'Pengamat Visual',
      desc: 'Jawab benar satu soal kuis bergambar',
      icon: 'sparkles',
      unlocked: exploredCount > 0,
    },
    {
      title: 'Langkah Pertama',
      desc: 'Tuntaskan kuis satu provinsi',
      icon: 'award',
      unlocked: clearedCount > 0,
    },
    {
      title: 'Penjelajah Sumatera',
      desc: 'Tuntaskan satu provinsi di Sumatera',
      icon: 'map-pin',
      unlocked: provinces.some((p) => p.island === 'Sumatra' && isCleared(p.id)),
    },
    {
      title: 'Jejak Serambi Mekkah',
      desc: 'Tuntaskan kuis Aceh',
      icon: 'star',
      unlocked: isCleared('aceh'),
    },
    {
      title: 'Sahabat Ranah Minang',
      desc: 'Tuntaskan kuis Sumatera Barat',
      icon: 'book-open',
      unlocked: isCleared('sumbar'),
    },
    {
      title: 'Api Semangat 4 Hari',
      desc: 'Belajar 4 hari berturut-turut',
      icon: 'flame',
      unlocked: bestStreak >= 4,
    },
    {
      title: 'Api 14 Hari',
      desc: 'Belajar 14 hari berturut-turut',
      icon: 'flame',
      unlocked: bestStreak >= 14,
    },
    {
      title: 'Penjelajah 20 Provinsi',
      desc: 'Tuntaskan kuis di 20 provinsi berbeda',
      icon: 'trophy',
      unlocked: clearedCount >= 20,
    },
    {
      title: 'Duta Nusantara',
      desc: `Tuntaskan seluruh ${provinces.length} provinsi Indonesia`,
      icon: 'trophy',
      unlocked: clearedCount === provinces.length,
    },
  ]
  const unlockedBadgesCount = achievements.filter((b) => b.unlocked).length
  const dailyRatio = Math.min(dailyDone / dailyTarget, 1)

  function pushToast(text: string, error = false) {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, text, error }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 4000)
  }

  function handleSelectRegion(reg: MapRegion) {
    setMapRegion(reg)
  }

  function switchTab(tab: DashboardTab) {
    setActiveTab(tab)
    setMobileMenuOpen(false)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  function openProvinceById(slug: string, startInQuiz = false) {
    const normalized = slug === 'yogyakarta' ? 'yogya' : slug
    const found =
      provinces.find((p) => p.id === normalized) ??
      provinces.find((p) => p.id === slug) ??
      provinces[0]
    if (!found) return
    if (!isProvinceUnlocked(found.id, isPremium)) {
      onOpenPremium()
      return
    }
    onSelectProvince(found)
    setCardIndex(0)
    setQuizIndex(0)
    setSelectedChoice(null)
    setVerdict(null)
    setCheckError(false)
    setModalStep(startInQuiz ? 'quiz' : 'story')
  }

  function closeProvinceModal() {
    onSelectProvince(null)
    setModalStep('story')
    setSelectedChoice(null)
    setVerdict(null)
  }

  function openDailyMissionQuiz() {
    // Free accounts only ever get a mission from the provinces they can open.
    const candidates = isPremium
      ? ['jatim', 'sumbar', 'bali', 'aceh', 'jakarta', 'yogya']
      : ['jatim', 'sumbar', 'bali']
    const pick = candidates[Math.floor(Math.random() * candidates.length)]
    openProvinceById(pick, true)
  }

  const mapHostRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const leafletRef = useRef<typeof LeafletNS | null>(null)
  const markersRef = useRef<Map<string, Marker>>(new Map())
  const pinSignaturesRef = useRef<Map<string, string>>(new Map())
  const openProvinceRef = useRef(openProvinceById)
  openProvinceRef.current = openProvinceById
  const [mapReady, setMapReady] = useState(false)

  const pinProvinces = useMemo(
    () =>
      provinces.filter(
        (p): p is Province & { lat: number; lng: number } => p.lat != null && p.lng != null,
      ),
    [provinces],
  )

  // Interactive OpenStreetMap tiles with one Leaflet marker per province. Pins
  // live inside the map's coordinate system, so panning and zooming never
  // detaches them from the geography like the old iframe overlay did.
  useEffect(() => {
    if (!mapHostRef.current) return
    let cancelled = false
    let map: LeafletMap | null = null
    let observer: IntersectionObserver | null = null

    async function init() {
      // Leaflet reads `window` at module scope, so a static import would break
      // SSR — this client component still renders on the server first.
      const leaflet = await import('leaflet')
      const host = mapHostRef.current
      if (cancelled || !host) return

      map = leaflet.map(host, {
        attributionControl: false,
        zoomControl: false,
        minZoom: 4,
        maxZoom: 12,
      })
      leaflet
        .tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 12,
          // One buffer row instead of two: fewer offscreen tiles fetched on
          // the initial pan, invisible to the user.
          keepBuffer: 1,
          // Fetch tiles once the view settles instead of streaming a fresh
          // batch through every zoom step, and skip the 2x retina variants
          // (4x the bytes for a decorative basemap).
          updateWhenZooming: false,
          updateWhenIdle: true,
          detectRetina: false,
          className: 'nusa-tiles',
        })
        .addTo(map)
      leaflet.control.zoom({ position: 'topright' }).addTo(map)

      const markers = new Map<string, Marker>()
      const signatures = new Map<string, string>()
      pinProvinces.forEach((p, index) => {
        const appearance = pinAppearance(p, cleared, mapRegion, isPremium)
        const marker = leaflet.marker([p.lat, p.lng], {
          icon: buildPinIcon(leaflet, p, appearance, index),
          title: `${p.name} (${p.island})`,
        })
        marker.on('click', () => openProvinceRef.current(p.id))
        marker.addTo(map!)
        markers.set(p.id, marker)
        signatures.set(p.id, pinSignature(p, appearance, index))
      })
      markersRef.current = markers
      pinSignaturesRef.current = signatures
      leafletRef.current = leaflet
      mapRef.current = map

      if (pinProvinces.length) {
        map.fitBounds(
          leaflet.latLngBounds(pinProvinces.map((p) => [p.lat, p.lng] as [number, number])),
          { padding: [28, 28] },
        )
      }
      setMapReady(true)
    }

    // The map sits below the stat cards: don't pull ~1MB of tiles until the
    // card is about to enter the viewport.
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer?.disconnect()
          observer = null
          void init()
        }
      },
      { rootMargin: '220px 0px' },
    )
    if (mapHostRef.current) observer.observe(mapHostRef.current)

    return () => {
      cancelled = true
      observer?.disconnect()
      map?.remove()
      mapRef.current = null
      leafletRef.current = null
      markersRef.current = new Map()
      pinSignaturesRef.current = new Map()
      setMapReady(false)
    }
    // The map host only exists on the Beranda tab, so the map lives and dies
    // with it; the appearance sync below handles every other prop change.
  }, [activeTab === 'beranda'])

  // Keep marker appearances (done, flip, dimmed) in sync with UI state
  // without recreating the map. Markers whose fingerprint did not change keep
  // their DOM node: a region filter or a single quiz win used to rebuild all
  // 38 pin buttons, which is what made the pins stutter on a slow device.
  useEffect(() => {
    const leaflet = leafletRef.current
    if (!leaflet || !mapReady) return
    const signatures = new Map<string, string>()
    pinProvinces.forEach((p, index) => {
      const marker = markersRef.current.get(p.id)
      if (!marker) return
      const appearance = pinAppearance(p, cleared, mapRegion, isPremium)
      const signature = pinSignature(p, appearance, index)
      signatures.set(p.id, signature)
      if (pinSignaturesRef.current.get(p.id) === signature) return
      marker.setIcon(buildPinIcon(leaflet, p, appearance, index))
    })
    pinSignaturesRef.current = signatures
  }, [mapReady, pinProvinces, cleared, mapRegion, isPremium])

  async function handleSelectOption(question: QuizQuestion, optionIdx: number) {
    if (checking || verdict) return
    setSelectedChoice(optionIdx)
    setChecking(true)
    setVerdict(null)
    setCheckError(false)
    try {
      const response = await fetch('/api/quiz/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ questionId: question.id, choice: optionIdx }),
      })
      if (!response.ok) throw new Error(`Quiz check failed: ${response.status}`)
      const result = (await response.json()) as {
        correct?: boolean
        explanation?: string
      }
      const isCorrect = Boolean(result.correct)
      setVerdict({
        correct: isCorrect,
        explanation:
          result.explanation ||
          (isCorrect
            ? 'Jawabanmu tepat! Terus jelajahi kekayaan budaya Nusantara.'
            : 'Belum tepat, coba amati kembali petunjuk gambar dan konteks budayanya.'),
      })
      playQuizSound(isCorrect)
      if (isCorrect && selectedProvince) {
        onCompleteQuizQuestion(selectedProvince.id, question.id)
      }
    } catch {
      // An unreachable server is not a wrong answer: unlock the options again.
      setSelectedChoice(null)
      setCheckError(true)
    } finally {
      setChecking(false)
    }
  }

  const topProvinces = provinces
    .map((prov) => {
      const { cards = [], questions = [] } = adventures[prov.id] ?? {}
      const done = questions.filter((question) => solved[prov.id]?.includes(question.id)).length
      return {
        id: prov.id,
        name: prov.name,
        image: cards[0]?.image || '',
        alt: cards[0]?.alt || '',
        pct: done && Math.round((done / questions.length) * 100),
      }
    })
    .filter((item) => item.pct > 0)
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 5)

  const filteredProvinces = useMemo(() => {
    const q = koleksiSearch.trim().toLowerCase()
    return provinces.filter((prov) => {
      const reg = regionForProvince(prov.id)
      if (koleksiRegion !== 'all' && reg !== koleksiRegion) return false
      if (!q) return true
      const adv = adventures[prov.id]
      const inName = prov.name.toLowerCase().includes(q) || prov.island.toLowerCase().includes(q)
      const inCards = adv?.cards.some(
        (c) => c.title.toLowerCase().includes(q) || c.label.toLowerCase().includes(q),
      )
      return inName || Boolean(inCards)
    })
  }, [adventures, koleksiRegion, koleksiSearch, provinces])

  const tabHeadings: Record<Exclude<DashboardTab, 'beranda'>, { title: string; text: string }> = {
    koleksi: {
      title: 'Koleksi Budaya Nusantara',
      text: `Jelajahi ensiklopedia mini rumah adat, pakaian tradisional, musik, dan kuliner khas ${provinces.length} provinsi.`,
    },
    profil: {
      title: 'Profil & Pencapaian',
      text: 'Lihat progres belajar, lencana, dan pengaturan akunmu.',
    },
  }

  // The chart covers 30 days at most, so it stays hidden until one has XP.
  const hasChart = recentXp.some((value) => value > 0)
  const { count, span } = CHART_RANGES[timeframe]
  const buckets = Array.from({ length: count }, (_, i) => {
    const end = recentXp.length - (count - 1 - i) * span
    return recentXp.slice(end - span, end).reduce((sum, value) => sum + value, 0)
  })
  const chartPeak = Math.max(...buckets, 1)
  const chartPoints = buckets.map((value, i) => {
    const date = new Date()
    date.setDate(date.getDate() - (count - 1 - i) * span)
    return {
      day: date.toLocaleDateString(
        'id-ID',
        span === 1 ? { weekday: 'short' } : { day: 'numeric', month: 'short' },
      ),
      x: 50 + (500 / (count - 1)) * i,
      y: 210 - (value / chartPeak) * 140,
      label: `${value > 0 ? '+' : ''}${value} XP`,
    }
  })
  // Horizontal tangents: the curve never dips below zero between two points.
  const chartLine = chartPoints.reduce((path, pt, i) => {
    const prev = chartPoints[i - 1]
    if (!prev) return `M ${pt.x} ${pt.y}`
    const mid = (prev.x + pt.x) / 2
    return `${path} C ${mid} ${prev.y}, ${mid} ${pt.y}, ${pt.x} ${pt.y}`
  }, '')
  const activeChartPoint = chartPoints[Math.min(selectedPointIdx, count - 1)]

  const activeAdventure = selectedProvince ? adventures[selectedProvince.id] : null
  const activeHighlight = selectedProvince ? PROVINCE_HIGHLIGHTS[selectedProvince.id] : null
  const activeCard: CultureCard | undefined = activeAdventure?.cards[cardIndex]
  const activeQuestion: QuizQuestion | undefined = activeAdventure?.questions[quizIndex]

  // 10-second countdown per quiz question. Expiry locks the question and
  // treats it as a wrong answer with no XP, so there is no time to look up
  // answers elsewhere.
  useEffect(() => {
    if (modalStep !== 'quiz' || !activeQuestion || verdict || checking) return
    setTimeLeft(10)
    const timer = window.setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          window.clearInterval(timer)
          setVerdict({
            correct: false,
            explanation: 'Waktu habis. Jawabanmu dianggap salah.',
          })
          return 0
        }
        return t - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [modalStep, activeQuestion, verdict, checking])

  return (
    <div className="nusa-dashboard tabular-nums min-h-screen flex flex-col lg:flex-row bg-white selection:bg-rose-100 selection:text-rose-900">
      {/* Toast Notification Container */}
      <div
        className="fixed top-5 right-5 left-5 sm:left-auto z-50 flex flex-col items-end gap-2 pointer-events-none"
        role="status"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`${toast.error ? 'bg-rose-800' : 'bg-[#0D5C46]'} text-white text-sm font-bold px-4 py-3 rounded-2xl shadow-lg flex items-center gap-2`}
          >
            <LucideSvg
              name={toast.error ? 'x' : 'check-circle-2'}
              className="w-4 h-4 text-amber-300 shrink-0"
            />
            <span>{toast.text}</span>
          </div>
        ))}
      </div>

      {/* Mobile Header */}
      <header className="lg:hidden flex items-center justify-between px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-white border-b border-slate-100 sticky top-0 z-30">
        <button
          type="button"
          onClick={onReturnHome}
          className="flex items-center gap-2.5 text-left"
          aria-label="Kembali ke halaman depan Tapak Nusa"
        >
          <NusaBrandPinLogo />
        </button>
        <div className="flex items-center gap-2">
          {streakDays > 0 && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 text-xs font-bold border border-amber-200/60">
              <LucideSvg name="flame" className="w-3.5 h-3.5 text-orange-500" filled /> {streakDays}{' '}
              hari
            </span>
          )}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="w-11 h-11 grid place-items-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
            aria-label="Menu navigasi"
            aria-expanded={mobileMenuOpen}
            aria-controls="dashboard-sidebar"
          >
            <LucideSvg name="menu" className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* LEFT SIDEBAR */}
      <aside
        id="dashboard-sidebar"
        onKeyDown={(event) => {
          if (event.key === 'Escape') setMobileMenuOpen(false)
        }}
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-100 flex flex-col transform ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full invisible'
        } lg:visible lg:translate-x-0 lg:sticky lg:top-0 lg:h-screen transition-[translate,visibility] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] overflow-y-auto shrink-0`}
      >
        <div className="p-5 relative z-10 flex flex-1 flex-col">
          {/* Brand Logo */}
          <div className="flex items-center justify-between mb-8 px-1">
            <button
              type="button"
              onClick={onReturnHome}
              className="cursor-pointer hover:opacity-90 transition text-left"
              title="Kembali ke halaman depan Tapak Nusa"
            >
              <NusaBrandPinLogo />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden w-11 h-11 -mr-2 grid place-items-center rounded-lg text-slate-500 hover:text-slate-700"
              aria-label="Tutup menu"
            >
              <LucideSvg name="x" className="w-5 h-5" />
            </button>
          </div>

          {/* Navigation Links */}
          <Liquid
            className="flex flex-col gap-1.5"
            role="navigation"
            aria-label="Menu Dashboard"
            blur={3}
            contrast={16}
            fill="rgba(255, 255, 255, 0.95)"
            shadow="0 10px 24px -18px rgba(0, 0, 0, 0.08)"
          >
            {(
              [
                ['beranda', 'home', 'Beranda'],
                ['koleksi', 'book-open', 'Koleksi'],
                ['profil', 'user', 'Profil'],
              ] as [DashboardTab, string, string][]
            ).map(([id, icon, label]) => {
              const isActive = activeTab === id
              return (
                <Liquid.Item key={id} observe>
                  <button
                    type="button"
                    onClick={() => switchTab(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={
                      isActive
                        ? 'w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl text-sm font-bold transition-colors duration-150 bg-rose-50 text-[#BE123C]'
                        : 'w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl text-sm font-bold text-slate-600 hover:bg-rose-50/50 hover:text-[#BE123C] transition-colors duration-150'
                    }
                  >
                    <LucideSvg
                      name={icon}
                      className={`w-5 h-5 ${isActive ? 'text-[#BE123C]' : ''}`}
                    />
                    <span>{label}</span>
                  </button>
                </Liquid.Item>
              )
            })}
          </Liquid>

          {/* Misi Hari Ini Card */}
          <button
            type="button"
            onClick={openDailyMissionQuiz}
            className="w-full text-left mt-auto p-4 rounded-2xl bg-[#FEF3C7] border border-amber-200/80 cursor-pointer hover:bg-[#FDE68A]/70 transition-colors duration-150"
          >
            <div className="flex items-center gap-2.5 mb-2.5">
              <div className="w-7 h-7 rounded-full bg-amber-400 flex items-center justify-center text-white shadow-xs">
                <LucideSvg name="star" className="w-4 h-4" filled />
              </div>
              <span className="text-xs font-bold text-amber-800">Misi hari ini</span>
            </div>
            <p className="text-sm font-extrabold text-slate-800 mb-2.5">
              Jawab {dailyTarget} soal budaya
            </p>

            <div className="w-full h-2 bg-white/80 rounded-full overflow-hidden mb-2 p-0.5">
              <div
                className="h-full bg-amber-500 rounded-full"
                style={{ width: `${dailyRatio * 100}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="text-slate-600">
                {Math.min(dailyDone, dailyTarget)} dari {dailyTarget} selesai
              </span>
              <span className="text-orange-800 bg-white/70 px-2 py-0.5 rounded-full">
                {dailyRatio >= 1 ? 'Selesai' : '+15 XP'}
              </span>
            </div>
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <main className="flex-1 min-w-0 p-4 sm:p-5 lg:p-6 lg:px-8 xl:px-10 max-w-[1560px] mx-auto w-full space-y-6 bg-white">
        {/* TOP HEADER ROW: Left (Avatar & Greeting/Headline, sejajar dengan logo Tapak Nusa) & Right (Status Badges) */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-1 xl:min-h-[111px]">
          {activeTab === 'beranda' ? (
            <div className="flex items-center gap-4 sm:gap-5">
              {/* Editable profile picture backed by Cloudflare R2 */}
              <AvatarEdit user={demoUser} onOpenAuth={onOpenAuth} onToast={pushToast} onlineDot />

              {/* Greeting & Headline */}
              <div>
                <p className="text-xs sm:text-sm font-semibold text-slate-500 mb-0.5">
                  Selamat datang{xp > 0 ? ' kembali' : ''}
                  {demoUser ? `, ${demoUser.name}` : ''}!
                </p>
                <h1 className="text-xl sm:text-2xl lg:text-[28px] font-extrabold text-slate-900 tracking-tight leading-tight">
                  {provinces.length} provinsi, {provinces.length} pintu perjalanan.
                </h1>
                <p className="text-pretty text-sm text-slate-600 mt-1 max-w-xl leading-relaxed hidden sm:block">
                  Pilih provinsi mana pun, pelajari tiap pengantar budayanya, lalu uji pemahaman
                  melalui kuis bergambar.
                </p>
              </div>
            </div>
          ) : (
            <div>
              <h1 className="text-xl sm:text-2xl lg:text-[28px] font-extrabold text-slate-900 tracking-tight leading-tight text-balance">
                {tabHeadings[activeTab].title}
              </h1>
              <p className="text-pretty text-sm text-slate-600 mt-1 max-w-xl leading-relaxed">
                {tabHeadings[activeTab].text}
              </p>
            </div>
          )}

          {/* Status Badges on Right */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 shrink-0 self-start xl:self-center">
            {/* Streak Badge (the mobile header already shows it) */}
            {streakDays > 0 && (
              <div className="hidden lg:flex items-center gap-2.5 bg-white px-3.5 py-2 rounded-2xl shadow-card border border-amber-100">
                <div className="w-7 h-7 rounded-full bg-amber-50 flex items-center justify-center">
                  <LucideSvg name="flame" className="w-4 h-4 text-orange-500" filled />
                </div>
                <div className="leading-tight">
                  <span className="text-xs font-extrabold text-slate-800 block">
                    {streakDays} hari
                  </span>
                  <span className="text-[11px] font-medium text-slate-600 block">Api aktif</span>
                </div>
              </div>
            )}
            {/* XP & Level Badge */}
            <div className="flex items-center gap-2.5 bg-white px-3.5 py-2 rounded-2xl shadow-card border border-slate-100">
              <div className="w-7 h-7 rounded-full bg-amber-100 flex items-center justify-center">
                <LucideSvg name="star" className="w-4 h-4 text-amber-600" />
              </div>
              <div className="leading-tight">
                <span className="text-xs font-extrabold text-slate-800 block">{xp} XP</span>
                <span className="text-[11px] font-medium text-slate-600 block">
                  Peringkat Lv. {level.level}
                </span>
              </div>
            </div>

            {!demoUser && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center justify-center min-h-11 bg-[#E11D48] hover:bg-[#BE123C] px-5 rounded-2xl text-sm font-extrabold text-white transition-colors cursor-pointer"
              >
                Masuk
              </button>
            )}

            {/* User Initial Avatar */}
            <button
              type="button"
              onClick={() => switchTab('profil')}
              className="w-11 h-11 rounded-full bg-[#0D5C46] text-white font-extrabold text-sm flex items-center justify-center hover:bg-[#0a4a38] transition-colors cursor-pointer"
              aria-label="Buka profil"
            >
              {displayName.slice(0, 1).toUpperCase()}
            </button>
          </div>
        </div>

        {/* TAB 1: BERANDA (MAIN DASHBOARD) */}
        {activeTab === 'beranda' && (
          <div className="space-y-6">
            {/* HERO SECTION */}
            <section className="relative">
              {/* 4 STAT CARDS + PRIMARY CTA ROW — one liquid-gooey group */}
              <Liquid
                className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3.5 items-stretch"
                blur={6}
                contrast={16}
                fill="#ffffff"
                shadow="0 14px 34px -22px rgba(0, 0, 0, 0.05)"
                filterPadding={36}
              >
                {/* Stat 1: Provinsi */}
                <Liquid.Item observe>
                  <div className="glass rounded-2xl px-4 py-3.5 bg-white border border-slate-100 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-full bg-[#FFD2CB] text-[#E11D48] flex items-center justify-center shrink-0">
                      <LucideSvg name="map-pin" className="w-5 h-5" />
                    </div>
                    <div className="leading-tight">
                      <div className="text-xl sm:text-2xl font-extrabold text-slate-800">
                        {provinces.length}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                        Provinsi
                      </div>
                    </div>
                  </div>
                </Liquid.Item>

                {/* Stat 2: Topik Budaya */}
                <Liquid.Item observe>
                  <div className="glass rounded-2xl px-4 py-3.5 bg-white border border-slate-100 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                      <LucideSvg name="book-open" className="w-5 h-5" />
                    </div>
                    <div className="leading-tight">
                      <div className="text-xl sm:text-2xl font-extrabold text-slate-800">
                        {totalTopics}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                        Topik Budaya
                      </div>
                    </div>
                  </div>
                </Liquid.Item>

                {/* Stat 3: Pencapaian */}
                <Liquid.Item observe>
                  <div className="glass rounded-2xl px-4 py-3.5 bg-white border border-slate-100 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-full bg-[#DDD2F8] text-violet-800 flex items-center justify-center shrink-0">
                      <LucideSvg name="trophy" className="w-5 h-5" />
                    </div>
                    <div className="leading-tight">
                      <div className="text-xl sm:text-2xl font-extrabold text-slate-800">
                        {unlockedBadgesCount}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
                        Pencapaian
                      </div>
                    </div>
                  </div>
                </Liquid.Item>

                {/* Stat 4: Poin */}
                <Liquid.Item observe>
                  <div className="glass rounded-2xl px-4 py-3.5 bg-white border border-slate-100 flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-full bg-[#FDE29F] text-amber-800 flex items-center justify-center shrink-0">
                      <LucideSvg name="star" className="w-5 h-5" filled />
                    </div>
                    <div className="leading-tight">
                      <div className="text-xl sm:text-2xl font-extrabold text-slate-800">
                        {points}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 mt-0.5">Poin</div>
                    </div>
                  </div>
                </Liquid.Item>

                {/* Primary CTA Button: Lanjut Belajar -> */}
                <Liquid.Item observe>
                  <div className="col-span-2 sm:col-span-4 lg:col-span-1 flex items-center relative">
                    <svg
                      className="absolute -top-2.5 -right-1.5 w-6 h-6 text-amber-400 pointer-events-none z-10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      aria-hidden
                    >
                      <line x1="6" y1="12" x2="12" y2="4" />
                      <line x1="12" y1="15" x2="20" y2="10" />
                      <line x1="14" y1="20" x2="22" y2="19" />
                    </svg>
                    <button
                      type="button"
                      onClick={() => openProvinceById(isPremium ? 'aceh' : 'jatim')}
                      className="w-full h-full min-h-[56px] bg-[#E11D48] hover:bg-[#BE123C] text-white font-bold text-sm px-6 py-3.5 rounded-full flex items-center justify-center gap-2.5 transition-[background-color,scale] duration-150 active:scale-[0.98] cursor-pointer"
                    >
                      <span>Lanjut Belajar</span>
                      <LucideSvg name="arrow-right" className="w-4 h-4" />
                    </button>
                  </div>
                </Liquid.Item>
              </Liquid>
            </section>

            {/* INTERACTIVE MAP CARD: PETA EKSPLORASI INDONESIA */}
            <section className="rounded-3xl p-5 sm:p-6 bg-white shadow-card border border-slate-100">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-rose-50 text-[#E11D48] flex items-center justify-center shrink-0 mt-0.5">
                    <LucideSvg name="map" className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-800">
                      Peta Eksplorasi Indonesia
                    </h2>
                    <p className="text-sm text-slate-600 text-pretty">
                      Pilih provinsi untuk melihat detail budaya dan tantangannya.
                      {!isPremium && ' Provinsi berikon kunci khusus pelanggan Premium.'}
                    </p>
                  </div>
                </div>

                {/* Filter Pills */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center gap-1 bg-slate-50 p-1 rounded-full border border-slate-100">
                    {(
                      [
                        ['all', 'Semua'],
                        ['barat', 'Barat'],
                        ['tengah', 'Tengah'],
                        ['timur', 'Timur'],
                      ] as [MapRegion, string][]
                    ).map(([reg, label]) => (
                      <button
                        key={reg}
                        type="button"
                        onClick={() => handleSelectRegion(reg)}
                        aria-pressed={mapRegion === reg}
                        className={
                          mapRegion === reg
                            ? 'px-3.5 min-h-9 pointer-coarse:min-h-11 rounded-full text-xs font-bold bg-[#E11D48] text-white transition-colors cursor-pointer'
                            : 'px-3.5 min-h-9 pointer-coarse:min-h-11 rounded-full text-xs font-bold text-slate-600 hover:bg-white transition-colors cursor-pointer'
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Interactive OpenStreetMap container; province pins are Leaflet
                  markers bound to real coordinates, so they stay anchored while
                  panning and zooming. */}
              <div className="map-card relative w-full h-[400px] sm:h-[460px] lg:h-[500px] xl:h-[520px] rounded-3xl overflow-hidden border border-slate-200 shadow-inner">
                <div
                  ref={mapHostRef}
                  className="map-canvas absolute inset-0"
                  role="region"
                  aria-label="Peta interaktif budaya Indonesia"
                  aria-busy={!mapReady}
                />
                {!mapReady && (
                  <div className="map-loading" aria-hidden>
                    Memuat peta…
                  </div>
                )}

                {/* Map Legend (Selesai, Terbuka, provinsi aktif) */}
                <div className="map-legend">
                  <span>
                    <i className="lg done" />
                    Selesai
                  </span>
                  <span>
                    <i className="lg open" />
                    Terbuka
                  </span>
                  {!isPremium && (
                    <span>
                      <i className="lg locked" />
                      Terkunci
                    </span>
                  )}
                  <span>
                    <i className="lg all" />
                    {provinces.length} provinsi
                  </span>
                </div>

                {/* 6. Attribution */}
                <a
                  className="map-attribution"
                  href="https://www.openstreetmap.org/copyright"
                  target="_blank"
                  rel="noreferrer"
                >
                  © OpenStreetMap contributors
                </a>
              </div>
            </section>

            {/* BOTTOM 2-COLUMN SECTION */}
            {(topProvinces.length > 0 || hasChart) && (
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* LEFT COLUMN: PROVINSI PALING AKTIF */}
                {topProvinces.length > 0 && (
                  <div
                    className={`${hasChart ? 'lg:col-span-5' : 'lg:col-span-12'} rounded-3xl p-5 sm:p-6 bg-white shadow-card border border-slate-100 flex flex-col justify-between`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-500 flex items-center justify-center">
                            <LucideSvg name="trophy" className="w-4 h-4" />
                          </div>
                          <h2 className="text-base font-extrabold text-slate-800">
                            Provinsi Paling Aktif
                          </h2>
                        </div>
                        <button
                          type="button"
                          onClick={() => switchTab('koleksi')}
                          className="min-h-11 shrink-0 text-xs font-bold text-[#BE123C] hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          <span>Lihat Semua</span>
                          <LucideSvg name="arrow-right" className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="space-y-3.5">
                        {topProvinces.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => openProvinceById(item.id)}
                            className="w-full flex items-center gap-3 p-2 rounded-2xl hover:bg-rose-50/60 cursor-pointer transition group text-left"
                          >
                            <span className="w-6 h-6 rounded-full bg-rose-50 text-[#BE123C] font-extrabold text-xs flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <img
                              src={item.image}
                              alt={item.alt}
                              loading="lazy"
                              decoding="async"
                              className="w-12 h-9 rounded-lg object-cover shrink-0 shadow-xs"
                            />
                            <div className="flex-1 min-w-0">
                              <span className="text-xs sm:text-sm font-bold text-slate-800 group-hover:text-[#E11D48] truncate block mb-1.5">
                                {item.name}
                              </span>
                              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-[#0D5C46] rounded-full"
                                  style={{ width: `${item.pct}%` }}
                                />
                              </div>
                            </div>
                            <span className="text-xs sm:text-sm font-extrabold text-slate-700 w-16 shrink-0 flex items-center justify-end gap-1.5">
                              {!isProvinceUnlocked(item.id, isPremium) && (
                                <LucideSvg name="lock" className="w-3.5 h-3.5 text-slate-500" />
                              )}
                              {item.pct}%
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* RIGHT COLUMN: PROGRES BELAJAR ANDA */}
                {hasChart && (
                  <div
                    className={`${topProvinces.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'} rounded-3xl p-5 sm:p-6 bg-white shadow-card border border-slate-100 flex flex-col justify-between`}
                  >
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center">
                          <LucideSvg name="bar-chart-3" className="w-4 h-4" />
                        </div>
                        <h2 className="text-base font-extrabold text-slate-800">
                          Progres Belajar Anda
                        </h2>
                      </div>

                      <select
                        value={timeframe}
                        onChange={(e) => {
                          setTimeframe(e.target.value as '7days' | '30days')
                          setSelectedPointIdx(6)
                        }}
                        aria-label="Rentang waktu progres belajar"
                        className="text-xs pointer-coarse:text-base font-bold text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-xl px-3 min-h-9 pointer-coarse:min-h-11 cursor-pointer transition-colors"
                      >
                        <option value="7days">7 Hari Terakhir</option>
                        <option value="30days">30 Hari Terakhir</option>
                      </select>
                    </div>

                    {/* Smooth Spline Line & Area Chart */}
                    <div className="w-full mt-2">
                      <svg
                        viewBox="0 0 600 250"
                        className="w-full h-auto overflow-visible"
                        role="group"
                        aria-label="Grafik XP per periode"
                      >
                        <defs>
                          <linearGradient id="nusaAreaTealGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#14B8A6" stopOpacity="0.22" />
                            <stop offset="100%" stopColor="#14B8A6" stopOpacity="0.0" />
                          </linearGradient>
                        </defs>

                        {/* Subtle Vertical Grid Lines */}
                        <g stroke="#F1F5F9" strokeWidth="1.5">
                          {chartPoints.map((pt) => (
                            <line key={pt.day} x1={pt.x} y1="30" x2={pt.x} y2="210" />
                          ))}
                        </g>

                        <path
                          d={`${chartLine} L 550 210 L 50 210 Z`}
                          fill="url(#nusaAreaTealGrad)"
                        />
                        <path
                          d={chartLine}
                          fill="none"
                          stroke="#14B8A6"
                          strokeWidth="3.5"
                          strokeLinecap="round"
                        />

                        {/* Interactive Data Points */}
                        <g>
                          {chartPoints.map((pt, idx) => {
                            const isPeak = pt.day === activeChartPoint.day
                            return (
                              <g
                                key={pt.day}
                                className="chart-point"
                                role="button"
                                tabIndex={0}
                                aria-label={`${pt.day}: ${pt.label}`}
                                aria-pressed={isPeak}
                                onClick={() => setSelectedPointIdx(idx)}
                                onKeyDown={(event) => {
                                  if (event.key !== 'Enter' && event.key !== ' ') return
                                  event.preventDefault()
                                  setSelectedPointIdx(idx)
                                }}
                              >
                                {/* Hit area: the whole day column, not a 10px dot */}
                                <rect
                                  x={pt.x - 40}
                                  y="30"
                                  width="80"
                                  height="210"
                                  fill="transparent"
                                />
                                {isPeak && (
                                  <circle
                                    cx={pt.x}
                                    cy={pt.y}
                                    r="11"
                                    fill="#F59E0B"
                                    opacity="0.22"
                                  />
                                )}
                                <circle
                                  cx={pt.x}
                                  cy={pt.y}
                                  r={isPeak ? 6 : 5}
                                  fill={isPeak ? '#F59E0B' : '#FFFFFF'}
                                  stroke={isPeak ? '#FFFFFF' : '#14B8A6'}
                                  strokeWidth={isPeak ? 2.5 : 3}
                                />
                              </g>
                            )
                          })}
                        </g>

                        {/* Floating Tooltip Pill */}
                        <g
                          transform={`translate(${activeChartPoint.x}, ${activeChartPoint.y - 36})`}
                          pointerEvents="none"
                        >
                          <g className="max-sm:[transform:scale(1.7)]">
                            <rect
                              x="-36"
                              y="-14"
                              width="72"
                              height="26"
                              rx="13"
                              fill="#FFFFFF"
                              stroke="#E2E8F0"
                              strokeWidth="1"
                              filter="drop-shadow(0 4px 6px rgba(0,0,0,0.06))"
                            />
                            <text
                              x="0"
                              y="3"
                              textAnchor="middle"
                              fill="#1E293B"
                              fontSize="11"
                              fontWeight="800"
                            >
                              {activeChartPoint.label}
                            </text>
                          </g>
                        </g>

                        {/* X-Axis Labels */}
                        <g
                          className="text-[20px] sm:text-[12px]"
                          fontWeight="700"
                          textAnchor="middle"
                          aria-hidden
                        >
                          {chartPoints.map((pt) => (
                            <text
                              key={pt.day}
                              x={pt.x}
                              y="232"
                              fill={pt.day === activeChartPoint.day ? '#1E293B' : '#64748B'}
                            >
                              {pt.day}
                            </text>
                          ))}
                        </g>
                      </svg>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* BOTTOM ACHIEVEMENT BANNER */}
            {exploredCount > 0 && (
              <section className="relative overflow-hidden rounded-3xl bg-[#FFF8E7] border border-amber-200/60 shadow-card">
                <div className="flex flex-col md:flex-row items-center justify-between gap-4 p-5 sm:px-8 sm:py-5 relative z-10">
                  <div className="flex items-center gap-4 sm:gap-6">
                    {/* Left Scenic Temple Illustration */}
                    <div className="hidden sm:block w-32 h-20 rounded-2xl overflow-hidden shrink-0 relative bg-white">
                      <svg viewBox="0 0 160 100" className="w-full h-full object-cover" aria-hidden>
                        <rect width="160" height="100" fill="#D8EFEA" />
                        <path d="M0 64 Q45 44 95 58 T160 52 L160 100 L0 100 Z" fill="#9AD3C8" />
                        <g transform="translate(42, 8)">
                          <rect x="14" y="64" width="32" height="12" fill="#2D4A46" />
                          <path d="M8 64 L30 55 L52 64 Z" fill="#1E3532" />
                          <path d="M11 55 L30 46 L49 55 Z" fill="#253F3C" />
                          <path d="M14 46 L30 37 L46 46 Z" fill="#1E3532" />
                          <path d="M17 37 L30 29 L43 37 Z" fill="#253F3C" />
                          <path d="M20 29 L30 21 L40 29 Z" fill="#1E3532" />
                          <line x1="30" y1="13" x2="30" y2="21" stroke="#1E3532" strokeWidth="2" />
                        </g>
                        <g transform="translate(92, 34)">
                          <rect x="6" y="40" width="16" height="8" fill="#2D4A46" />
                          <path d="M2 40 L14 34 L26 40 Z" fill="#1E3532" />
                          <path d="M5 34 L14 28 L23 34 Z" fill="#253F3C" />
                        </g>
                        <path d="M0 100 L0 74 Q42 68 78 88 L160 82 L160 100 Z" fill="#2A7560" />
                      </svg>
                    </div>

                    {/* Circular Gold Star Icon */}
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-amber-400 flex items-center justify-center text-white shadow-md shrink-0">
                      <LucideSvg name="star" className="w-6 h-6 sm:w-7 sm:h-7" filled />
                    </div>

                    {/* Motivational Copy */}
                    <div>
                      <h3 className="text-base sm:text-lg font-extrabold text-slate-800">
                        Hebat sekali!
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        Kamu sudah menjelajahi{' '}
                        <span className="font-bold text-[#0D5C46]">{exploredCount} provinsi</span>{' '}
                        sejauh ini! Terus belajar untuk membuka lebih banyak cerita Indonesia.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => switchTab('profil')}
                    className="w-full md:w-auto shrink-0 bg-[#E11D48] hover:bg-[#BE123C] text-white font-bold text-xs sm:text-sm px-6 py-3 rounded-full flex items-center justify-center gap-2 transition-colors min-h-11 cursor-pointer"
                  >
                    <span>Lihat Pencapaian</span>
                    <LucideSvg name="arrow-right" className="w-4 h-4" />
                  </button>
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 2: KOLEKSI BUDAYA */}
        {activeTab === 'koleksi' && (
          <div className="space-y-6">
            <div className="rounded-3xl p-4 sm:p-6 bg-white shadow-card border border-slate-100">
              <div className="mb-6">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="inline-flex items-center gap-1 bg-slate-50 p-1 rounded-full border border-slate-100">
                    {(
                      [
                        ['all', 'Semua'],
                        ['barat', 'Barat'],
                        ['tengah', 'Tengah'],
                        ['timur', 'Timur'],
                      ] as [MapRegion, string][]
                    ).map(([reg, label]) => (
                      <button
                        key={reg}
                        type="button"
                        onClick={() => setKoleksiRegion(reg)}
                        aria-pressed={koleksiRegion === reg}
                        className={
                          koleksiRegion === reg
                            ? 'px-3.5 min-h-9 pointer-coarse:min-h-11 rounded-full text-xs font-bold bg-[#E11D48] text-white'
                            : 'px-3.5 min-h-9 pointer-coarse:min-h-11 rounded-full text-xs font-bold text-slate-600 hover:bg-white'
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="relative flex-1 sm:flex-none">
                    <span className="text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2">
                      <LucideSvg name="search" className="w-4 h-4" />
                    </span>
                    <input
                      type="search"
                      aria-label="Cari provinsi atau budaya"
                      value={koleksiSearch}
                      onChange={(e) => setKoleksiSearch(e.target.value)}
                      placeholder="Cari provinsi atau budaya…"
                      className="pl-9 pr-4 min-h-11 rounded-full bg-slate-50 border border-slate-200 text-sm pointer-coarse:text-base font-medium w-full sm:w-72"
                    />
                  </div>
                </div>
              </div>

              {filteredProvinces.length === 0 && (
                <div className="py-14 text-center" role="status">
                  <p className="text-base font-extrabold text-slate-800">
                    Belum ada yang cocok
                    {koleksiSearch.trim() && ` dengan “${koleksiSearch.trim()}”`}
                  </p>
                  <p className="text-sm text-slate-600 mt-1 mb-4">
                    Coba nama provinsi, pulau, atau jenis budaya seperti “Alat musik”.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setKoleksiSearch('')
                      setKoleksiRegion('all')
                    }}
                    className="min-h-11 px-5 rounded-full border border-rose-200 bg-rose-50 hover:bg-rose-100 text-sm font-bold text-[#BE123C] transition-colors cursor-pointer"
                  >
                    Tampilkan semua provinsi
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredProvinces.map((prov) => {
                  const adv = adventures[prov.id]
                  const firstCard = adv?.cards[0]
                  const secondCard = adv?.cards[1]
                  const reg = regionForProvince(prov.id)
                  const isDone = cleared[prov.id] !== undefined
                  const locked = !isProvinceUnlocked(prov.id, isPremium)
                  return (
                    <button
                      key={prov.id}
                      type="button"
                      onClick={() => openProvinceById(prov.id)}
                      className="text-left rounded-2xl border border-slate-100 overflow-hidden bg-white hover:shadow-md transition-shadow cursor-pointer flex flex-col"
                    >
                      <div className="h-40 overflow-hidden relative w-full bg-slate-100">
                        <img
                          src={firstCard?.image}
                          alt={firstCard?.alt || prov.name}
                          loading="lazy"
                          decoding="async"
                          className={`w-full h-full object-cover${locked ? ' grayscale' : ''}`}
                        />
                        <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-white text-[#0D5C46] text-[11px] font-extrabold">
                          {regionLabelFor(reg)}
                        </span>
                        {locked ? (
                          <span className="absolute top-3 right-3 px-2.5 py-0.5 rounded-full bg-slate-800/90 text-white text-[11px] font-extrabold flex items-center gap-1">
                            <LucideSvg name="lock" className="w-3 h-3" />
                            Premium
                          </span>
                        ) : (
                          isDone && (
                            <span className="absolute top-3 right-3 px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-[11px] font-extrabold">
                              Tuntas
                            </span>
                          )
                        )}
                      </div>
                      <div className="p-4 flex-1 flex flex-col justify-between w-full">
                        <div>
                          <h3 className="font-extrabold text-slate-800 text-base mb-1">
                            {prov.name}
                          </h3>
                          <p className="text-[13px] leading-relaxed text-slate-600 line-clamp-2 mb-3">
                            {adv?.intro}
                          </p>
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-bold text-[#0D5C46] gap-2">
                          <span className="truncate">
                            {firstCard?.title}
                            {secondCard ? ` • ${secondCard.title}` : ''}
                          </span>
                          <span className="shrink-0">{locked ? 'Buka Premium' : 'Pelajari →'}</span>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: PROFIL & PENCAPAIAN */}
        {activeTab === 'profil' && (
          <div className="space-y-6">
            <div className="rounded-3xl p-6 bg-white shadow-card border border-slate-100">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-5 pb-6 border-b border-slate-100">
                <div className="flex flex-col sm:flex-row items-center gap-5">
                  <div className="ring-4 ring-rose-100 rounded-full">
                    <AvatarEdit
                      user={demoUser}
                      onOpenAuth={onOpenAuth}
                      onToast={pushToast}
                      className="w-20 h-20"
                    />
                  </div>
                  <div className="text-center sm:text-left">
                    <h2 className="text-xl font-extrabold text-slate-800">{displayName}</h2>
                    <p className="text-sm text-slate-600 mb-2.5 break-all">
                      {level.title} Tingkat {level.level} •{' '}
                      {demoUser ? demoUser.email : 'Belum masuk akun'}
                    </p>
                    <div className="flex flex-wrap justify-center sm:justify-start gap-2">
                      <span className="px-3 py-1 rounded-full bg-emerald-50 text-[#0D5C46] text-xs font-bold">
                        {clearedCount}/{provinces.length} Provinsi Tuntas
                      </span>
                      <span className="px-3 py-1 rounded-full bg-amber-50 text-amber-700 text-xs font-bold">
                        {unlockedBadgesCount} Lencana Diraih
                      </span>
                      <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold">
                        {xp} XP • {points} Poin
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                  {!isPremium && (
                    <button
                      type="button"
                      onClick={onOpenPremium}
                      className="px-5 min-h-11 rounded-full bg-[#E11D48] hover:bg-[#BE123C] text-white text-sm font-extrabold transition-colors cursor-pointer"
                    >
                      Upgrade Premium
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="px-5 min-h-11 rounded-full border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-[#BE123C] text-sm font-extrabold transition-colors cursor-pointer"
                  >
                    {demoUser ? 'Kelola Akun' : 'Masuk atau daftar'}
                  </button>
                </div>
              </div>

              <h2 className="text-base font-extrabold text-slate-800 mt-6 mb-4">
                Lencana Pencapaian Anda ({unlockedBadgesCount}/{achievements.length})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {achievements.map((b) => (
                  <div
                    key={b.title}
                    className={`p-4 rounded-2xl border text-center ${
                      b.unlocked
                        ? 'bg-amber-50 border-amber-100'
                        : 'bg-slate-50 border-slate-200 border-dashed'
                    }`}
                  >
                    <div
                      className={`w-11 h-11 rounded-full flex items-center justify-center mx-auto mb-2.5 shadow-xs ${
                        b.unlocked ? 'bg-amber-300 text-amber-950' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      <LucideSvg name={b.unlocked ? b.icon : 'lock'} className="w-5 h-5" />
                    </div>
                    <div className="text-sm font-extrabold text-slate-800 mb-1">{b.title}</div>
                    <div className="text-xs text-slate-600 text-pretty">{b.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* INTERACTIVE PROVINCE & PICTURE QUIZ MODAL */}
      {selectedProvince && activeAdventure && (
        <Modal label={`Provinsi ${selectedProvince.name}`} onClose={closeProvinceModal}>
          <div className="bg-white rounded-3xl max-w-xl w-full max-h-[92dvh] overflow-y-auto overscroll-contain shadow-2xl">
            {/* Modal Header Image */}
            <div className="relative h-44 sm:h-52 bg-slate-200 overflow-hidden">
              <img
                src={
                  modalStep === 'quiz' && activeQuestion?.image
                    ? activeQuestion.image
                    : activeCard?.image || undefined
                }
                alt={
                  (modalStep === 'quiz' ? activeQuestion?.alt : activeCard?.alt) ||
                  selectedProvince.name
                }
                decoding="async"
                className="w-full h-full object-cover"
              />

              <button
                type="button"
                onClick={closeProvinceModal}
                className="absolute z-10 top-3 right-3 w-11 h-11 rounded-full bg-black/60 hover:bg-black/75 text-white flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Tutup modal"
              >
                <LucideSvg name="x" className="w-5 h-5" />
              </button>

              {/* The quiz asks about this photo, so nothing may cover it there. */}
              {modalStep === 'story' && (
                <div className="absolute inset-x-0 bottom-0 px-6 pb-4 pt-14 text-white bg-gradient-to-t from-slate-900/90 to-transparent">
                  <span className="text-xs font-bold text-white/90 block mb-0.5">
                    {regionLabelFor(regionForProvince(selectedProvince.id))} •{' '}
                    {selectedProvince.island}
                  </span>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-balance">
                    Provinsi {selectedProvince.name}
                  </h2>
                  <p className="text-[13px] text-white/90 line-clamp-1">
                    {activeHighlight?.tagline ||
                      activeAdventure.cards.map((c) => c.title).join(' • ')}
                  </p>
                </div>
              )}
            </div>

            {/* Modal Body */}
            <div className="p-6">
              {modalStep === 'story' ? (
                <div>
                  {activeCard && (
                    <div className="mb-4">
                      <p className="flex items-center justify-between gap-3 text-xs font-bold text-[#BE123C]">
                        <span>{activeCard.label}</span>
                        <span className="text-slate-600">
                          Cerita {cardIndex + 1} dari {activeAdventure.cards.length}
                        </span>
                      </p>
                      <h3 className="text-lg font-extrabold text-slate-800 mt-1 mb-1.5 text-balance">
                        {activeCard.title}
                      </h3>
                      <p className="text-[15px] text-slate-700 leading-relaxed text-pretty">
                        {activeCard.text}
                      </p>
                      <p className="text-xs text-slate-600 mt-2">
                        Sumber: {activeCard.source}
                        {activeCard.credit &&
                          ` · Foto: ${activeCard.credit.replace(/^foto:?\s*/i, '')}`}
                      </p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-6">
                    {activeAdventure.cards.map((c, idx) => (
                      <button
                        key={c.title}
                        type="button"
                        onClick={() => setCardIndex(idx)}
                        aria-pressed={cardIndex === idx}
                        className={`p-3 min-w-0 rounded-2xl border text-left transition-colors cursor-pointer ${
                          cardIndex === idx
                            ? 'bg-rose-50/70 border-rose-200'
                            : 'bg-slate-50 border-slate-100 hover:bg-slate-100/70'
                        }`}
                      >
                        <span className="text-[11px] font-bold text-slate-600 block truncate">
                          {c.label}
                        </span>
                        <span className="text-xs font-extrabold text-slate-800 mt-0.5 block truncate">
                          {c.title}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5">
                    {cardIndex < activeAdventure.cards.length - 1 ? (
                      <button
                        type="button"
                        onClick={() => setCardIndex((i) => i + 1)}
                        className="px-5 min-h-11 rounded-full text-sm font-bold text-[#BE123C] bg-rose-50 hover:bg-rose-100 transition-colors cursor-pointer"
                      >
                        Cerita Berikutnya →
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={closeProvinceModal}
                        className="px-5 min-h-11 rounded-full text-sm font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        Tutup
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setModalStep('quiz')
                        setQuizIndex(0)
                        setSelectedChoice(null)
                        setVerdict(null)
                        setCheckError(false)
                      }}
                      className="sm:flex-1 min-h-11 bg-[#E11D48] hover:bg-[#BE123C] text-white font-bold text-sm px-6 py-3 rounded-full flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <LucideSvg name="help-circle" className="w-4 h-4" />
                      <span>Mulai kuis, 10 detik per soal</span>
                    </button>
                  </div>
                </div>
              ) : activeQuestion ? (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-extrabold text-amber-900 bg-amber-100 px-3 py-1 rounded-full">
                      Soal {quizIndex + 1} dari {activeAdventure.questions.length}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-xs font-bold text-slate-600">+15 XP & +25 Poin</span>
                      <span
                        className="relative w-11 h-11 shrink-0"
                        role="timer"
                        aria-label={`Waktu tersisa ${timeLeft} detik`}
                      >
                        <svg viewBox="0 0 44 44" className="w-11 h-11 -rotate-90">
                          <circle
                            cx="22"
                            cy="22"
                            r="18"
                            fill="none"
                            stroke="#E2E8F0"
                            strokeWidth="5"
                          />
                          <circle
                            cx="22"
                            cy="22"
                            r="18"
                            fill="none"
                            stroke={timeLeft > 5 ? '#10B981' : timeLeft > 2 ? '#F59E0B' : '#E11D48'}
                            strokeWidth="5"
                            strokeLinecap="round"
                            strokeDasharray={2 * Math.PI * 18}
                            strokeDashoffset={2 * Math.PI * 18 * (1 - timeLeft / 10)}
                            style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.3s ease' }}
                          />
                        </svg>
                        <b className="absolute inset-0 flex items-center justify-center text-sm font-extrabold text-slate-700">
                          {timeLeft}
                        </b>
                      </span>
                    </span>
                  </div>

                  <h2 className="text-lg font-extrabold text-slate-800 mb-3 text-pretty">
                    {activeQuestion.q}
                  </h2>

                  <p className="text-[13px] text-slate-600 mb-4 text-pretty">
                    Dilarang menggunakan AI atau mencari jawaban dari sumber lain selama kuis
                    berlangsung.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                    {activeQuestion.options.map((opt, idx) => {
                      const isChosen = selectedChoice === idx
                      const stateClass =
                        isChosen && verdict
                          ? verdict.correct
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                            : 'border-rose-400 bg-rose-50 text-rose-800'
                          : 'border-slate-200 enabled:hover:border-[#E11D48] bg-slate-50/70 enabled:hover:bg-rose-50/50 text-slate-700'

                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => void handleSelectOption(activeQuestion, idx)}
                          disabled={Boolean(verdict) || checking}
                          className={`p-3.5 rounded-2xl border-2 text-left text-sm font-bold transition-colors flex items-center gap-2.5 ${
                            verdict ? 'cursor-default' : 'cursor-pointer'
                          } ${stateClass}`}
                        >
                          <span className="w-6 h-6 rounded-full bg-white border border-slate-200 flex items-center justify-center text-xs font-extrabold text-slate-500 shrink-0">
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span>{opt}</span>
                        </button>
                      )
                    })}
                  </div>

                  {checking && (
                    <div
                      className="p-3.5 rounded-2xl text-sm font-bold mb-3 bg-slate-100 text-slate-700"
                      role="status"
                    >
                      Memeriksa jawaban…
                    </div>
                  )}

                  {checkError && (
                    <div
                      className="p-3.5 rounded-2xl text-sm font-bold mb-3 bg-amber-100 text-amber-950"
                      role="alert"
                    >
                      Jawaban belum bisa diperiksa. Periksa koneksi, lalu pilih jawabanmu lagi.
                    </div>
                  )}

                  {verdict && (
                    <div
                      ref={revealOnMount}
                      role="status"
                      className={`p-3.5 rounded-2xl text-sm font-bold mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                        verdict.correct
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      <span>
                        {verdict.correct && 'Tepat sekali, +15 XP dan +25 poin. '}
                        {verdict.explanation}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {quizIndex < activeAdventure.questions.length - 1 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setQuizIndex((i) => i + 1)
                              setSelectedChoice(null)
                              setVerdict(null)
                            }}
                            className="px-5 min-h-11 rounded-full bg-[#E11D48] hover:bg-[#BE123C] text-white cursor-pointer font-bold transition-colors"
                          >
                            Soal Berikutnya →
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={closeProvinceModal}
                            className="px-5 min-h-11 rounded-full bg-[#E11D48] hover:bg-[#BE123C] text-white cursor-pointer font-bold transition-colors"
                          >
                            Selesai
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => setModalStep('story')}
                      className="min-h-11 text-sm font-bold text-slate-600 hover:text-[#BE123C] cursor-pointer transition-colors"
                    >
                      ← Kembali ke cerita
                    </button>
                  </div>
                </div>
              ) : (
                <p className="py-6 text-center text-sm text-slate-600">
                  Kuis untuk provinsi ini belum tersedia.
                </p>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
