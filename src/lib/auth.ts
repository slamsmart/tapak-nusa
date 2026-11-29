import type { Payload } from 'payload'

import type { User } from '@/payload-types'

/**
 * Registration collects only email + password, so the required display name is
 * derived from the email local part ("budi.santoso@…" → "Budi Santoso").
 * Always returns 1–60 characters, matching the users.name field constraint.
 */
export function displayNameFromEmail(email: string): string {
  const localPart = email.split('@')[0] ?? ''
  const name = localPart
    .split(/[._+-]+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((word) => (/^\d+$/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ')
    .slice(0, 60)
    .trim()
  return name || 'Penjelajah'
}

/**
 * Trusted server lookup of a public user by email. Auth routes run before any
 * session exists, so this must use overrideAccess: true (the same trusted-server
 * pattern as content loading and quiz grading). Returns null when absent.
 */
export async function findUserByEmail(payload: Payload, email: string): Promise<User | null> {
  const result = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
  })
  return (result.docs[0] as User | undefined) ?? null
}
