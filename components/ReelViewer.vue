<script setup lang="ts">
import { computed, ref, shallowRef, watch, onMounted, onBeforeUnmount } from 'vue'
import ReelDiscovery from './ReelDiscovery.vue'
import { useReelFeed } from '~/composables/useReelFeed'
import { useReelPlayer } from '~/composables/useReelPlayer'
import { useReelSaves } from '~/composables/useReelSaves'
import { reelLink, reelTarget, reelTime, reelOrderLabels, reelTagTarget, reelTagKey, reelTags, withReelTags, reelDownloadLabel, type ReelFilters, type ReelTarget } from '~/shared/utils/reels'
import { useReelTagPress } from '~/composables/useReelTagPress'

const props = defineProps<{ site?: string; name?: string; slug?: string }>()
const source = ref(props.site || '')
const route = useRoute()
const router = useRouter()
const { active, index, entries, track, busy, error, limited, more, related, endpoint, owner, sourceName,
  filters, downloaded, collectionShelf, target, filterCount, go, load, scroll, move, patchEntries, grid, explore, playAt, showGrid,
  blocks, blockedCreator, blockedTag } = useReelFeed(source, props.slug)
const { dialog: blockDialog, users: blockedUsers, blocked, loading: blockLoading, updating: blockUpdating, problem: blockProblem } = blocks
const userBlocked = computed(() => !!active.value && blocked.value.has(active.value.username.toLowerCase()))
const blockLabel = computed(() => (userBlocked.value ? 'Unblock @' : 'Block @') + active.value?.username)
const { notify, notice, picker, shelves, remembered, saving, loading, shelfError, loadShelves, select,
  save, createShelf, removed, manageError, manage, request, toggleDownload } = useReelSaves(endpoint, source, entries, patchEntries)
const removing = computed(() => removed.value?.clips.some(clip => saving.has(clip.id)))
const removalTitle = computed(() => {
  const many = (removed.value?.clips.length || 0) > 1
  return removed.value?.action === 'remove' ? (many ? 'Remove clips?' : 'Remove clip?') : (many ? 'Delete downloads?' : 'Delete download?')
})
const panel = ref<'search' | 'filters'>()
const discovery = ref<InstanceType<typeof ReelDiscovery>>()
const tagMenu = shallowRef<{ tag: string; anchor: HTMLElement }>()
const covered = computed(() => !!panel.value || !!picker.value || !!blockDialog.value || !!tagMenu.value || !!removed.value)
const { root, paused, muted, clean, fill, quality, elapsed, duration, seeking, waiting, problem, canExpand, fullscreen,
  lowData, preloadNearby, videoClass, localPlayback, attach, updateTime, updateStatus, toggleSound, togglePlay, seek, scrub, retry,
  changeQuality, expand, autoFlip, turned, toggleAutoFlip } = useReelPlayer(computed(() => grid.value ? undefined : active.value), covered, notify)
