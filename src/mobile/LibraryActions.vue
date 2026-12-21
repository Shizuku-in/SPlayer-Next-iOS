<script setup lang="ts">
import type { Collection, LibraryAction, LibraryOptions } from "@shared/types/mobile";
import { mobile } from "@/i18n/locales/zh-CN.json";
import { useMobile } from "./store";

const m = useMobile();
const emit = defineEmits<{ open: [view: Collection, query?: string]; back: [] }>();
const t = mobile.mine;
const action = ref<LibraryAction | "manage">();
const row = ref<number>();
const options = shallowRef<LibraryOptions>();
const name = ref("");
const waiting = ref(false);
const song = computed(() => (row.value === undefined ? undefined : m.tracks[row.value]));
const online = computed(
  () => m.view === "personal" || m.view === "detail" || action.value === "inspect",
);
const title = computed(
  () => song.value?.title || m.header?.title || (m.view === "playlist" ? m.query : ""),
);
const heading = computed(() =>
  action.value === "create" && online.value ? t.private : action.value ? t[action.value] : "",
);

/** 列表更新后关闭旧菜单，不能把原来的行号用于新快照 */
watch(
  [() => m.view, () => m.revision, () => m.state?.accountRevision],
  () => (action.value = undefined),
);

/** 仅在展开在线菜单时查询红心与歌单，离线菜单不依赖网络 */
async function open(type: LibraryAction | "manage", index?: number) {
  if (waiting.value) return;
  action.value = type;
  row.value = index;
  options.value = undefined;
  name.value = type === "rename" ? title.value : "";
  if (type !== "inspect") return;
  waiting.value = true;
  options.value = await m.manage("inspect", index);
  waiting.value = false;
  if (!options.value) action.value = undefined;
}
defineExpose({ open });

/** 删除和移除要再次确认，服务端失败时保留输入和当前页面 */
async function apply(type: LibraryAction, value?: string) {
  if (waiting.value) return;
  waiting.value = true;
  const result = await m.manage(type, row.value, value);
  waiting.value = false;
  if (!result || !action.value) return;
  action.value = undefined;
  m.notice(t.done);
  if (type === "create" || type === "rename") {
    if (m.view === "local" || m.view === "playlist") emit("open", "playlist", value);
    else if (type === "create") emit("open", "personal", "created");
    else m.browse();
  } else if (type === "delete") {
    if (m.view === "playlist") emit("open", "local");
    else emit("back");
  } else if (
    type === "clearHistory" ||
    type === "deleteCloud" ||
    type === "removeSong" ||
    (m.view === "personal" && m.query === "liked")
  )
    m.browse();
}
</script>

<template>
  <Transition name="drawer">
    <div v-if="action" class="shade panel overlay" @click.self="action = undefined">
      <section class="sheet" role="dialog" :aria-label="heading">
        <div class="heading">
          <h2>{{ heading }}</h2>
          <button aria-label="关闭" @click="action = undefined"><IconLucideX /></button>
        </div>
        <p v-if="title && action !== 'rename'" class="mb-3 truncate text-on-surface-variant/70">
          {{ title }}
        </p>
        <div v-if="waiting" class="flex justify-center p-6">
          <SLoading class="size-8 text-primary" />
        </div>
        <form
          v-else-if="action === 'create' || action === 'rename'"
          class="search"
          @submit.prevent="name.trim() && apply(action, name.trim())"
        >
          <input v-model="name" :placeholder="t.name" maxlength="50" enterkeyhint="done" />
          <button :aria-label="t.confirm" :disabled="!name.trim()"><IconLucideCheck /></button>
        </form>
        <template
          v-else-if="
            action === 'delete' ||
            action === 'deleteCloud' ||
            action === 'clearHistory' ||
            action === 'removeSong'
          "
        >
          <p v-if="action !== 'removeSong'" class="text-sm text-on-surface-variant/70">
            {{ t.removeNote }}
          </p>
          <button class="text-red-500" @click="apply(action)">
            <IconLucideTrash2 />
            {{ t.confirm }}{{ heading }}
          </button>
        </template>
        <template v-else-if="action === 'manage' || options?.owned">
          <button @click="open('rename')">
            <IconLucidePencil />
            {{ t.rename }}
          </button>
          <button @click="action = 'delete'">
            <IconLucideTrash2 />
            {{ t.delete }}
          </button>
        </template>
        <template v-else-if="song && options">
          <button @click="apply(options.liked ? 'unlikeSong' : 'likeSong')">
            <IconMaterialSymbolsFavoriteRounded v-if="options.liked" class="text-primary" />
            <IconMaterialSymbolsFavoriteOutlineRounded v-else />
            {{ options.liked ? t.unlikeSong : t.likeSong }}
          </button>
          <button v-if="options.removable" @click="action = 'removeSong'">
            <IconLucideListMinus />
            {{ t.removeSong }}
          </button>
          <p class="my-3 text-sm text-on-surface-variant/70">
            {{ options.playlists?.length ? t.add : t.noLists }}
          </p>
          <button v-for="item in options.playlists" :key="item.id" @click="apply('add', item.id)">
            <IconLucideListPlus />
            <span class="truncate">{{ item.title }}</span>
          </button>
        </template>
        <button
          v-else-if="options"
          @click="apply(options.subscribed ? 'unsubscribe' : 'subscribe')"
        >
          <IconLucideBookmark />
          {{ options.subscribed ? t.unsubscribe : t.subscribe }}
        </button>
      </section>
    </div>
  </Transition>
</template>
