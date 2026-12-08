<script setup lang="ts">
import { computed, defineComponent, h, onMounted, type PropType, ref } from "vue"
import { formatDateJa } from "@/lib/blog/format.ts"
import { sanitizeRemoteHtml } from "@/lib/blog/sanitize.ts"

// federation/interactions.ts の InteractionSummary と同じ形
interface Actor {
  id: string
  name: string
  handle: string
  icon: string | null
  url: string
}
interface Post {
  kind: "reply" | "quote"
  actor: Actor
  id: string
  url: string
  published: string | null
  content: string
  summary: string | null
}
interface Reactor {
  name: string
  handle: string
  icon?: string | null
}
interface Summary {
  reactions: {
    reaction: string | null
    emoji: string | null
    count: number
    actors?: Reactor[]
  }[]
  announces: number
  announcers?: Reactor[]
  replies: Post[]
  quotes: Post[]
}

const props = defineProps<{ postId: string }>()

// 一覧は API 側で最大 30 人まで。残りは「ほか◯人」にまとめる
function reactorLabel(actors: Reactor[] | undefined, count: number) {
  const names = (actors ?? []).map((actor) => actor.handle)
  const rest = count - names.length
  return names.join("、") + (rest > 0 ? ` ほか${rest}人` : "")
}

// ホバー・フォーカスで出す一覧 (aria-label と同じ内容を目で見える形にしたもの)
const ReactorList = defineComponent({
  props: {
    actors: { type: Array as PropType<Reactor[]>, default: () => [] },
    count: { type: Number, required: true },
  },
  setup(listProps) {
    return () => {
      const actors = listProps.actors ?? []
      if (!actors.length) return null
      const rest = listProps.count - actors.length
      return h(
        "span",
        { class: "reactor-list", "aria-hidden": "true" },
        [
          ...actors.map((actor) =>
            h("span", { class: "reactor", key: actor.handle, title: actor.name }, [
              actor.icon
                ? h("img", {
                    class: "reactor-icon",
                    src: actor.icon,
                    alt: "",
                    loading: "lazy",
                    referrerpolicy: "no-referrer",
                  })
                : h(
                    "span",
                    { class: "reactor-icon reactor-icon-empty" },
                    Array.from(actor.name || "?")[0],
                  ),
              h("span", { class: "reactor-handle" }, actor.handle),
            ]),
          ),
          rest > 0 ? h("span", { class: "reactor-more" }, `ほか${rest}人`) : null,
        ],
      )
    }
  },
})
const summary = ref<Summary | null>(null)

const posts = computed(() =>
  summary.value
    ? [...summary.value.replies, ...summary.value.quotes].sort((a, b) =>
        (a.published ?? "").localeCompare(b.published ?? ""),
      )
    : [],
)
const hasAny = computed(
  () =>
    !!summary.value &&
    (summary.value.reactions.length > 0 ||
      summary.value.announces > 0 ||
      posts.value.length > 0),
)

onMounted(async () => {
  try {
    const response = await fetch(
      `/ap/posts/${encodeURIComponent(props.postId)}/interactions`,
    )
    // 連合用 Worker の無い環境 (Vite の開発サーバーなど) では何も出さない
    if (response.ok && response.headers.get("content-type")?.includes("json")) {
      summary.value = await response.json()
    }
  } catch {
    // 反応が読めなくても記事の表示は続ける
  }
})
</script>

