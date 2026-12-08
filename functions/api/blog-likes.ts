import { isPublicPost } from "../../src/lib/blog/frontmatter.ts"
import { getPost, isValidPostId } from "../../src/lib/blog/posts.ts"

interface Env {
  BLOG_BUCKET: R2Bucket
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const { method } = request
  if (!["GET", "PUT", "DELETE"].includes(method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, PUT, DELETE" } })
  }
  const id = new URL(request.url).searchParams.get("id") ?? ""
  const token = request.headers.get("X-Like-Token") ?? ""
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token)) {
    return new Response(null, { status: 400 })
  }
  const bucket = env.BLOG_BUCKET
  const post = isValidPostId(id) && await getPost(bucket, id)
  if (!post || !isPublicPost(post.meta)) return new Response(null, { status: 404 })

  const prefix = `likes/${id}/`
  const key = prefix + token
  if (method === "PUT") await bucket.put(key, "")
  if (method === "DELETE") await bucket.delete(key)

  let count = 0
  let liked = false
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor })
    count += page.objects.length
    liked ||= page.objects.some((object) => object.key === key)
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return Response.json({ count, liked }, { headers: { "Cache-Control": "no-store" } })
}
