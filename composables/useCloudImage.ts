import { computed, onMounted, shallowRef, watch } from 'vue'
import { cloudImage, cloudPage, localImage } from '~/shared/utils/cloud-image'
import { r2Delivery } from '~/shared/utils/delivery'
import { releaseImage } from '~/shared/utils/image-object'

// The caller controls visibility. Withholding the URL also prevents cloud
// descriptors, ZIP ranges and fallback reads from starting offscreen.
export function useCloudImage(src: () => string | null | undefined) {
  const prepared = shallowRef<{ url: string, src: string }>()
  onMounted(() => {
    watch(src, (url, _, cleanup) => {
      prepared.value = undefined
      if (!url || !cloudPage(url)) return
      const controller = new AbortController()
      void cloudImage(url, controller.signal).catch(() => url).then(result => {
        if (controller.signal.aborted) releaseImage(result)
        else prepared.value = { url, src: result }
      })
      cleanup(() => {
        controller.abort()
        releaseImage(prepared.value?.src)
      })
    }, { immediate: true, flush: 'post' })
  })
  // WebKit reports a native error for an empty img.src. Mount the image only
  // when its real URL is ready, never with a placeholder or a previous page.
  const actual = computed(() => {
    const url = src()
    if (!url || !cloudPage(url)) return url || undefined
    return prepared.value?.url === url ? prepared.value.src : undefined
  })
  const fallback = shallowRef<string>()
  watch(src, () => { fallback.value = undefined })
  function tryLocal() {
    const url = src()
    if (!url || fallback.value || !actual.value || actual.value.includes('&local=1')) return false
    if (r2Delivery(url)) fallback.value = localImage(url)
    else if (/^\/api\/novels\/[^/]+\/cover\?[^#]*[?&]delivery=r2(?:&|$)/.test(url)) fallback.value = url + '&local=1'
    return !!fallback.value
  }
  return { actual: computed(() => fallback.value || actual.value), tryLocal }
}