<template>
  <section
    v-if="hasAny && summary"
    class="mt-8 pt-4 border-t-2 border-neutral-700"
    aria-labelledby="fediverse-reactions-title"
  >
    <h2 id="fediverse-reactions-title" class="text-lg font-bold mb-3">
      Fediverse の反応
    </h2>

    <div
      v-if="summary.reactions.length || summary.announces"
      class="flex flex-wrap gap-2 mb-4"
    >
      <span
        v-for="item in summary.reactions"
        :key="item.reaction ?? ''"
        class="reaction-chip relative inline-flex items-center gap-1 px-2 py-1 bg-neutral-800 rounded-lg text-sm"
        tabindex="0"
        :aria-label="`${item.reaction ?? 'いいね'} ${item.count}件: ${reactorLabel(item.actors, item.count)}`"
      >
        <img
          v-if="item.emoji"
          :src="item.emoji"
          :alt="item.reaction ?? ''"
          class="h-5 w-auto"
          loading="lazy"
          referrerpolicy="no-referrer"
        />
        <span v-else-if="item.reaction" aria-hidden="true">{{
          item.reaction
        }}</span>
        <span v-else aria-hidden="true">♥</span>
        <span>{{ item.count }}</span>
        <ReactorList :actors="item.actors" :count="item.count" />
      </span>
      <span
        v-if="summary.announces"
        class="reaction-chip relative inline-flex items-center gap-1 px-2 py-1 bg-neutral-800 rounded-lg text-sm"
        tabindex="0"
        :aria-label="`リノート ${summary.announces}件: ${reactorLabel(summary.announcers, summary.announces)}`"
      >
        <span aria-hidden="true">🔁</span>
        リノート {{ summary.announces }}
        <ReactorList :actors="summary.announcers" :count="summary.announces" />
      </span>
    </div>

    <ul v-if="posts.length" class="space-y-3">
      <li
        v-for="post in posts"
        :key="post.id"
        class="p-3 bg-neutral-800 rounded-lg"
      >
        <div class="flex items-center gap-2 mb-2 min-w-0">
          <img
            v-if="post.actor.icon"
            :src="post.actor.icon"
            alt=""
            class="w-8 h-8 rounded-full shrink-0 object-cover"
            loading="lazy"
            referrerpolicy="no-referrer"
          />
          <span
            v-else
            class="w-8 h-8 rounded-full shrink-0 bg-neutral-600 text-neutral-200 text-sm font-bold inline-flex items-center justify-center"
            aria-hidden="true"
            >{{ Array.from(post.actor.name || "?")[0] }}</span
          >
          <div class="min-w-0 flex-1">
            <a
              :href="post.actor.url"
              target="_blank"
              rel="noopener noreferrer"
              class="font-bold hover:underline break-words"
              >{{ post.actor.name }}</a
            >
            <div class="text-xs text-neutral-400 truncate">
              {{ post.actor.handle }}
            </div>
          </div>
          <span
            class="text-xs px-1.5 py-0.5 rounded bg-neutral-700 text-neutral-300 shrink-0"
            >{{ post.kind === "reply" ? "返信" : "引用" }}</span
          >
        </div>
        <details v-if="post.summary">
          <summary class="cursor-pointer text-sm text-neutral-300">
            {{ post.summary }}
          </summary>
          <div
            class="fediverse-post text-sm break-words [overflow-wrap:anywhere] mt-2"
            v-html="sanitizeRemoteHtml(post.content)"
          />
        </details>
        <div
          v-else
          class="fediverse-post text-sm break-words [overflow-wrap:anywhere]"
          v-html="sanitizeRemoteHtml(post.content)"
        />
        <a
          :href="post.url"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-block mt-2 text-xs text-neutral-400 hover:underline"
          >{{ post.published ? formatDateJa(post.published) : "元の投稿" }}</a
        >
      </li>
    </ul>
  </section>
</template>

<style scoped>
.reaction-chip {
  cursor: default;
}
.reaction-chip:focus-visible {
  outline: 2px solid rgb(96 165 250);
  outline-offset: 2px;
}
.reaction-chip :deep(.reactor-list) {
  display: none;
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 20;
  min-width: 12rem;
  max-width: min(20rem, 80vw);
  max-height: 16rem;
  overflow-y: auto;
  padding: 0.5rem;
  border-radius: 0.5rem;
  background: var(--reactor-bg, rgb(23 23 23));
  border: 1px solid var(--reactor-border, rgb(64 64 64));
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.35);
  flex-direction: column;
  gap: 0.375rem;
  text-align: left;
}
.reaction-chip:hover :deep(.reactor-list),
.reaction-chip:focus-within :deep(.reactor-list) {
  display: flex;
}
.reaction-chip :deep(.reactor) {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}
.reaction-chip :deep(.reactor-icon) {
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 9999px;
  object-fit: cover;
  flex-shrink: 0;
}
.reaction-chip :deep(.reactor-icon-empty) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgb(82 82 82);
  color: rgb(229 229 229);
  font-size: 0.75rem;
  font-weight: 700;
}
.reaction-chip :deep(.reactor-handle) {
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.reaction-chip :deep(.reactor-more) {
  font-size: 0.75rem;
  opacity: 0.7;
}

.fediverse-post :deep(p) {
  margin: 0.25rem 0;
}
.fediverse-post :deep(a) {
  color: rgb(96 165 250);
}
.fediverse-post :deep(img.emoji) {
  display: inline;
  height: 1.25em;
  width: auto;
  vertical-align: -0.2em;
}
</style>

<style>
[data-theme="light"] .reaction-chip .reactor-list {
  --reactor-bg: #fffaf4;
  --reactor-border: #ead9c6;
  box-shadow: 0 4px 16px rgb(120 80 40 / 0.15);
}
</style>
