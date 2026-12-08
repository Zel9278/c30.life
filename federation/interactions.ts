// Fediverse reactions, boosts, replies and quotes on blog posts.
//
// Stored in the private blog R2 bucket:
//   _ap/interactions/<postId>/<key>   one record per interaction (JSON body, kind in customMetadata)
//   _ap/interaction-index/<key>       activity/note ID -> record path, so Undo/Delete can find it
// Undo, Delete and Update are only honoured from the actor who created the record.

import {
  type Actor, type Announce, Emoji, type EmojiReact, isActor, type Like, type Note, PUBLIC_COLLECTION,
} from "@fedify/vocab"
import type { Context } from "@fedify/fedify"

const RECORDS = "_ap/interactions/"
const INDEX = "_ap/interaction-index/"
const MAX_CONTENT = 20_000

export type InteractionKind = "reaction" | "announce" | "reply" | "quote"

export interface InteractionActor {
  id: string
  name: string
  handle: string
  icon: string | null
  url: string
}

export interface InteractionRecord {
  kind: InteractionKind
  actor: InteractionActor
  /** reaction: emoji text or :shortcode:, null for a plain Like/favourite */
  reaction?: string | null
  /** reaction: custom emoji image */
  emoji?: string | null
  /** reply / quote */
  id?: string
  url?: string
  published?: string | null
  content?: string
  summary?: string | null
}

/** Who reacted or boosted, shown on hover. Capped per entry; `count` stays exact. */
export interface Reactor {
  name: string
  handle: string
  icon: string | null
}

const MAX_REACTORS = 30

export interface InteractionSummary {
  reactions: { reaction: string | null; emoji: string | null; count: number; actors: Reactor[] }[]
  announces: number
  announcers: Reactor[]
  replies: InteractionRecord[]
  quotes: InteractionRecord[]
}

async function hash(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("")
}

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&#39;")

const httpsUrl = (url: URL | null | undefined) => url && url.protocol === "https:" ? url.href : null

/** Returns the blog post ID if `object` is one of our posts (Note ID or article URL). */
export function postIdOf(object: URL | null | undefined, apOrigin: string, siteOrigin: string) {
  if (!object) return null
  const match = (object.origin === new URL(apOrigin).origin && /^\/ap\/posts\/([A-Za-z0-9_-]+)$/.exec(object.pathname)) ||
    (object.origin === new URL(siteOrigin).origin && /^\/blog\/([A-Za-z0-9_-]+)\/?$/.exec(object.pathname))
  return match ? match[1] : null
}

type Loader = Pick<Context<unknown>, "documentLoader" | "contextLoader">

async function describeActor(actor: Actor | null, ctx: Loader): Promise<InteractionActor | null> {
  if (!actor?.id) return null
  const username = actor.preferredUsername?.toString() ?? ""
  const icon = await actor.getIcon(ctx).catch(() => null)
  const iconUrl = icon?.url instanceof URL ? icon.url : icon?.url?.href ?? null
  const url = actor.url instanceof URL ? actor.url : actor.url?.href ?? null
  return {
    id: actor.id.href,
    name: actor.name?.toString() || username || actor.id.href,
    handle: username ? "@" + username + "@" + actor.id.host : actor.id.href,
    icon: httpsUrl(iconUrl),
    url: httpsUrl(url) ?? actor.id.href,
  }
}

async function emojiMap(object: Like | EmojiReact | Note, ctx: Loader) {
  const emojis = new Map<string, string>()
  for await (const tag of object.getTags(ctx)) {
    if (!(tag instanceof Emoji) || !tag.name) continue
    const icon = await tag.getIcon(ctx).catch(() => null)
    const url = httpsUrl(icon?.url instanceof URL ? icon.url : icon?.url?.href)
    if (url) emojis.set(tag.name.toString().replace(/^:|:$/g, ""), url)
  }
  return emojis
}

