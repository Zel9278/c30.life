import { createFederation, importJwk, type Context, type Message } from "@fedify/fedify"
import { WorkersKvStore, WorkersMessageQueue } from "@fedify/cfworkers"
import { Accept, Announce, Article, Create, Delete, EmojiReact, Endpoints, Follow, Image, Like, Note, Person, PUBLIC_COLLECTION, Undo, Update } from "@fedify/vocab"
import { type Frontmatter, isPublicPost, isScheduledPost, parseFrontmatter, publishAtTime } from "../src/lib/blog/frontmatter"
import { blogTimeMs } from "../src/lib/blog/format"
import { renderBlogMarkdown } from "../src/lib/blog/markdown"
import { toFediverseHtml } from "./content"
import { postIdOf, receiveAnnounce, receiveNote, receiveReaction, removeInteraction, summarize, updateNote } from "./interactions"
import { isValidPostId } from "../src/lib/blog/posts"
import { escapeHtml } from "../src/noscript/html"
import { configure, getConsoleSink } from "@logtape/logtape"
import { Temporal } from "temporal-polyfill"

interface Env {
  BLOG_BUCKET: R2Bucket
  BLOG_VIEWS: KVNamespace
  AP_QUEUE: Queue
  AP_LOCAL?: string
  AP_LOCAL_ORIGIN?: string
  /** Local tests only: Pages dev server for paths Fedify does not handle. */
  AP_LOCAL_SITE_UPSTREAM?: string
  AP_PRIVATE_JWK: string
}

// Production routes only /ap/* and well-known paths here. A local test origin
// fronts the whole site, so hand everything else to the Pages dev server.
function siteUpstream(env: Env) {
  const upstream = env.AP_LOCAL === "1" ? env.AP_LOCAL_SITE_UPSTREAM : undefined
  if (!upstream) return undefined
  return (req: Request) => {
    const url = new URL(req.url)
    const target = new URL(url.pathname + url.search, upstream)
    const headers = new Headers(req.headers)
    headers.set("X-Forwarded-Host", url.host)
    headers.set("X-Forwarded-Proto", "https")
    // Fedify adjusts headers (Vary) on the fallback response, so hand back a mutable copy.
    return fetch(new Request(target, { method: req.method, headers, body: req.body, redirect: "manual" }))
      .then(res => new Response(res.body, res))
  }
}

const apOrigin = (env: Env) => env.AP_LOCAL === "1" ? env.AP_LOCAL_ORIGIN ?? "http://127.0.0.1:8787" : "https://c30.life"
const siteOrigin = (env: Env) => env.AP_LOCAL === "1" ? env.AP_LOCAL_ORIGIN ?? "http://127.0.0.1:8788" : "https://c30.life"
const followersPrefix = "_ap/followers/"

// Fedify reports dropped activities only through LogTape; surface them in local tests.
let localLogging: Promise<void> | undefined
const configureLocalLogging = (env: Env) => env.AP_LOCAL === "1" ? localLogging ??= configure({
  sinks: { console: getConsoleSink() },
  loggers: [
    { category: "fedify", sinks: ["console"], lowestLevel: "debug" },
    { category: ["logtape", "meta"], sinks: ["console"], lowestLevel: "error" },
  ],
}) : undefined

async function followerKey(id: URL) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id.href))
  return followersPrefix + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("")
}

// Blog dates are written in JST, with or without a time of day.
function publishedAt(date?: string) {
  // "2025-01-05" is JST midnight; "2025-01-05 14:30" carries the posting time (JST).
  const time = date ? blogTimeMs(date) : Number.NaN
  return Number.isFinite(time) ? Temporal.Instant.fromEpochMilliseconds(time) : null
}

