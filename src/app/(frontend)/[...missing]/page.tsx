import { notFound } from 'next/navigation'

// With two root layouts (frontend and payload) Next cannot pick one for an
// unmatched URL and falls back to its own English 404, so match it here.
export default function MissingPage() {
  notFound()
}
