<script setup lang="ts">
import { download, mobile } from "@/i18n/locales/zh-CN.json";
import { send, useMobile } from "./store";
const m = useMobile();
const tab = defineModel<string>({ required: true });
const t = mobile.preferences;
const percent = computed(() =>
  m.progress?.total
    ? Math.min(100, Math.round((m.progress.bytes * 100) / m.progress.total))
    : undefined,
);
const tasks = computed(() => m.state?.tasks ?? []);
const tabs = computed(() => [
  {
    key: "active",
    label: download.tabActive + " " + tasks.value.filter((task) => task.status !== "failed").length,
  },
  {
    key: "error",
    label: download.tabError + " " + tasks.value.filter((task) => task.status === "failed").length,
  },
  { key: "done", label: download.tabDone },
]);
const visible = computed(() =>
  tasks.value.filter((task) => (task.status === "failed") === (tab.value === "error")),
);
const status = { ...download.status, waiting: t.waiting, paused: t.paused };
</script>

<template>
  <STabs v-model="tab" :tabs="tabs" type="bar" size="large" justify-content="space-between" />
  <template v-if="tab !== 'done'">
    <p v-if="!visible.length" class="empty">
      <IconLucideDownload class="size-12 opacity-30" />
      {{ download.empty }}
    </p>
    <template v-else>
      <p class="my-4 text-sm text-on-surface-variant/70">{{ t.resumeHint }}</p>
      <div
        v-for="task in visible"
        :key="task.id"
        class="task flex items-center gap-2 h-19 mb-3 pl-3 pr-1 rounded-xl border-2 border-solid bg-surface-panel border-primary/12 transition-[background-color,border-color] duration-200"
      >
        <SImg :src="task.thumbnail" class="size-12 rounded-lg shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="truncate font-medium">{{ task.title }}</div>
          <small class="block truncate">
            {{ task.cache ? t.cache : task.artist }} ·
            {{ status[task.status] }}
            <template v-if="m.progress?.id === task.id && task.status === 'downloading'">
              ·
              {{
                percent !== undefined
                  ? percent + "%"
                  : (m.progress.bytes / 1048576).toFixed(1) + " MiB"
              }}
            </template>
          </small>
          <div
            v-if="task.status === 'downloading'"
            class="mt-1 h-1.5 w-full rounded-full bg-on-surface/10 overflow-hidden"
            role="progressbar"
            :aria-label="task.title"
            :aria-valuenow="percent"
          >
            <div
              v-if="percent !== undefined"
              class="h-full rounded-full bg-primary transition-[width] duration-200"
              :style="{ width: percent + '%' }"
            />
          </div>
        </div>
        <button
          v-if="task.status === 'failed' || task.status === 'paused'"
          :aria-label="task.status === 'failed' ? download.retry : t.resume"
          @click="
            send({ type: 'transfer', action: 'resume', id: task.id });
            tab = 'active';
          "
        >
          <IconLucideRotateCw v-if="task.status === 'failed'" />
          <IconLucidePlay v-else />
        </button>
        <button
          v-else
          :aria-label="t.pause"
          @click="send({ type: 'transfer', action: 'pause', id: task.id })"
        >
          <IconLucidePause />
        </button>
        <button
          :aria-label="download.cancel"
          @click="send({ type: 'transfer', action: 'cancel', id: task.id })"
        >
          <IconLucideX />
        </button>
      </div>
    </template>
  </template>
</template>
<style scoped>
.task small,
.task button {
  color: var(--dim);
}
@media (prefers-reduced-motion: reduce) {
  .task [role="progressbar"] > div {
    transition: none;
  }
}
</style>
