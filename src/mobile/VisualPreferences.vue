<script setup lang="ts">
import { mobileSettings } from "@shared/defaults/mobile";
import { mobile, settings } from "@/i18n/locales/zh-CN.json";
import { changePreference as change, useMobile } from "./store";
import SettingChoice from "./SettingChoice.vue";
import SettingsGroup from "./SettingsGroup.vue";

const m = useMobile();
const prefs = computed(() => m.state!.preferences);
const reduced = usePreferredReducedMotion();
const rendering = ["playerBgFps", "playerBgFlowSpeed", "playerBgRenderScale"] as const;
const effects = ["playerBgFreezeOnPause", "playerBgBeat"] as const;
</script>

<template>
  <p v-if="reduced === 'reduce'" class="mb-4 text-sm text-on-surface-variant">
    {{ mobile.visuals.reduced }}
  </p>
  <SettingsGroup :title="settings.section.playerBackground">
    <SettingChoice
      v-slot="{ value }"
      :title="settings.playerBgType.label"
      :description="settings.playerBgType.description"
      :options="mobileSettings.playerBgType"
      :model-value="prefs.playerBgType"
      @update:model-value="change('playerBgType', $event)"
    >
      {{ settings.playerBgType[value] }}
    </SettingChoice>
    <template v-if="prefs.playerBgType === 'animation'">
      <SettingChoice
        v-slot="{ value }"
        class="renderer"
        :title="settings.playerBgRenderer.label"
        :options="mobileSettings.playerBgRenderer"
        :model-value="prefs.playerBgRenderer"
        @update:model-value="change('playerBgRenderer', $event)"
      >
        {{ settings.playerBgRenderer[value] }}
      </SettingChoice>
      <SettingChoice
        v-for="key in rendering"
        :key="key"
        v-slot="{ value }"
        :title="settings[key].label"
        :description="settings[key].description"
        :options="mobileSettings[key]"
        :model-value="prefs[key]"
        @update:model-value="change(key, $event)"
      >
        {{
          key === "playerBgFps"
            ? value + " FPS"
            : key === "playerBgRenderScale"
              ? value * 100 + "%"
              : value
        }}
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
    </template>
  </SettingsGroup>
  <SettingsGroup :title="settings.section.musicSpectrum">
    <label class="setting">
      <span>
        {{ settings.enableSpectrum.label }}
        <small>{{ settings.enableSpectrum.description }}</small>
      </span>
      <SSwitch
        :aria-label="settings.enableSpectrum.label"
        :model-value="prefs.enableSpectrum"
        @update:model-value="change('enableSpectrum', $event)"
      />
    </label>
    <template v-if="prefs.enableSpectrum">
      <SettingChoice
        v-slot="{ value }"
        :title="settings.spectrumBarWidth.label"
        :description="settings.spectrumBarWidth.description"
        :options="mobileSettings.spectrumBarWidth"
        :model-value="prefs.spectrumBarWidth"
        @update:model-value="change('spectrumBarWidth', $event)"
      >
        {{ value }} px
      </SettingChoice>
      <label class="setting">
        <span>
          {{ settings.reverseSpectrum.label }}
          <small>{{ settings.reverseSpectrum.description }}</small>
        </span>
        <SSwitch
          :aria-label="settings.reverseSpectrum.label"
          :model-value="prefs.reverseSpectrum"
          @update:model-value="change('reverseSpectrum', $event)"
        />
      </label>
    </template>
  </SettingsGroup>
</template>

<style scoped>
.renderer :deep(.field) {
  width: min(178px, 50vw);
}
</style>
