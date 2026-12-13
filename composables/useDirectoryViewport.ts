import type { ObjectDirective } from 'vue'

// A title can have thousands of rows. Keep every link, button and label in the
// document for Find, keyboard and assistive tech, but only mount the animated
// SVGs in the first screen and within a screen of the reader.
export function useDirectoryViewport() {
  const visible = shallowReactive(new Set<string>())
  const ids = new WeakMap<Element, string>()
  const all = ref(false)
  let observer: IntersectionObserver | undefined
  function nearby(id: string, index: number) {
    return index < 20 || all.value || visible.has(id)
  }
  const vDirectoryRow: ObjectDirective<HTMLElement, string> = {
    mounted(el, { value }) {
      if (!window.IntersectionObserver) { all.value = true; return }
      observer ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          const id = ids.get(entry.target)
          if (!id) continue
          if (entry.isIntersecting) visible.add(id)
          else visible.delete(id)
        }
      }, { rootMargin:'780px 0px' })
      ids.set(el, value)
      observer.observe(el)
    },
    beforeUnmount(el, { value }) {
      ids.delete(el)
      visible.delete(value)
      observer?.unobserve(el)
    }
  }
  onScopeDispose(() => observer?.disconnect())

  // These links always leave the directory. They don't need a reactive
  // active-route subscription or a prefetch observer per chapter.
  const router = useRouter()
  function openReader(event: MouseEvent) {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const href = (event.currentTarget as HTMLAnchorElement).getAttribute('href')
    if (!href) return
    event.preventDefault()
    return router.push(href)
  }
  return { vDirectoryRow, nearby, openReader }
}