// Many servers drop inline <img>, so the images travel as attachments (Mastodon shows four).
function imageAttachments(html: string, cover: string | undefined, link: URL) {
  const images = new Map<string, string>()
  const add = (src: string, alt = "") => {
    try {
      const url = new URL(src, link)
      if ((url.protocol === "https:" || url.protocol === "http:") && !images.has(url.href)) images.set(url.href, alt)
    } catch {}
  }
  if (cover) add(cover)
  for (const [, src, alt] of html.matchAll(/<img src="([^"]+)" alt="([^"]*)"/g)) {
    add(src.replaceAll("&amp;", "&"), alt.replaceAll("&quot;", "\"").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"))
  }
  return [...images].slice(0, 4).map(([url, alt]) => new Image({ url: new URL(url), name: alt || null }))
}

// `updated` marks an edit; servers such as Mastodon and OxyInbox ignore an Update without it.
// A scheduled post's publication time is more precise than its calendar date.
function scheduledAt(data: Frontmatter) {
  const time = publishAtTime(data)
  return time !== null && Number.isFinite(time) ? Temporal.Instant.fromEpochMilliseconds(time) : null
}

function note(env: Env, id: string, { data, content }: { data: Frontmatter; content: string }, updated?: Date) {
  const origin = apOrigin(env)
  const actor = new URL("/ap/blog", origin)
  const link = new URL("/blog/" + id, siteOrigin(env))
  // Same Markdown pipeline as the noscript page (static mode: allow-listed HTML only),
  // then reduced to markup that Fediverse servers render consistently.
  const { html } = renderBlogMarkdown(content, { mode: "static", outline: false })
  // A blog post is an Article.
  return new Article({
    id: new URL("/ap/posts/" + id, origin), attribution: actor, to: PUBLIC_COLLECTION,
    name: data.title || id,
    published: scheduledAt(data) ?? publishedAt(data.date), url: link,
    updated: updated ? Temporal.Instant.fromEpochMilliseconds(updated.getTime()) : null,
    // The title travels in `name` and the link in `url`; Misskey and Mastodon append the URL themselves.
    content: (data.description ? "<p>" + escapeHtml(data.description) + "</p>" : "") + toFediverseHtml(html, link),
    attachments: imageAttachments(html, data.image, link),
  })
}

function federation(env: Env) {
  const origin = apOrigin(env)
  const actor = new URL("/ap/blog", origin)
  const fed = createFederation<Env>({
    origin, kv: new WorkersKvStore(env.BLOG_VIEWS),
    queue: new WorkersMessageQueue(env.AP_QUEUE), manuallyStartQueue: true,
    // Local federation tests resolve peers such as oxinbox.test to container IPs.
    allowPrivateAddress: env.AP_LOCAL === "1",
  })
  fed.setNodeInfoDispatcher("/ap/nodeinfo/2.1", () => ({
    software: { name: "c30-life-blog", version: "1.0.0", homepage: new URL("/blog", siteOrigin(env)) },
    protocols: ["activitypub"],
    usage: { users: { total: 1, activeHalfyear: 1, activeMonth: 1 }, localPosts: 0, localComments: 0 },
  }))
  fed.setActorDispatcher("/ap/{identifier}",async (ctx, id) => {
    if (id !== "blog") return null
    const [key] = await ctx.getActorKeyPairs(id)
    return new Person({
      id: actor, preferredUsername: id, name: "c30.life Blog", url: new URL("/blog", siteOrigin(env)),
      icon: new Image({ url: new URL("/c30.png", siteOrigin(env)) }),
      inbox: ctx.getInboxUri(id), endpoints: new Endpoints({ sharedInbox: ctx.getInboxUri() }), followers: ctx.getFollowersUri(id), outbox: ctx.getOutboxUri(id),
      publicKey: key.cryptographicKey,
    })
  }).setKeyPairsDispatcher(async (_, id) => {
    if (id !== "blog") return []
    const jwk = JSON.parse(env.AP_PRIVATE_JWK)
    return [{
      privateKey: await importJwk(jwk, "private"),
      publicKey: await importJwk({ kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", key_ops: ["verify"] }, "public"),
    }]
  })
  fed.setObjectDispatcher(Article, "/ap/posts/{id}", async (_, { id }) => {
    if (!isValidPostId(id)) return null
    const file = await env.BLOG_BUCKET.get(id + ".md")
    if (!file) return null
    const post = parseFrontmatter(await file.text())
    return isPublicPost(post.data) ? note(env, id, post) : null
  })
  fed.setFollowersDispatcher("/ap/{identifier}/followers", async (_, id, cursor) => {
    if (id !== "blog" || cursor === null) return null
    const list = await env.BLOG_BUCKET.list({
      prefix: followersPrefix, cursor: cursor === "first" ? undefined : cursor, limit: 100, include: ["customMetadata"],
    })
    return { items: list.objects.map(({ customMetadata: m }) => ({
      id: new URL(m!.actor), inboxId: new URL(m!.inbox),
    })), nextCursor: list.truncated ? list.cursor : null }
  }).setFirstCursor((_, id) => id === "blog" ? "first" : null)
  fed.setOutboxDispatcher("/ap/{identifier}/outbox", async (_, id, cursor) => {
    if (id !== "blog" || cursor === null) return null
    const list = await env.BLOG_BUCKET.list({ prefix: "_ap/published/", limit: 50, cursor: cursor === "first" ? undefined : cursor })
    const items = []
    for (const file of list.objects) {
      const postId = file.key.slice("_ap/published/".length)
      const source = await env.BLOG_BUCKET.get(postId + ".md")
      if (!source) continue
      const post = parseFrontmatter(await source.text())
      if (isPublicPost(post.data)) items.push(new Create({ actor, to: PUBLIC_COLLECTION, object: note(env, postId, post) }))
    }
    return { items, nextCursor: list.truncated ? list.cursor : null }
  }).setFirstCursor((_, id) => id === "blog" ? "first" : null)
  const findPost = (object: URL | null) => postIdOf(object, origin, siteOrigin(env))
  fed.setInboxListeners("/ap/{identifier}/inbox", "/ap/inbox")
    .on(Follow, async (ctx, follow) => {
      const skip = (reason: string) => {
        if (env.AP_LOCAL === "1") console.warn("Follow ignored:", reason, follow.id?.href)
      }
      if (!follow.id || follow.objectId?.href !== actor.href) return skip("object " + follow.objectId?.href)
      const remote = await follow.getActor(ctx)
      if (!remote?.id || !remote.inboxId || remote.id.href !== follow.actorId?.href) {
        return skip("actor " + remote?.id?.href + " inbox " + remote?.inboxId?.href)
      }
      await env.BLOG_BUCKET.put(await followerKey(remote.id), follow.id.href, {
        customMetadata: { actor: remote.id.href, inbox: remote.inboxId.href },
      })
      await ctx.sendActivity({ identifier: "blog" }, remote, new Accept({ actor, object: follow, id: new URL("#accept-" + encodeURIComponent(follow.id.href), actor) }))
    })
    .on(Undo, async (ctx, undo) => {
      if (!undo.actorId || !undo.objectId) return
      const key = await followerKey(undo.actorId)
      const current = await env.BLOG_BUCKET.get(key)
      if (current && await current.text() === undo.objectId.href) await env.BLOG_BUCKET.delete(key)
      // Otherwise it may undo a reaction or boost.
      else await removeInteraction(env.BLOG_BUCKET, undo.objectId, undo.actorId)
    })
    .on(Like, async (ctx, like) => {
      const postId = findPost(like.objectId)
      if (postId) await receiveReaction(ctx, env.BLOG_BUCKET, like, postId)
    })
    .on(EmojiReact, async (ctx, react) => {
      const postId = findPost(react.objectId)
      if (postId) await receiveReaction(ctx, env.BLOG_BUCKET, react, postId)
    })
    .on(Announce, async (ctx, announce) => {
      const postId = findPost(announce.objectId)
      if (postId) await receiveAnnounce(ctx, env.BLOG_BUCKET, announce, postId)
    })
    .on(Create, async (ctx, create) => {
      const object = await create.getObject(ctx)
      if (object instanceof Note) await receiveNote(ctx, env.BLOG_BUCKET, object, create.actorId, findPost)
    })
    .on(Update, async (ctx, update) => {
      const object = await update.getObject(ctx)
      if (object instanceof Note) await updateNote(ctx, env.BLOG_BUCKET, object, update.actorId, findPost)
    })
    .on(Delete, async (_, del) => {
      await removeInteraction(env.BLOG_BUCKET, del.objectId, del.actorId)
    })
    .onError((_, error) => console.error("ActivityPub inbox error:", error))
  return fed
}

// R2 notifications are at-least-once. Read current visibility, and reuse the
// same activity ID when retrying a partially queued delivery.
async function publish(ctx: Context<Env>, id: string) {
  const env = ctx.data
  const origin = apOrigin(env)
  const actor = new URL("/ap/blog", origin)
  const bucket = env.BLOG_BUCKET
  const marker = "_ap/published/" + id
  const [source, previous] = await Promise.all([bucket.get(id + ".md"), bucket.get(marker)])
  const prior = await previous?.text()
  const post = source && parseFrontmatter(await source.text())
  const data = post && post.data
  const objectId = new URL("/ap/posts/" + id, origin)
  // A scheduled post is delivered by the cron trigger once its publishAt passes.
  const scheduledKey = "_ap/scheduled/" + id
  const at = data && isScheduledPost(data) ? publishAtTime(data) : null
  if (at !== null && Number.isFinite(at)) {
    await bucket.put(scheduledKey, id, { customMetadata: { at: String(at) } })
  } else {
    await bucket.delete(scheduledKey)
  }
  if (!source || !data || !isPublicPost(data)) {
    if (!prior) return
    await ctx.sendActivity({ identifier: "blog" }, "followers", new Delete({
      id: new URL("#delete-" + prior, objectId), actor, object: objectId, to: PUBLIC_COLLECTION,
    }))
    await bucket.delete(marker)
    return
  }
  if (prior === source.version) return
  const Activity = prior ? Update : Create
  // Receivers drop activity IDs they have seen, so Create and Update need distinct IDs.
  // A local forced resend gets a unique one, since the same version may already have been sent.
  const suffix = prior === "local-force-update" ? "-" + Date.now() : ""
  await ctx.sendActivity({ identifier: "blog" }, "followers", new Activity({
    id: new URL((prior ? "#update-" : "#version-") + source.version + suffix, objectId), actor, to: PUBLIC_COLLECTION,
    object: note(env, id, post, prior ? source.uploaded : undefined),
  }))
  await bucket.put(marker, source.version)
}

type Change = { bucket: string; object: { key: string } }
export default {
  async fetch(req, env) {
    await configureLocalLogging(env)
    const url = new URL(req.url)
    if (url.pathname === "/ap/blog" && req.headers.get("Accept")?.includes("text/html")) {
      return Response.redirect(siteOrigin(env) + "/blog", 302)
    }
    // Local tests have no R2 event notifications, so enqueue the same message by hand.
    // ?as=update sends Update even for a post that was never delivered (refreshes remote caches).
    const trigger = env.AP_LOCAL === "1" && /^\/ap\/_local\/publish\/([A-Za-z0-9_-]+)$/.exec(url.pathname)
    if (trigger) {
      if (req.method !== "POST") return new Response("Use POST", { status: 405 })
      const id = trigger[1]
      if (url.searchParams.get("as") === "update") {
        const marker = "_ap/published/" + id
        await env.BLOG_BUCKET.put(marker, "local-force-update")
      }
      await env.AP_QUEUE.send({ bucket: "c30-life-blog", object: { key: id + ".md" } } satisfies Change)
      return new Response("Queued " + id + "\n", { status: 202 })
    }
    // Reactions, boosts, replies and quotes for the blog page (same origin as the site).
    const interactions = /^\/ap\/posts\/([A-Za-z0-9_-]+)\/interactions$/.exec(url.pathname)
    if (interactions && req.method === "GET") {
      if (!isValidPostId(interactions[1])) return new Response("Not found", { status: 404 })
      return Response.json(await summarize(env.BLOG_BUCKET, interactions[1]), {
        headers: { "Cache-Control": "public, max-age=30" },
      })
    }
    const site = siteUpstream(env)
    const article = site &&/^\/blog\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)
    if (article && req.headers.get("Accept")?.match(/application\/(activity\+json|ld\+json)/i)) {
      return new Response(null, { status: 302, headers: { Location: apOrigin(env) + "/ap/posts/" + article[1], Vary: "Accept" } })
    }
    return federation(env).fetch(req, { contextData: env, ...(site && { onNotFound: site, onNotAcceptable: site }) })
  },
  // Every few minutes: queue scheduled posts whose publishAt has passed. publish()
  // removes the marker once the post is public, so a failed run is retried next time.
  async scheduled(_, env) {
    const now = Date.now()
    let cursor: string | undefined
    do {
      const list = await env.BLOG_BUCKET.list({ prefix: "_ap/scheduled/", cursor, include: ["customMetadata"] })
      for (const object of list.objects) {
        const id = object.key.slice("_ap/scheduled/".length)
        if (isValidPostId(id) && Number(object.customMetadata?.at) <= now) {
          await env.AP_QUEUE.send({ bucket: "c30-life-blog", object: { key: id + ".md" } } satisfies Change)
        }
      }
      cursor = list.truncated ? list.cursor : undefined
    } while (cursor)
  },
  async queue(batch, env) {
    await configureLocalLogging(env)
    const fed = federation(env)
    const queue = new WorkersMessageQueue(env.AP_QUEUE)
    for (const msg of batch.messages) {
      const body = msg.body
      try {
        if ("bucket" in body) {
          const key = body.object?.key ?? ""
          const id = key.slice(0, -3)
          if (body.bucket === "c30-life-blog" && key.endsWith(".md") && isValidPostId(id)) {
            await publish(fed.createContext(new URL(apOrigin(env)), env), id)
          }
        } else {
          // WorkersMessageQueue wraps Fedify messages with ordering-key metadata.
          const { message } = await queue.processMessage(body)
          await fed.processQueuedTask(env, message as Message)
        }
        msg.ack()
      } catch (error) {
        console.error("ActivityPub queue error:", error)
        msg.retry()
      }
    }
  },
} satisfies ExportedHandler<Env, Message | Change | object>

