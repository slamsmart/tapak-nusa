import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { getPlatformProxy } from 'wrangler'

// Cloudflare serves files in the assets directory without starting the Worker,
// so the prerendered home page and everything it loads cost no Worker CPU time
// (Payload needs far more than the 10 ms the Workers Free plan allows).
const built = path.resolve('.next/server/app')
const assets = path.resolve('.open-next/assets')
// `.open-next` is wiped by every build; keep downloads so rebuilds are quick.
const cache = path.resolve('.cache/media')
const mediaUrl = '/api/media/file/'

const html = fs.readFileSync(path.join(built, 'index.html'), 'utf8')
const files = [
  ...new Set(
    [...html.matchAll(/\/api\/media\/file\/([^"'\\?\s)&<]+)/g)].map((match) =>
      decodeURIComponent(match[1]),
    ),
  ),
]
if (!files.length)
  throw new Error('Prerendered home page references no media: refusing to ship it.')

const target = path.join(assets, mediaUrl)
fs.mkdirSync(target, { recursive: true })
fs.mkdirSync(cache, { recursive: true })

const { env, dispose } = await getPlatformProxy({ configPath: './wrangler.jsonc' })
try {
  // R2 keys carry a per-upload folder (`<uuid>/<filename>`) recorded on the row.
  const { results } = await env.DB.prepare('select filename, _objectkey from media').all()
  const keys = new Map(
    results.map((row) => [row.filename, path.posix.join(row._objectkey ?? '', row.filename)]),
  )
  const queue = [...files]
  const download = async () => {
    for (let name = queue.pop(); name; name = queue.pop()) {
      if (path.basename(name) !== name) throw new Error(`Unexpected media name: ${name}`)
      const cached = path.join(cache, name)
      const key = keys.get(name) ?? name
      const head = await env.MEDIA_BUCKET.head(key)
      if (!head) throw new Error(`Missing in R2: ${key}`)
      // A re-uploaded file keeps its name, so compare the size and upload time.
      const stat = fs.statSync(cached, { throwIfNoEntry: false })
      if (stat?.size !== head.size || stat.mtime < head.uploaded) {
        const object = await env.MEDIA_BUCKET.get(key)
        fs.writeFileSync(cached, Buffer.from(await object.arrayBuffer()))
      }
      // The widest slot is the 576px modal, so 1280px covers 2x screens. The R2
      // original stays untouched; keep it when re-encoding would not be smaller.
      const original = fs.readFileSync(cached)
      const small = await sharp(original, { failOn: 'none' })
        .rotate()
        .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
        .toBuffer()
      fs.writeFileSync(path.join(target, name), small.length < original.length ? small : original)
    }
  }
  await Promise.all(Array.from({ length: 6 }, download))
} finally {
  await dispose()
}

fs.copyFileSync(path.join(built, 'index.html'), path.join(assets, 'index.html'))
fs.copyFileSync(
  path.join(built, 'manifest.webmanifest.body'),
  path.join(assets, 'manifest.webmanifest'),
)
console.log(`Static home page ready with ${files.length} media files`)
