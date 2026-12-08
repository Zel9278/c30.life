// ブログ表示用の整形ヘルパー。Worker でもブラウザでも同じ結果になるよう
// toLocaleDateString / Intl に頼らず手で組み立てる

const JST_OFFSET_MS = 9 * 60 * 60 * 1000

// 記事の日時 (frontmatter の date / publishAt) をミリ秒にする。タイムゾーンの無いものは日本時間
//   "2025-01-05"        → 日本時間の 0:00
//   "2025-01-05 14:30"  → 日本時間の 14:30 ("T" 区切り・秒付きも可)
//   それ以外 (Z や +09:00 付きなど) は Date.parse に任せる。読めなければ NaN
export function blogTimeMs(date: string): number {
  const value = date.trim()
  const local =
    /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?$/.exec(value)
  if (local) return Date.parse(`${local[1]}T${local[2] ?? "00:00"}+09:00`)
  return Date.parse(value)
}

// 時刻まで書かれた日時か ("2025-01-05" だけなら false)
function hasTime(value: string): boolean {
  return /^\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ]\d{1,2}:\d{2}/.test(value)
}

const pad = (n: number) => String(n).padStart(2, "0")

// "2025-01-05" → "2025年1月5日"、"2025-01-05 14:30" → "2025年1月5日 14:30" (日本時間)
export function formatDateJa(date: string): string {
  const value = date.trim()
  if (!value) return ""

  const ymd = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/)
  const toLabel = (m: RegExpMatchArray) =>
    `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日`

  // 日付だけ (時刻なし) なら Date を通さずそのまま使う
  if (ymd && ymd[0].length === value.length) return toLabel(ymd)

  // 時刻付きなどは日本時間に直して出す
  const time = blogTimeMs(value)
  if (Number.isNaN(time)) return ymd ? toLabel(ymd) : value
  const jst = new Date(time + JST_OFFSET_MS)
  const day = `${jst.getUTCFullYear()}年${jst.getUTCMonth() + 1}月${jst.getUTCDate()}日`
  return hasTime(value)
    ? `${day} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`
    : day
}

// <time datetime> 用。日付だけなら YYYY-MM-DD、時刻付きなら YYYY-MM-DDTHH:mm+09:00 (日本時間)
export function toDatetimeAttr(date: string): string | undefined {
  const value = date.trim()
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?!\d)/)
  if (!match) return undefined
  if (match[0].length === value.length) return match[0]

  const time = blogTimeMs(value)
  if (Number.isNaN(time)) return match[0]
  const jst = new Date(time + JST_OFFSET_MS)
  const day = `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}`
  return hasTime(value)
    ? `${day}T${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}+09:00`
    : day
}

// 1234567 → "1,234,567" (toLocaleString("ja-JP") と同じ区切り)
export function formatNumber(value: number): string {
  const n = Number.isFinite(value) ? Math.trunc(value) : 0
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

// 本文の文字数 (コードブロック・URL・記法・空白を除く)。BlogPost.vue と同じ数え方
export function countCharacters(content: string): number {
  return content
    .replace(/^---[\s\S]*?---\n?/, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`]+`/g, "")
    .replace(/[#*_[\]()!>-]/g, "")
    .replace(/https?:\/\/[^\s]+/g, "")
    .replace(/\s/g, "").length
}

// 読了目安 (500 文字/分、最低 1 分)
export function readingMinutes(characters: number): number {
  return Math.max(1, Math.ceil(characters / 500))
}
