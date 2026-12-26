<script setup lang="ts">
import { mobile, cloud, common } from "@/i18n/locales/zh-CN.json";
import type { CloudAction, MobileTrack } from "@shared/types/mobile";
import { api } from "../../ios/bridge";
import { send, useMobile, time } from "./store";

const props = defineProps<{ row: number }>();
const emit = defineEmits<{ close: []; uploaded: [] }>();
const m = useMobile();
const song = m.tracks[props.row];
const uploading = m.view !== "personal";
const title = uploading ? cloud.upload.title : cloud.match.title;
const t = mobile.online;
const word = ref(song.title.slice(0, 120));
const choices = shallowRef<MobileTrack[]>();
const selected = ref<number>();
const resetting = ref(false);
const busy = ref<CloudAction>();
const stage = ref<"checking" | "uploading" | "finishing">("checking");
const progress = ref(0);
let request = "";
let search = "";
const off = api.subscribe((event) => {
  if (event.type === "cloudStage" && event.request === request) stage.value = event.stage;
  if (event.type === "transferProgress" && event.id === request && event.total)
    progress.value = Math.min(100, Math.round((event.bytes / event.total) * 100));
});
/** 关闭时仅撤销本轮请求与搜索候选，不能打断其他资料库操作 */
function close() {
  if (request) send({ type: "cancelCloud", request });
  if (search && search !== request) send({ type: "cancelCloud", request: search });
  request = search = "";
  emit("close");
}
onUnmounted(() => {
  off();
  if (request || search) close();
});
/** 上传前明确确认，纠错只提交已搜索的行号 */
async function run(action: CloudAction) {
  if (busy.value) return;
  if (action === "cloudMatch") {
    if (selected.value === undefined || !choices.value) return;
    if (choices.value[selected.value].id === song.id) return m.notice(cloud.match.sameId);
  }
  if (action === "cloudSearch") {
    if (!word.value.trim()) return;
    choices.value = undefined;
    selected.value = undefined;
    resetting.value = false;
  }
  busy.value = action;
  progress.value = 0;
  stage.value = "checking";
  const id = (request = api.request(crypto.getRandomValues(new Uint32Array(1))[0]));
  const result = await m.manage(
    action,
    props.row,
    action === "cloudSearch" ? word.value.trim() : undefined,
    { request: id, ...(action === "cloudMatch" ? { search, candidate: selected.value } : {}) },
  );
  if (request !== id) return;
  busy.value = undefined;
  if (!result) return;
  if (action === "cloudSearch") {
    search = id;
    choices.value = result.candidates;
    return;
  }
  request = search = "";
  emit("close");
  if (action === "cloudUpload") {
    emit("uploaded");
    m.notice(result.instant ? t.instant : t.uploaded);
  } else {
    m.browse();
    m.notice(action === "cloudReset" ? t.resetDone : cloud.match.success);
  }
}
</script>
<template>
  <div class="shade panel overlay" @click.self="!busy && close()">
    <section class="sheet cloud-action flex flex-col gap-4" role="dialog" :aria-label="title">
      <div class="heading !mb-0 shrink-0">
        <h2 class="text-lg">{{ title }}</h2>
        <button v-if="!busy || busy === 'cloudSearch'" :aria-label="common.close" @click="close">
          <IconLucideX />
        </button>
      </div>
      <SCard size="small" radius="lg" class="flex gap-3 items-center shrink-0">
        <SImg :src="song.thumbnail" class="size-12 rounded-lg shrink-0" />
        <div class="flex-1 min-w-0">
          <div class="truncate text-sm font-medium">{{ song.title }}</div>
          <div class="truncate text-xs text-on-surface-variant">
            {{ [song.artist, song.album].filter(Boolean).join(" · ") }}
          </div>
        </div>
        <small class="tabular-nums text-on-surface-variant">
          {{ uploading ? time(song.duration) : "ID " + song.id }}
        </small>
      </SCard>
      <template v-if="uploading">
        <div v-if="busy" role="status">
          <div class="flex justify-between text-sm">
            {{ t[stage] }}
            <span v-if="stage === 'uploading'" class="tabular-nums">{{ progress }}%</span>
          </div>
          <div class="mt-2 rounded-full h-1.5 bg-on-surface/8 overflow-hidden">
            <div
              class="h-full bg-primary transition-[width] duration-300"
              :class="{ 'animate-pulse': stage !== 'uploading' }"
              :style="{ width: (stage === 'uploading' ? progress : 100) + '%' }"
            />
          </div>
        </div>
        <div v-else class="space-y-3">
          <p class="text-sm text-on-surface-variant leading-6">{{ t.uploadHint }}</p>
          <SAlert>{{ cloud.upload.riskTip }}</SAlert>
        </div>
      </template>
      <p v-else-if="resetting" class="text-sm text-on-surface-variant">{{ t.resetHint }}</p>
      <template v-else>
        <form class="search shrink-0" @submit.prevent="run('cloudSearch')">
          <input
            v-model="word"
            type="search"
            :disabled="!!busy"
            :aria-label="t.matchSearch"
            :placeholder="t.matchSearch"
            maxlength="120"
            enterkeyhint="search"
            @input="
              choices = undefined;
              selected = undefined;
            "
          />
          <button :disabled="!!busy || !word.trim()" :aria-label="common.search">
            <IconLucideSearch />
          </button>
        </form>
        <SLoading v-if="busy === 'cloudSearch'" class="size-8 self-center text-primary" />
        <div v-else-if="choices?.length" class="overflow-auto overscroll-contain min-h-0">
          <button
            v-for="(item, i) in choices"
            :key="item.id"
            class="flex w-full gap-3 items-center text-left py-2"
            :disabled="!!busy"
            :aria-pressed="selected === i"
            @click="selected = i"
          >
            <IconLucideCheck v-if="selected === i" class="text-primary" />
            <IconLucideMusic v-else class="opacity-40" />
            <span class="label flex-1">
              <b :class="{ 'text-primary': selected === i }">{{ item.title }}</b>
              <small>{{ [item.artist, item.album].filter(Boolean).join(" · ") }}</small>
            </span>
            <small class="tabular-nums text-on-surface-variant text-right text-xs">
              ID {{ item.id }}
              <br />
              {{ time(item.duration) }}
            </small>
          </button>
        </div>
        <p v-else-if="choices" class="text-sm text-on-surface-variant">
          {{ cloud.match.notFound }}
        </p>
      </template>
      <div class="flex justify-end gap-2 shrink-0">
        <SButton
          v-if="uploading || resetting"
          variant="secondary"
          round
          :disabled="!!busy && (resetting || stage === 'finishing')"
          @click="resetting ? (resetting = false) : close()"
        >
          {{ common.cancel }}
        </SButton>
        <SButton v-else variant="ghost" round :disabled="!!busy" @click="resetting = true">
          {{ t.reset }}
        </SButton>
        <SButton
          v-if="uploading"
          type="primary"
          round
          :loading="!!busy"
          @click="run('cloudUpload')"
        >
          <template #icon><IconLucideCloudUpload /></template>
          {{ cloud.upload.button }}
        </SButton>
        <SButton
          v-else-if="resetting"
          type="primary"
          round
          :loading="!!busy"
          @click="run('cloudReset')"
        >
          {{ common.confirm }}
        </SButton>
        <SButton
          v-else
          type="primary"
          round
          :disabled="selected === undefined || !!busy"
          :loading="busy === 'cloudMatch'"
          @click="run('cloudMatch')"
        >
          {{ cloud.match.confirm }}
        </SButton>
      </div>
    </section>
  </div>
</template>
<style scoped>
.sheet.cloud-action {
  max-height: calc(90dvh - var(--top));
  padding-inline: max(18px, env(safe-area-inset-left)) max(18px, env(safe-area-inset-right));
}
@media (max-height: 440px) {
  .sheet.cloud-action {
    max-height: calc(100dvh - var(--top));
    padding-top: 4px;
    gap: 6px;
  }
}
</style>
