<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  name: string; username?: string; tag?: string; unblock?: boolean; users: string[]; tags: string[]; loading: boolean; updating: boolean; problem: string
}>()
const emit = defineEmits<{ close: []; change: [value: string, block: boolean, isTag?: boolean]; retry: [] }>()
const showTags = ref(false)
const input = ref('')
const handle = computed(() => input.value.trim().replace(/^@/, ''))
const included = computed(() => props.users.some(user => user.toLowerCase() === handle.value.toLowerCase()))
const valid = computed(() => /^(?!\.{1,2}$)[a-z0-9._-]{1,100}$/i.test(handle.value))
const title = computed(() => props.tag ? (props.unblock ? 'Unblock tag?' : 'Block tag?')
  : props.username ? (props.unblock ? 'Unblock user?' : 'Block user?') : showTags.value ? 'Blocked tags' : 'Blocked users')
watch(() => props.users, () => { if (included.value) input.value = '' })
function add() {
  if (valid.value && !included.value && !props.updating) emit('change', handle.value, true)
}
</script>

<template>
  <AppDialog :title="title" @close="emit('close')">
    <div class="blocks">
      <template v-if="tag">
        <strong class="handle">#{{ tag }}</strong>
        <p>{{ unblock ? 'Allow clips with this tag again.' : 'Hide clips with this tag from Explore, Reels and search. Saved clips stay in your library.' }}</p>
        <p v-if="problem" role="alert">{{ problem }}</p>
        <div class="confirm">
          <button class="btn btn-quiet" :disabled="updating" @click="emit('close')">Cancel</button>
          <button class="btn btn-primary" :disabled="updating" @click="emit('change',tag,!unblock,true)">
            {{ updating ? 'Saving…' : unblock ? 'Unblock tag' : 'Block tag' }}
          </button>
        </div>
      </template>
      <template v-else-if="username">
        <strong class="handle">@{{ username }}</strong>
        <p v-if="unblock">Show this user’s clips in {{ name }} Explore, Reels and search again.</p>
        <p v-else>Hide this user from {{ name }} Explore, Reels and search on all your Inkrail devices. Saved clips and downloads stay in your library.</p>
        <p v-if="problem" role="alert">{{ problem }}</p>
        <div class="confirm">
          <button class="btn btn-quiet" :disabled="updating" @click="emit('close')">Cancel</button>
          <button class="btn btn-primary" :disabled="updating" @click="emit('change',username,!unblock)">
            {{ updating ? 'Saving…' : unblock ? 'Unblock user' : 'Block user' }}
          </button>
        </div>
      </template>
      <template v-else>
        <div class="tabs">
          <button class="btn" :class="showTags ? 'btn-quiet' : 'btn-primary'" @click="showTags=false">Users</button>
          <button class="btn" :class="showTags ? 'btn-primary' : 'btn-quiet'" @click="showTags=true">Tags</button>
        </div>
        <template v-if="showTags">
          <p>Press and hold a tag to block it. Source defaults still apply.</p>
          <p v-if="problem" role="alert">{{ problem }} <button @click="emit('retry')">Retry</button></p>
          <p v-else-if="!loading && !tags.length" class="empty">No tags added</p>
          <ul v-if="tags.length" aria-label="Blocked tags">
            <li v-for="label in tags" :key="label">
              <span class="handle">#{{ label }}</span>
              <button class="btn btn-quiet" :disabled="updating" :aria-label="'Unblock #' + label" @click="emit('change',label,false,true)">Unblock</button>
            </li>
          </ul>
        </template>
        <template v-else>
        <p>Hide users from {{ name }} Explore, Reels and search across Inkrail. Your library stays unchanged.</p>
        <form @submit.prevent="add">
          <input v-model="input" class="field" aria-label="Username to block" placeholder="@username" maxlength="101"
            autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" />
          <button class="btn btn-primary" :disabled="!valid || included || loading || updating">Block</button>
        </form>
        <p v-if="input.trim() && !valid" role="alert">Enter a username, without spaces or a link.</p>
        <p v-else-if="included" role="status">This user is already blocked.</p>
        <p v-if="problem" role="alert">{{ problem }} <button class="text-gold" @click="emit('retry')">Retry</button></p>
        <p v-else-if="loading && !users.length" role="status">Loading users…</p>
        <p v-else-if="!users.length" class="empty" role="status">No blocked users</p>
        <ul v-if="users.length" aria-label="Blocked usernames">
          <li v-for="user in users" :key="user">
            <span class="handle">@{{ user }}</span>
            <button class="btn btn-quiet" :disabled="updating" :aria-label="'Unblock @' + user" @click="emit('change',user,false)">Unblock</button>
          </li>
        </ul>
        </template>
      </template>
    </div>
  </AppDialog>
</template>

<style scoped>
.blocks { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; font-size:14px; text-align:left; }
.blocks p { color:var(--muted); line-height:1.5; }
.tabs { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.blocks [role=alert] { color:#ffb2a4; }
.handle { color:#fff; font-weight:650; font-size:16px; overflow-wrap:anywhere; }
form,.confirm,li { display:flex; align-items:center; gap:10px; }
input { flex:1; width:0; min-width:0; font-size:16px; }
.confirm { justify-content:flex-end; }
.blocks button { flex:none; min-height:44px; }
ul { max-height:42dvh; overflow-y:auto; overscroll-behavior:contain; }
li { justify-content:space-between; min-height:55px; border-top:1px solid #ffffff17; }
li .handle { font-size:14px; }
.empty { text-align:center; padding:16px 0; }
</style>