async function put(bucket: R2Bucket, postId: string, key: string, indexIds: string[], record: InteractionRecord) {
  const path = RECORDS + postId + "/" + key
  // Reactions and boosts are summarized from the listing alone (R2 metadata is limited to 2 KB).
  const customMetadata: Record<string, string> = {
    kind: record.kind, actor: record.actor.id,
    // Percent-encoded: metadata travels as HTTP headers in R2's S3 API.
    name: encodeURIComponent(record.actor.name.slice(0, 80)), handle: encodeURIComponent(record.actor.handle.slice(0, 200)),
  }
  if (record.actor.icon && record.actor.icon.length <= 800) customMetadata.icon = encodeURIComponent(record.actor.icon)
  if (record.kind === "reaction") {
    customMetadata.reaction = record.reaction ?? ""
    if (record.emoji) customMetadata.emoji = record.emoji
  }
  await bucket.put(path, JSON.stringify(record), { customMetadata })
  for (const id of indexIds) {
    await bucket.put(INDEX + await hash(id), path, { customMetadata: { actor: record.actor.id } })
  }
}

/** Removes the record that `objectId` (an activity or note ID) points to, if `actorId` created it. */
export async function removeInteraction(bucket: R2Bucket, objectId: URL | null, actorId: URL | null) {
  if (!objectId || !actorId) return false
  const indexKey = INDEX + await hash(objectId.href)
  const index = await bucket.get(indexKey)
  if (!index || index.customMetadata?.actor !== actorId.href) return false
  await bucket.delete([await index.text(), indexKey])
  return true
}

export async function receiveReaction<T>(ctx: Context<T>, bucket: R2Bucket, reaction: Like | EmojiReact, postId: string) {
  if (!reaction.id) return
  const actor = await describeActor(await reaction.getActor(ctx), ctx)
  if (!actor || actor.id !== reaction.actorId?.href) return
  // Misskey puts the reaction in `content` (also on Like); a plain Like/favourite has none.
  const text = reaction.content?.toString().trim() || null
  const shortcode = text && /^:([^:\s]+?)(?:@[^:\s]*)?:$/.exec(text)?.[1]
  const emoji = shortcode ? (await emojiMap(reaction, ctx)).get(shortcode) ?? null : null
  const label = shortcode ? ":" + shortcode + ":" : text
  const key = await hash(actor.id + "\n" + (label ?? ""))
  await put(bucket, postId, key, [reaction.id.href], { kind: "reaction", actor, reaction: label, emoji })
}

export async function receiveAnnounce<T>(ctx: Context<T>, bucket: R2Bucket, announce: Announce, postId: string) {
  if (!announce.id) return
  const actor = await describeActor(await announce.getActor(ctx), ctx)
  if (!actor || actor.id !== announce.actorId?.href) return
  await put(bucket, postId, await hash(actor.id + "\nannounce"), [announce.id.href], { kind: "announce", actor })
}

/** Stores a public reply to, or quote of, one of our posts. Returns false if `note` is neither. */
export async function receiveNote<T>(
  ctx: Context<T>, bucket: R2Bucket, note: Note, actorId: URL | null, findPost: (url: URL | null) => string | null,
) {
  if (!note.id || !actorId || note.attributionId?.href !== actorId.href) return false
  const replyTo = findPost(note.replyTargetId)
  const quoteOf = findPost(note.quoteId) ?? findPost(note.quoteUrl)
  const postId = replyTo ?? quoteOf
  if (!postId) return false
  const audience = [...note.toIds, ...note.ccIds].map(id => id.href)
  if (!audience.includes(PUBLIC_COLLECTION.href)) return false

  const author = await note.getAttribution(ctx)
  const actor = await describeActor(isActor(author) ? author : null, ctx)
  if (!actor || actor.id !== actorId.href) return false

  // Custom emoji appear as :shortcode: text with Emoji tags; inline them as https images.
  const emojis = await emojiMap(note, ctx)
  const content = (note.content?.toString() ?? "").slice(0, MAX_CONTENT).replace(/:([A-Za-z0-9_+-]+):/g, (whole, name: string) => {
    const url = emojis.get(name)
    return url ? "<img class=\"emoji\" src=\"" + escapeHtml(url) + "\" alt=\":" + escapeHtml(name) + ":\">" : whole
  })
  const url = note.url instanceof URL ? note.url : note.url?.href ?? null
  await put(bucket, postId, await hash(note.id.href), [note.id.href], {
    kind: replyTo ? "reply" : "quote",
    actor,
    id: note.id.href,
    url: httpsUrl(url) ?? note.id.href,
    published: note.published?.toString() ?? null,
    content,
    summary: note.summary?.toString() || null,
  })
  return true
}

