<script setup lang="ts">
import { mobileSettings } from "@shared/defaults/mobile";
import { settings } from "@/i18n/locales/zh-CN.json";
import { changePreference as change, useMobile } from "./store";
import SettingChoice from "./SettingChoice.vue";
import SettingsGroup from "./SettingsGroup.vue";

const m = useMobile();
const prefs = computed(() => m.state!.preferences);
const content = [
  "enableOnlineTTMLLyric",
  "showTranslation",
  "showRomanization",
  "showWordRomanization",
  "showRuby",
] as const;
const effects = ["enableBlur", "hidePassedLines", "showLyricInBar"] as const;
</script>

<template>
  <SettingsGroup :title="settings.section.lyricContent">
    <SettingChoice
      v-slot="{ value }"
      :title="settings.engine.label"
      :description="settings.engine.description"
      :options="mobileSettings.lyricEngine"
      :model-value="prefs.lyricEngine"
      @update:model-value="change('lyricEngine', $event)"
    >
      {{ settings.lyricEngine[value] }}
    </SettingChoice>
    <label v-for="key in content" :key="key" class="setting">
      <span>
        {{ settings[key].label }}
        <small>{{ settings[key].description }}</small>
      </span>
      <SSwitch
        :aria-label="settings[key].label"
        :model-value="prefs[key]"
        @update:model-value="change(key, $event)"
      />
    </label>
  </SettingsGroup>
  <SettingsGroup :title="settings.section.lyricDisplay">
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
    <SettingChoice
      v-if="prefs.lyricEngine === 'physics'"
      v-slot="{ value }"
      :title="settings.lyricAlignment.label"
      :options="mobileSettings.lyricAlignment"
      :model-value="prefs.lyricAlignment"
      @update:model-value="change('lyricAlignment', $event)"
    >
      {{ settings.lyricAlignment[value] }}
    </SettingChoice>
    <label v-for="key in effects" :key="key" class="setting">
      <span>
        {{ settings[key].label }}
        <small>{{ settings[key].description }}</small>
      </span>
      <SSwitch
        :aria-label="settings[key].label"
        :model-value="prefs[key]"
        @update:model-value="change(key, $event)"
      />
    </label>
    <SettingChoice
      v-if="prefs.showLyricInBar"
      v-slot="{ value }"
      :title="settings.barLyricMode.label"
      :options="mobileSettings.barLyricMode"
      :model-value="prefs.barLyricMode"
      @update:model-value="change('barLyricMode', $event)"
    >
      {{ settings.barLyricMode[value] }}
    </SettingChoice>
  </SettingsGroup>
</template>
