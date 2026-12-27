import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-svh max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="text-4xl font-bold tracking-tight text-balance text-[#0b4938]">
        Halaman ini tidak ada di peta
      </h1>
      <p className="mt-3 text-base text-pretty text-slate-600">
        Alamatnya mungkin salah ketik atau halamannya sudah dipindahkan.
      </p>
      <Link
        className="mt-7 inline-flex min-h-11 items-center rounded-full bg-[#df2029] px-6 font-bold text-white transition-colors hover:bg-[#b9151d]"
        href="/"
      >
        Kembali ke beranda
      </Link>
    </main>
  )
}
