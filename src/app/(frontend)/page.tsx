import { loadSiteContent } from '@/lib/content'
import TapakNusa from './tapak-nusa'

// Rendered once at build time and served as a static asset (see
// scripts/static-home.mjs), so visits never hit the Worker CPU limit. Content
// edited in the admin appears after the next `build:worker` + `deploy:worker`.
export const dynamic = 'force-static'

export default async function HomePage() {
  const content = await loadSiteContent()
  return <TapakNusa content={content} />
}