/** Applies an edit to a reply/quote we already stored. New notes arrive via Create, not Update. */
export async function updateNote<T>(
  ctx: Context<T>, bucket: R2Bucket, note: Note, actorId: URL | null, findPost: (url: URL | null) => string | null,
) {
  if (!note.id || !actorId) return
  const index = await bucket.head(INDEX + await hash(note.id.href))
  if (index?.customMetadata?.actor !== actorId.href) return
  await receiveNote(ctx, bucket, note, actorId, findPost)
}

function decodeMeta(value: string | undefined) {
  try {
    return value ? decodeURIComponent(value) : ""
  } catch {
    return ""
  }
}

export async function summarize(bucket: R2Bucket, postId: string): Promise<InteractionSummary> {
  const reactions = new Map<string, InteractionSummary["reactions"][number]>()
  const notes: string[] = []
  const announcers: Reactor[] = []
  const legacy: Promise<void>[] = []
  let announces = 0
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const list = await bucket.list({ prefix: RECORDS + postId + "/", cursor, include: ["customMetadata"] })
    for (const { key, customMetadata: meta } of list.objects) {
      const reactor: Reactor = {
        name: decodeMeta(meta?.name) || meta?.actor || "",
        handle: decodeMeta(meta?.handle) || meta?.actor || "",
        icon: decodeMeta(meta?.icon) || null,
      }
      // Records saved before the metadata carried the handle: read the body for it.
      if (!meta?.handle && (meta?.kind === "announce" || meta?.kind === "reaction")) {
        legacy.push(bucket.get(key).then(async object => {
          const actor = object && (JSON.parse(await object.text()) as InteractionRecord).actor
          if (actor) Object.assign(reactor, { name: actor.name, handle: actor.handle, icon: actor.icon })
        }).catch(() => {}))
      }
      if (meta?.kind === "announce") {
        announces++
        if (announcers.length < MAX_REACTORS) announcers.push(reactor)
      }
      else if (meta?.kind === "reply" || meta?.kind === "quote") notes.push(key)
      else if (meta?.kind === "reaction") {
        const label = meta.reaction ?? ""
        const entry = reactions.get(label) ?? { reaction: label || null, emoji: null, count: 0, actors: [] }
        entry.count++
        if (entry.actors.length < MAX_REACTORS) entry.actors.push(reactor)
        entry.emoji ??= meta.emoji ?? null
        reactions.set(label, entry)
      }
    }
    if (!list.truncated) break
    cursor = list.cursor
  }

  await Promise.all(legacy)
  const records = await Promise.all(notes.slice(0, 200).map(async key => {
    const object = await bucket.get(key)
    return object ? JSON.parse(await object.text()) as InteractionRecord : null
  }))
  const byDate = (a: InteractionRecord, b: InteractionRecord) => (a.published ?? "").localeCompare(b.published ?? "")
  const present = records.filter((record): record is InteractionRecord => record !== null).sort(byDate)
  return {
    reactions: [...reactions.values()].sort((a, b) => b.count - a.count),
    announces,
    announcers,
    replies: present.filter(record => record.kind === "reply"),
    quotes: present.filter(record => record.kind === "quote"),
  }
}