const press = useReelTagPress(root, (tag, anchor) => {
  blockProblem.value = ''
  tagMenu.value = { tag, anchor }
})
const selectedTag = computed(() => {
  if (!tagMenu.value) return
  const key = reelTagKey(tagMenu.value.tag)
  return (discovery.value?.picked ?? reelTags(target.value)).find(tag => reelTagKey(tag) === key)
})
const menuBlocked = computed(() => !!tagMenu.value && blocks.blockedTags.value.has(reelTagKey(tagMenu.value.tag)))
watch(router.currentRoute, () => { tagMenu.value = undefined })
function searchByTag(combine: boolean) {
  if (!tagMenu.value) return
  const { tag } = tagMenu.value
  if (discovery.value) {
    if (combine) discovery.value.toggleTag(selectedTag.value || tag)
    else discovery.value.searchTag(tag)
  } else {
    const next = combine ? reelTagTarget(target.value, tag, true) : reelTarget('tags', tag, target.value.order)
    void go(next, filters.value)
  }
  tagMenu.value = undefined
}
const name = computed(() => props.name || sourceName.value || 'Reels')
const sourceLink = computed(() => reelLink(source.value, props.slug || target.value.mode === 'clip' ? reelTarget() : target.value, true, filters.value))
const creatorLink = (username: string) => reelLink(source.value, withReelTags(reelTarget('creator', username, target.value.order), reelTags(target.value)), false, filters.value)
const newName = ref(''), creating = ref(false), privateShelf = ref(true)
const expanded = ref(false), tagStrip = ref<HTMLElement>()
const counts = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const dates = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const scope = computed(() => {
  if (props.slug) return downloaded.value ? 'Downloads' : 'Saved'
  const { mode, q, order } = target.value
  if (mode === 'creator') return '@' + q
  if (mode === 'tags') return '#' + q.split(',').join(' #')
  if (mode === 'clip') return 'Clip'
  if (mode === 'explore') return order === 'trending' ? 'Explore' : reelOrderLabels[order]
  return q
})
const shelf = computed(() => active.value?.local.shelf || collectionShelf.value || remembered.value)
const library = computed(() => ({ path: '/library', query: { media: 'REELS', library: shelf.value?.id } }))
const bookmarkLabel = computed(() => {
  const item = active.value
  if (!item) return ''
  if (item.local.saved) return 'Remove saved clip'
  const action = item.local.shelf ? 'Save clip from ' : 'Bookmark '
  return action + '@' + item.username + (shelf.value ? ' in ' + shelf.value.name : ' in library')
})
const downloadLabel = computed(() => active.value ? reelDownloadLabel(active.value) : '')
const downloadFilterLabel = computed(() => downloaded.value ? 'Show all saved clips' : 'Show downloads only')
const progress = computed(() => duration.value ? Math.min(100, elapsed.value / duration.value * 100) + '%' : '0%')
const atEnd = computed(() => !!active.value && index.value === entries.value.length - 1)
const media = (id: string, variant: string) => endpoint.value + '/media/' + encodeURIComponent(id) + '?quality=' + variant
const localFile = (id?: string) => '/api/manga/pages/' + encodeURIComponent(id || '') + '/media'
useHead({
  title: () => name.value + ' · ' + (grid.value && !props.slug ? 'Explore' : scope.value) + ' — Inkrail',
  meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content' },
    { name: 'theme-color', content: '#060609' }, { name: 'referrer', content: 'no-referrer' }]
})
function leave() {
  if (window.history.state?.back) router.back()
  else void router.replace(props.slug ? library.value : '/sources')
}
function apply(next: ReelTarget, selection: ReelFilters, saved: boolean) {
  panel.value = undefined
  void go(next, selection, saved)
}
function toggleClean() {
  if (!active.value || problem.value) return
  clean.value = !clean.value
  expanded.value = false
}
function bookmark() {
  const clip = active.value
  if (!clip) return
  if (clip.local.saved) request([clip], 'remove')
  else void select(clip, false)
}
async function changeBlock(value: string, block: boolean, isTag = false) {
  const menu = tagMenu.value
  if (await blocks.change(value, block, isTag)) {
    if (menu === tagMenu.value) tagMenu.value = undefined
    if (!grid.value) notify((block ? 'Blocked ' : 'Unblocked ') + (isTag ? '#' : '@') + value)
  }
}
function keydown(event: KeyboardEvent) {
  if (covered.value || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
  const el = event.target as HTMLElement
  if (el.closest('input,textarea,select,dialog,[contenteditable=true]')) return
  if ((event.key === ' ' || event.key === 'Enter') && el.closest('a,button')) return
  if (grid.value && event.key !== '/' && event.key !== 'Escape') return
  switch (event.key.toLowerCase()) {
    case 'arrowdown': case 'pagedown': move(1); break
    case 'arrowup': case 'pageup': move(-1); break
    case 'arrowleft': seek(elapsed.value - 5); break
    case 'arrowright': seek(elapsed.value + 5); break
    case 'k': case ' ': togglePlay(); break
    case 'm': toggleSound(); break
    case 'h': toggleClean(); break
    case 'f': if (canExpand.value) void expand(); break
    case 'r': if (!event.repeat) toggleAutoFlip(); break
    case 'escape': if (clean.value) clean.value = false
      else if (fullscreen.value && !document.fullscreenElement) void expand()
      else if (!fullscreen.value) leave()
      break
    case '/': clean.value = false; panel.value = 'search'; break
    default: return
  }
  event.preventDefault()
}
watch(grid, () => { clean.value = expanded.value = false })
watch(() => active.value?.id, () => {
  expanded.value = false
  if (tagStrip.value) tagStrip.value.scrollLeft = 0
})
watch(picker, () => { creating.value = false; newName.value = ''; privateShelf.value = true })
onMounted(() => window.addEventListener('keydown', keydown))
onBeforeUnmount(() => window.removeEventListener('keydown', keydown))
</script>

<template>
  <main ref="root" class="reel-viewer" :class="{ 'is-clean': clean && active, 'is-turned': turned }"
    :aria-label="grid ? (slug ? 'Saved reels' : 'Explore') : 'Reels'" :data-active-clip="!grid ? active?.id : undefined"
    @pointerdown.capture="press.start" @pointermove.capture="press.move" @pointerup.capture="press.cancel"
    @pointercancel.capture="press.cancel" @contextmenu="press.context" @click.capture="press.click">
    <ReelExplore v-if="explore" v-show="grid" :visible="grid" :name="name" :entries="entries" :index="index"
      :endpoint="endpoint" :busy="busy" :more="more" :limited="limited" :error="error" :related="related"
      :target="target" :scope="scope" :filter-count="filterCount" :library="library" :blocked-creator="blockedCreator"
      :blocked-tag="blockedTag || undefined" @unblock-tag="blocks.openTag" @blocks="blocks.open()"
      @play="playAt" @back="leave" @load="load" @search="panel = 'search'" @filters="panel = 'filters'"
      @browse="next => go(next, filters)" @reset="go(reelTarget())" />
    <ReelSavedGrid v-if="slug" v-show="grid" :visible="grid" :owner="owner" :shelf="shelf?.name" :name="name"
      :entries="entries" :index="index" :endpoint="endpoint" :busy="busy" :more="more" :limited="limited" :error="error"
      :downloaded="downloaded" :filter-count="filterCount" :saving="saving" @filters="panel = 'filters'" @load="load"
      @back="leave" @play="playAt" @download="toggleDownload" @manage="request" />
    <template v-if="!grid">
    <div ref="track" v-memo="[entries, index, quality, muted, lowData, preloadNearby, videoClass, endpoint, busy, more]" class="reel-track"
      role="feed" tabindex="0" aria-label="Video feed" :aria-busy="busy" @scroll.passive="scroll" @click="toggleClean">
      <article v-for="(clip, i) in entries" :key="clip.id" class="reel-slide" :aria-hidden="index !== i"
        :aria-label="'Clip by @' + clip.username" :aria-posinset="i+1" :aria-setsize="more ? -1 : entries.length">
        <template v-if="i === index || (!lowData && Math.abs(i - index) <= 2)">
          <video :ref="el => attach(clip.id, el)" :class="videoClass(clip)"
            :src="localPlayback(clip) ? localFile(clip.local.pageId) : media(clip.id, quality)"
            :poster="localPlayback(clip) ? undefined : clip.hasPoster ? media(clip.id, 'poster') : undefined"
            :muted="muted || index !== i" :preload="i === index || preloadNearby ? 'auto' : 'none'" playsinline loop disablepictureinpicture
            @timeupdate="updateTime" @seeked="updateTime" @loadeddata="updateTime" @loadedmetadata="updateTime($event,clip)"
            @durationchange="updateTime" @resize="updateTime($event,clip)"
            @loadstart="updateStatus" @playing="updateStatus" @canplay="updateStatus" @waiting="updateStatus" @error="updateStatus" />
        </template>
      </article>
    </div>

    <div class="reel-ui" :inert="clean && !!active" :aria-hidden="clean && !!active">
      <header class="reel-top">
        <button type="button" class="icon" aria-label="Back" title="Back" @click="leave"><ActionIcon name="back" /></button>
        <div class="feed-heading">
          <NuxtLink v-if="source" :to="sourceLink" class="source-brand" :aria-label="name + ' Explore'">{{ name }}</NuxtLink>
          <span class="scope" :title="scope">{{ scope }}</span>
        </div>
        <nav class="reel-tools" aria-label="Explore clips">
          <button class="icon" :aria-label="slug ? 'Saved grid' : 'Explore grid'" :title="slug ? 'Saved grid' : 'Explore grid'" @click="showGrid"><ReelIcon name="grid" /></button>
          <NuxtLink v-if="slug" :to="{ path: route.path, query: { ...route.query, downloaded: downloaded ? undefined : '1' } }" class="icon"
            :aria-label="downloadFilterLabel" :title="downloadFilterLabel" :class="{ selected: downloaded }">
            <ReelIcon name="videoGrid" />
          </NuxtLink>
          <NuxtLink :to="library" class="icon" aria-label="Reels library" title="Library"><ReelIcon name="stack" /></NuxtLink>
          <button class="icon" :disabled="!source" :aria-label="'Search ' + name" title="Search" @click="panel = 'search'"><ActionIcon name="search" /></button>
          <button class="icon" aria-label="Filter clips" title="Filter clips" :class="{ selected: filterCount }" @click="panel = 'filters'">
            <ActionIcon name="filter" /><span v-if="filterCount" class="filter-count">{{ filterCount }}</span>
          </button>
        </nav>
      </header>

      <template v-if="active">
        <div class="reel-actions" role="group" aria-label="Clip actions">
          <div class="step-buttons">
            <button class="icon" :disabled="!index" aria-label="Previous clip" title="Previous clip" @click="move(-1)"><ReelIcon name="up" /></button>
            <button class="icon" :disabled="atEnd && !more" aria-label="Next clip" title="Next clip" @click="move(1)"><ReelIcon name="down" /></button>
          </div>
          <button class="icon" :aria-label="!active.hasAudio ? 'No audio' : muted ? 'Unmute' : 'Mute'"
            :title="!active.hasAudio ? 'No audio' : muted ? 'Unmute' : 'Mute'" :disabled="!active.hasAudio" @click="toggleSound">
            <ReelIcon :name="muted || !active.hasAudio ? 'muted' : 'sound'" />
          </button>
          <button class="icon" :class="{ selected: active.local.saved }" :aria-label="bookmarkLabel"
            :disabled="saving.has(active.id) || active.local.job === 'queued'"
            :title="bookmarkLabel" :aria-pressed="!!active.local.saved" @click="bookmark">
            <ReelIcon v-if="active.local.saved" name="saved" /><ActionIcon v-else name="bookmark" />
            <span v-if="active.local.shelf && !active.local.saved" class="saved-creator" />
          </button>
          <button class="icon clip-download" :class="{ selected: active.local.downloaded }" :title="downloadLabel" :aria-label="downloadLabel"
            :aria-pressed="!!active.local.downloaded" :disabled="saving.has(active.id) || active.local.job === 'queued'" @click="toggleDownload(active)">
            <span v-if="saving.has(active.id) || active.local.job === 'queued'" class="reel-spinner" />
            <ReelIcon v-else-if="active.local.downloaded" name="deleteDownload" />
            <ActionIcon v-else :name="active.local.job ? 'retry' : 'download'" />
          </button>
          <button class="icon" :aria-label="fill ? 'Fit video' : 'Fill screen'" :title="fill ? 'Fit video' : 'Fill screen'" @click="fill = !fill">
            <ReelIcon :name="fill ? 'fit' : 'fill'" />
          </button>
          <button class="icon auto-flip" :class="{ selected: autoFlip }" :aria-pressed="autoFlip"
            aria-label="Auto Flip" :title="autoFlip ? 'Auto Flip on (R)' : 'Auto Flip off (R)'" @click="toggleAutoFlip">
            <ReelIcon name="rotate" /><span aria-hidden="true">AUTO</span>
          </button>
          <button class="icon quality" :disabled="!active.hasHD || !!localPlayback(active)" :aria-label="'Video quality ' + quality.toUpperCase()"
            :title="localPlayback(active) ? 'Downloaded file' : 'Switch video quality'" @click="changeQuality">
            <span>{{ !active.hasHD ? 'SD' : localPlayback(active) ? 'HD' : quality.toUpperCase() }}</span>
          </button>
          <a class="icon" :href="active.url" target="_blank" rel="noreferrer noopener" :aria-label="'Open on ' + name" :title="'Open on ' + name">
            <ActionIcon name="external" />
          </a>
          <button class="icon block-user" :aria-label="blockLabel" :title="blockLabel" :aria-pressed="userBlocked"
            :class="{ selected: userBlocked }" @click="blocks.open(active.username)">
            <ReelIcon :name="userBlocked ? 'unblock' : 'block'" />
          </button>
        </div>

        <div class="reel-info">
          <div class="creator-line">
            <NuxtLink :to="creatorLink(active.username)" class="user" :title="active.displayName">
              <strong>@{{ active.username }}</strong>
              <span v-if="active.verified" class="verified" aria-label="Verified creator"><ReelIcon name="check" /></span>
            </NuxtLink>
            <NuxtLink v-if="active.local.shelf && active.local.slug && !slug" class="shelf-link" :to="'/reels/' + active.local.slug + '?view=grid'" aria-label="Open creator collection">
              <ActionIcon name="library" /> <span>{{ active.local.shelf?.name }}</span>
            </NuxtLink>
            <button v-else-if="!active.local.shelf && remembered && !slug" class="shelf-link" :aria-label="'Choose library instead of ' + remembered.name"
              @click="select(active, false, true)"><ActionIcon name="library" /><span>{{ remembered.name }}</span><ReelIcon name="down" /></button>
            <a v-if="active.local.downloaded" class="shelf-link mp4" aria-label="Download saved MP4 to this device" title="Download saved MP4 to this device"
              :download="active.username + '-' + active.id + '.mp4'" :href="localFile(active.local.pageId)"><ActionIcon name="device" />MP4</a>
          </div>
          <div class="stats">
            <span :aria-label="active.views + ' views'"><ReelIcon name="eye" /> {{ counts.format(active.views) }}</span>
            <span :aria-label="active.likes + ' likes'"><ReelIcon name="heart" /> {{ counts.format(active.likes) }}</span>
            <time v-if="active.createdAt" :datetime="new Date(active.createdAt * 1000).toISOString()">{{ dates.format(active.createdAt * 1000) }}</time>
          </div>
          <button v-if="active.description" class="reel-description" :class="{ expanded }" :aria-expanded="expanded"
            @click="expanded = !expanded">{{ active.description }}</button>
          <div v-if="active.tags.length" ref="tagStrip" class="reel-tags" aria-label="Hashtags">
            <NuxtLink v-for="tag in active.tags" :key="tag" :data-reel-tag="tag" draggable="false"
              :to="reelLink(source, reelTagTarget(target, tag), false, filters)">#{{ tag }}</NuxtLink>
          </div>
        </div>

        <div class="reel-controls">
          <button class="icon playback" :aria-label="paused ? 'Play' : 'Pause'" :title="paused ? 'Play' : 'Pause'" @click="togglePlay">
            <ReelIcon :name="paused ? 'play' : 'pause'" />
          </button>
          <span>{{ reelTime(elapsed) }}</span>
          <input aria-label="Seek video" class="reel-scrub" type="range" min="0" :max="duration || 1" step="0.05" :value="elapsed" :disabled="!duration"
            :style="{ '--progress': progress }" :aria-valuetext="reelTime(elapsed) + ' of ' + reelTime(duration)"
            @pointerdown="seeking = true" @pointerup="seeking = false" @pointercancel="seeking = false" @blur="seeking = false" @input="scrub" @change="seeking = false" />
          <span>{{ reelTime(duration) }}</span>
          <button v-if="canExpand" class="icon" :aria-label="fullscreen ? 'Exit fullscreen' : 'Fullscreen'" title="Fullscreen" @click="expand">
            <ReelIcon v-if="fullscreen" name="exit" /><ActionIcon v-else name="fullscreen" />
          </button>
        </div>
      </template>
    </div>

    <div v-if="!active" class="reel-message" role="status">
      <span v-if="busy" class="reel-spinner" />
      <p>{{ busy ? 'Loading clips…' : blockedCreator ? 'You blocked @' + target.q : error || (limited ? 'No matches on these pages.' : downloaded ? 'No downloads yet.' : 'No clips found.') }}</p>
      <template v-if="!busy">
        <button v-if="blockedCreator" class="btn btn-quiet" @click="blocks.open(target.q)">Unblock user</button>
        <button v-if="blockedTag" class="btn btn-quiet" @click="blocks.openTag(blockedTag)">Unblock #{{ blockedTag }}</button>
        <button v-if="error || limited" class="btn btn-quiet" @click="load">{{ error ? 'Retry' : 'Keep looking' }}</button>
        <button v-if="filterCount" class="btn btn-quiet" @click="panel = 'filters'">Edit filters</button>
        <NuxtLink v-if="slug && downloaded" class="btn btn-quiet" :to="'/reels/' + slug">Show saved clips</NuxtLink>
        <NuxtLink v-else-if="source" class="btn btn-quiet" :to="reelLink(source, reelTarget(), true)">Explore</NuxtLink>
      </template>
    </div>
    <div v-else-if="problem" class="reel-message" role="alert">
      <p>Could not play this clip.</p><button class="btn btn-quiet" @click="retry">Retry</button>
    </div>
    <div v-else-if="waiting && !paused && !covered" class="reel-loader" role="status" aria-label="Buffering"><span class="reel-spinner" /></div>
    </template>
    <div v-if="!clean && (notice || (!grid && atEnd && (error || limited || busy)))" class="reel-notice" :class="{ passive: !!notice, 'grid-notice': grid }" role="status">
      <span v-if="notice">{{ notice }}</span>
      <span v-else-if="busy">Loading more…</span>
      <button v-else @click="load">{{ error ? 'Retry next page' : 'Keep looking' }}</button>
    </div>

    <AppDialog v-if="removed" :title="removalTitle" @close="!removing && (removed = undefined)">
      <p class="mb-2 font-medium">@{{ removed.clips[0]?.username }} · {{ removed.clips.length }} {{ removed.clips.length === 1 ? 'clip' : 'clips' }}</p>
      <p v-if="removed.action === 'remove'" class="text-sm">Remove the selected clips, metadata and saved video files from this library? The creator and other clips will stay.</p>
      <p v-else class="text-sm">Delete the video files from Inkrail? Your saved clips, descriptions and tags will stay. Playback will use the source.</p>
      <p v-if="removed.clips.some(clip => clip.local.downloaded)" class="mt-2 text-xs text-muted">If backed up to R2, the files will also be deleted there after three days unless downloaded again.</p>
      <p v-if="manageError" role="alert" class="mt-2 text-sm text-red-300">{{ manageError }}</p>
      <div class="mt-4 flex justify-end gap-2">
        <button class="btn btn-quiet" :disabled="removing" @click="removed = undefined">Cancel</button>
        <button class="btn btn-danger" :disabled="removing" @click="manage(removed.clips, removed.action)">
          {{ removing ? 'Working…' : removed.action === 'remove' ? 'Remove from library' : 'Delete downloads' }}
        </button>
      </div>
    </AppDialog>
    <ReelBlockDialog v-if="blockDialog" :name="name" :username="blockDialog.username" :unblock="blockDialog.unblock"
      :users="blockedUsers" :tag="blockDialog.tag" :tags="blocks.tags.value" :loading="blockLoading" :updating="blockUpdating" :problem="blockProblem"
      @close="blocks.close" @change="changeBlock" @retry="blocks.refresh" />
    <ReelDiscovery v-if="panel" ref="discovery" :page="panel" :name="name" :endpoint="endpoint" :target="target" :related="related"
      :filters="filters" :saved="!!slug" :blocked="blocked" :blocked-tags="blocks.blockedTags.value" @close="panel = undefined" @apply="apply" />
    <ReelTagMenu v-if="tagMenu" :tag="tagMenu.tag" :anchor="tagMenu.anchor" :selected="!!selectedTag"
      :blocked="menuBlocked" :busy="blockUpdating" :error="blockProblem" @close="tagMenu = undefined"
      @toggle="searchByTag(true)" @search="searchByTag(false)" @block="changeBlock(tagMenu.tag, !menuBlocked, true)" />
    <AppDialog v-if="picker" :title="picker.download ? 'Download clip' : 'Add to library'" @close="picker = undefined">
      <p class="pick-note">Save clips by <strong>@{{ picker.clip.username }}</strong> together in one library.</p>
      <div v-if="shelfError" class="pick-note" role="alert">{{ shelfError }} <button class="text-gold" @click="loadShelves">Retry</button></div>
      <form v-if="creating" class="pick-create" @submit.prevent="createShelf(newName, privateShelf)">
        <input v-model="newName" class="field" required maxlength="60" placeholder="Library name" aria-label="Library name" />
        <label><input v-model="privateShelf" type="checkbox" /> Private library</label>
        <button class="btn btn-primary" :disabled="!newName.trim() || loading">Create and save</button>
        <button class="btn btn-quiet" type="button" @click="creating = false">Cancel</button>
      </form>
      <div v-else class="shelf-list">
        <button v-for="item in shelves" :key="item.id" :disabled="loading" @click="save(picker, item)">
          <ActionIcon :name="item.isPrivate ? 'lock' : 'library'" /> {{ item.name }} <ActionIcon name="next" />
        </button>
        <button :disabled="loading" class="text-gold" @click="creating = true"><ActionIcon name="plus" /> New library</button>
      </div>
    </AppDialog>
  </main>
</template>

<style scoped src="../assets/css/reels.css"></style>
