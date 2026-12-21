<script setup lang="ts">
import { PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import { mobileSettings, type MobilePreferences } from "@shared/defaults/mobile";
import type { MobileLayoutMode } from "@shared/types/mobile";
import { mobile, common, settings, download } from "@/i18n/locales/zh-CN.json";
import { send, useMobile } from "./store";
import SettingChoice from "./SettingChoice.vue";
import SettingsGroup from "./SettingsGroup.vue";
const emit = defineEmits<{ close: []; downloads: [] }>();
const m = useMobile();
const state = computed(() => m.state!);
const prefs = computed(() => state.value.preferences);
const t = mobile.preferences;
const playback = [
  { key: "preloadNextTrack", label: settings.preloadNextTrack.label, description: t.preload },
  { key: "allowTrialPlay", ...settings.allowTrialPlay },
  { key: "skipUnavailable", label: t.skipUnavailable, description: t.skipHint },
] as const;
const confirmClear = ref(false);
const layouts: MobileLayoutMode[] = ["classic", "fullCover", "fullLyric", "apple"];
const accounts = computed(() =>
  Object.entries(state.value.signedIn)
    .filter(([, active]) => active)
    .map(([id]) => PLATFORM_SHORT_NAME[id as Platform])
    .join(" · "),
);
watch(
  () => state.value.offlineRevision,
  () => send({ type: "storage" }),
  { immediate: true },
);

/** 以核心快照为准，只有合法选项才会保存 */
function change<K extends keyof MobilePreferences>(key: K, value: MobilePreferences[K]) {
  send({ type: "preference", key, value });
}

/** 缓存与下载分开计量，保留小文件的实际占用 */
function size(n?: number) {
  if (n === undefined) return "—";
  if (!n) return "0 B";
  return n < 1048576 ? Math.ceil(n / 1024) + " KiB" : (n / 1048576).toFixed(1) + " MiB";
}
</script>

<template>
  <div class="settings-page" role="dialog" aria-modal="true" :aria-label="settings.title">
    <header class="bar">
      <button :aria-label="common.close" @click="emit('close')"><IconLucideChevronLeft /></button>
      <h1>{{ settings.title }}</h1>
    </header>
    <div class="settings-list">
      <SettingsGroup :title="t.appearance">
        <SettingChoice
          v-slot="{ value }"
          :title="settings.themeMode.label"
          :description="settings.themeMode.description"
          :options="mobileSettings.themeMode"
          :model-value="prefs.themeMode"
          @update:model-value="change('themeMode', $event)"
        >
          {{ settings.themeMode[value] }}
        </SettingChoice>
        <SettingChoice
          v-slot="{ value }"
          :title="settings.playerLayout.label"
          :description="settings.playerLayout.description"
          :options="layouts"
          :model-value="state.layout"
          @update:model-value="send({ type: 'layout', layout: $event })"
        >
          {{ settings.playerLayout[value] }}
        </SettingChoice>
        <SettingChoice
          v-slot="{ value }"
          :title="settings.fontSize.label"
          :description="settings.fontSize.description"
          :options="mobileSettings.lyricSize"
          :model-value="prefs.lyricSize"
          @update:model-value="change('lyricSize', $event)"
        >
          {{ value + "%" }}
        </SettingChoice>
        <label class="setting">
          <span>
            {{ settings.showLyricInBar.label }}
            <small>{{ settings.showLyricInBar.description }}</small>
          </span>
          <SSwitch
            :aria-label="settings.showLyricInBar.label"
            :model-value="prefs.showLyricInBar"
            @update:model-value="change('showLyricInBar', $event)"
          />
        </label>
        <label class="setting">
          {{ t.haptics }}
          <SSwitch
            :aria-label="t.haptics"
            :model-value="prefs.haptics"
            @update:model-value="change('haptics', $event)"
          />
        </label>
      </SettingsGroup>
      <SettingsGroup :title="settings.section.audioSource">
        <label v-for="item in playback" :key="item.key" class="setting">
          <span>
            {{ item.label }}
            <small>{{ item.description }}</small>
          </span>
          <SSwitch
            :aria-label="item.label"
            :model-value="prefs[item.key]"
            @update:model-value="change(item.key, $event)"
          />
        </label>
      </SettingsGroup>
      <SettingsGroup :title="t.services">
        <button class="setting" @click="send({ type: 'accounts' })">
          <IconLucideCircleUserRound />
          {{ t.accounts }}
          <span>{{ accounts || t.none }}</span>
          <IconLucideChevronRight />
        </button>
        <button class="setting" @click="send({ type: 'servers' })">
          <IconLucideServer />
          {{ t.servers }}
          <span>{{ state.server || t.none }}</span>
          <IconLucideChevronRight />
        </button>
        <button class="setting" @click="send({ type: 'plugins' })">
          <IconLucidePuzzle />
          {{ t.plugins }}
          <span>{{ state.pluginEnabled ? t.active : t.inactive }}</span>
          <IconLucideChevronRight />
        </button>
        <button class="setting" @click="send({ type: 'folder' })">
          <IconLucideFolderOpen />
          {{ t.folders }}
          <span>{{ state.folder || t.none }}</span>
          <IconLucideChevronRight />
        </button>
      </SettingsGroup>
      <SettingsGroup :title="t.storage">
        <button class="setting" @click="emit('downloads')">
          <IconLucideDownload />
          {{ download.title }}
          <span>{{ size(state.storage?.downloadBytes) }}</span>
          <IconLucideChevronRight />
        </button>
        <SettingChoice
          v-slot="{ value }"
          :title="settings.downloadQuality.label"
          :description="settings.downloadQuality.description"
          :options="mobileSettings.downloadQuality"
          :model-value="prefs.downloadQuality"
          @update:model-value="change('downloadQuality', $event)"
        >
          {{ value === "network" ? t.network : mobile.playback.qualityNames[value] }}
        </SettingChoice>
        <label class="setting">
          <span>
            {{ t.wifiOnly }}
            <small>{{ t.wifiHint }}</small>
          </span>
          <SSwitch
            :aria-label="t.wifiOnly"
            :model-value="prefs.wifiOnly"
            @update:model-value="change('wifiOnly', $event)"
          />
        </label>
        <SettingChoice
          v-slot="{ value }"
          :title="t.cacheLimit"
          :disabled="!!state.transfer"
          :options="mobileSettings.cacheLimit"
          :model-value="prefs.cacheLimit"
          @update:model-value="change('cacheLimit', $event)"
        >
          {{ value + " MiB" }}
        </SettingChoice>
        <div class="setting">
          <span>
            {{ t.cache }}
            <small>{{ size(state.storage?.cacheBytes) }}</small>
          </span>
          <SButton
            v-if="!confirmClear"
            round
            variant="secondary"
            :disabled="!!state.transfer"
            @click="confirmClear = true"
          >
            {{ t.clear }}
          </SButton>
          <template v-else>
            <SButton round variant="ghost" @click="confirmClear = false">
              {{ common.cancel }}
            </SButton>
            <SButton
              round
              type="primary"
              :disabled="!!state.transfer"
              @click="
                confirmClear = false;
                send({ type: 'clearCache' });
              "
            >
              {{ common.confirm }}
            </SButton>
          </template>
        </div>
        <small v-if="confirmClear">{{ t.clearConfirm }}</small>
      </SettingsGroup>
    </div>
  </div>
</template>

<style scoped>
.settings-page {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  color: var(--ink);
  background: var(--paper);
  padding-top: var(--top);
}
.bar {
  padding: 0 max(12px, env(safe-area-inset-left));
  gap: 8px;
  justify-content: start;
}
.bar h1 {
  font-size: 24px;
}
.settings-list {
  width: 100%;
  max-width: 800px;
  margin-inline: auto;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 10px max(16px, env(safe-area-inset-right)) calc(24px + var(--bottom))
    max(16px, env(safe-area-inset-left));
}
.setting :deep([role="switch"]) {
  justify-content: flex-start;
  min-width: 40px;
  min-height: 22px;
}
button.setting {
  gap: 10px;
  white-space: nowrap;
}
button.setting span {
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
}
button.setting svg {
  width: 19px;
  height: 19px;
  flex: none;
}
button.setting svg:last-child {
  color: var(--dim);
  width: 16px;
}
small,
button.setting span {
  display: block;
  font-size: 14px;
  color: rgb(var(--s-on-surface-variant) / 0.7);
  line-height: 1.45;
}
small {
  white-space: normal;
  margin-top: 3px;
}
</style>
