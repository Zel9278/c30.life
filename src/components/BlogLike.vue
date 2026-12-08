<script setup lang="ts">
import { onMounted, ref } from "vue"

const props = defineProps<{ postId: string }>()
const state = ref<{ count: number; liked: boolean } | null>(null)
const busy = ref(false)
const failed = ref(false)
let token = ""

async function sync(method: "GET" | "PUT" | "DELETE") {
  if (busy.value) return
  busy.value = true
  failed.value = false
  try {
    const response = await fetch(`/api/blog-likes?id=${encodeURIComponent(props.postId)}`, {
      method,
      headers: { "X-Like-Token": token },
    })
    if (!response.ok) throw new Error("Like request failed")
    state.value = await response.json()
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  const key = `blog-like:${props.postId}`
  token = crypto.randomUUID()
  try {
    token = localStorage.getItem(key) || token
    localStorage.setItem(key, token)
  } catch { /* Keep the token for this visit when storage is unavailable. */ }
  void sync("GET")
})
</script>

<template>
  <button
    type="button"
    :disabled="busy"
    :aria-pressed="state?.liked ?? false"
    class="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 rounded-lg text-sm disabled:opacity-60"
    :class="state?.liked ? 'text-pink-400' : 'text-neutral-300'"
    @click="sync(failed || !state ? 'GET' : state.liked ? 'DELETE' : 'PUT')"
  >
    <span aria-hidden="true">{{ state?.liked ? "♥" : "♡" }}</span>
    いいね <span aria-live="polite">{{ state?.count }}</span>
    <span v-if="failed">（再読み込み）</span>
  </button>
</template>
