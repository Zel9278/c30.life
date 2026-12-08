import { ref } from "vue"

type Theme = "system" | "light" | "dark"
const key = "c30-theme"
const systemDark = window.matchMedia("(prefers-color-scheme: dark)")
const normalize = (value: string | null): Theme =>
  value === "light" || value === "dark" ? value : "system"

export const theme = ref<Theme>("system")
export const resolvedTheme = ref<"light" | "dark">("dark")

function apply() {
  resolvedTheme.value = theme.value === "system"
    ? (systemDark.matches ? "dark" : "light")
    : theme.value
  document.documentElement.dataset.theme = resolvedTheme.value
  document.querySelector('meta[name="theme-color"]')?.setAttribute(
    "content", resolvedTheme.value === "dark" ? "#0a0a0a" : "#fffaf5",
  )
}

export function setTheme(value: Theme) {
  theme.value = value
  apply()
  try { localStorage.setItem(key, value) } catch { /* Storage may be disabled. */ }
}

try { theme.value = normalize(localStorage.getItem(key)) } catch { /* Use the system preference. */ }
apply()
systemDark.addEventListener("change", apply)
window.addEventListener("storage", (event) => {
  if (event.key !== key && event.key !== null) return
  theme.value = normalize(event.newValue)
  apply()
})
