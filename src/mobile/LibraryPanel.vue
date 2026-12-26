<script setup lang="ts">
import type { LibraryAction } from "@shared/types/mobile";
import { mobile, search, cloud } from "@/i18n/locales/zh-CN.json";
import { send, useMobile, time } from "./store";
import ListeningActivity from "./ListeningActivity.vue";
import fallback from "@/assets/images/artist.jpg";
import Music from "~icons/lucide/music";
import Clock from "~icons/lucide/clock";

const m = useMobile();
const t = mobile.mine;
const keyword = ref(m.filter);
watch(
  () => m.filter,
  (value) => (keyword.value = value),
);
/** 筛选覆盖整份云盘快照，匹配曲目仍由核心确定行号 */
function filterCloud(text = keyword.value) {
  m.browse("personal", "cloud", false, undefined, undefined, text.trim());
}
defineProps<{ picking?: boolean }>();
defineEmits<{ manage: [action: LibraryAction | "manage"]; upload: [] }>();
const sections = (["liked", "created", "saved", "album", "artist", "cloud"] as const).map(
  (key) => ({ key, label: t[key] }),
);
const categories = computed(() => [
  { key: "", label: search.tabs.songs },
  { key: "album", label: t.album },
  { key: "artist", label: t.artist },
  m.view === "streaming"
    ? { key: "playlist", label: search.tabs.playlists }
    : { key: "folder", label: t.folder },
]);
const stats = computed(() => [
  { label: t.plays, value: m.stats?.plays, icon: Music },
  { label: t.duration, value: time(m.stats?.duration ?? 0), icon: Clock },
]);
/** 容量以相同单位显示，便于比较已用与总量 */
function size(bytes: number) {
  return (bytes / 1024 ** 3).toFixed(2) + " GB";
}
</script>
<template>
  <template v-if="m.view === 'personal'">
    <button class="flex w-full gap-3 my-4 text-left" @click="send({ type: 'accounts' })">
      <SImg :src="m.profile?.avatar" :fallback="fallback" class="size-14 shrink-0 rounded-full" />
      <div class="flex flex-1 min-w-0 flex-col gap-1">
        <b class="text-lg truncate">
          {{ m.profile?.name || (m.state?.signedIn.netease ? "NCM" : mobile.signIn) }}
        </b>
        <small class="text-on-surface-variant/70">{{ t.login }}</small>
      </div>
      <IconLucideChevronRight class="text-on-surface-variant/50" />
    </button>
    <div v-if="m.state?.signedIn.netease" class="strip tabs-overflow">
      <STabs
        :model-value="m.query"
        :tabs="sections"
        @update:model-value="m.browse(m.view, $event)"
      />
    </div>
    <div v-if="m.profile?.capacity" class="mt-4 text-sm text-on-surface-variant/70">
      <span>{{ size(m.profile.used ?? 0) }} / {{ size(m.profile.capacity) }}</span>
      <div class="h-1.5 mt-2 rounded-full overflow-hidden bg-on-surface/8">
        <div
          class="bg-primary h-full transition-[width] duration-300"
          :style="{
            width: Math.min(100, (100 * (m.profile.used ?? 0)) / m.profile.capacity) + '%',
          }"
        />
      </div>
    </div>
    <form
      v-if="m.query === 'cloud' && m.state?.signedIn.netease"
      class="search mt-3"
      @submit.prevent="filterCloud()"
    >
      <input
        v-model="keyword"
        type="search"
        maxlength="120"
        enterkeyhint="search"
        :placeholder="t.filter"
        @input="!($event.target as HTMLInputElement).value && m.filter && filterCloud('')"
      />
      <button :aria-label="t.filter"><IconLucideSearch /></button>
      <SButton
        type="primary"
        variant="secondary"
        round
        class="shrink-0 whitespace-nowrap"
        :aria-label="cloud.upload.title"
        @click.prevent="$emit('upload')"
      >
        <template #icon><IconLucideCloudUpload /></template>
        {{ cloud.upload.button }}
      </SButton>
    </form>
    <SButton
      v-if="m.query === 'created' && m.state?.signedIn.netease"
      variant="secondary"
      type="primary"
      round
      class="mt-3"
      @click="$emit('manage', 'create')"
    >
      <template #icon><IconLucidePlus /></template>
      {{ t.private }}
    </SButton>
  </template>
  <template v-else-if="['local', 'external', 'streaming'].includes(m.view)">
    <div v-if="m.view === 'external'" class="account">
      <select
        v-if="m.state?.folders?.length"
        class="min-w-0 flex-1 truncate"
        :value="m.state.folders[0].id"
        :aria-label="t.folder"
        @change="send({ type: 'activateFolder', id: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="folder in m.state.folders" :key="folder.id" :value="folder.id">
          {{ folder.name }}
        </option>
      </select>
      <span v-else>{{ m.state?.folder || t.folder }}</span>
      <button @click="send({ type: 'folder' })">
        <IconLucideFolderPlus />
        {{ t.directory }}
      </button>
    </div>
    <div
      v-if="
        !picking &&
        (m.view === 'local' || (m.view === 'external' ? m.state?.folder : m.state?.server))
      "
      class="mt-3"
    >
      <STabs
        :model-value="m.query"
        :tabs="categories"
        justify-content="space-between"
        @update:model-value="m.browse(m.view, $event)"
      />
    </div>
  </template>
  <div v-else-if="m.stats" class="grid grid-cols-2 gap-3 my-4">
    <SCard v-for="stat in stats" :key="stat.label" radius="xl" class="relative overflow-hidden">
      <component
        :is="stat.icon"
        class="pointer-events-none absolute -right-2 -bottom-3 size-18 -rotate-14 text-primary/20"
      />
      <div class="relative">
        <b class="text-3xl leading-none tabular-nums">{{ stat.value }}</b>
        <div class="text-xs mt-1 text-on-surface-variant/50">{{ stat.label }}</div>
      </div>
    </SCard>
    <ListeningActivity :daily="m.stats.daily" class="col-span-2" />
  </div>
  <div
    v-if="
      m.view === 'playlist' ||
      (m.view === 'history' && m.total) ||
      (m.header?.source === 'netease' && m.state?.signedIn.netease)
    "
    class="mt-3"
  >
    <SButton
      round
      variant="secondary"
      @click="
        $emit(
          'manage',
          m.view === 'playlist' ? 'manage' : m.view === 'history' ? 'clearHistory' : 'inspect',
        )
      "
    >
      <template #icon><IconLucideEllipsis /></template>
      {{ m.view === "playlist" ? t.manage : m.view === "history" ? t.clearHistory : t.inspect }}
    </SButton>
  </div>
</template>
<style scoped>
.tabs-overflow {
  overflow-x: auto;
  scrollbar-width: none;
}
.tabs-overflow::-webkit-scrollbar {
  display: none;
}
.tabs-overflow :deep([role="tab"]) {
  padding-inline: 6px;
}
</style>
