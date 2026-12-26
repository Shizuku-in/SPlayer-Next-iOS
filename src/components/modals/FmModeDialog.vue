<script setup lang="ts">
/**
 * 私人 FM 模式与场景选择对话框
 */

import FmModeChoices from "./FmModeChoices.vue";
import { MODES } from "@shared/defaults/recommend";
import type { PersonalFmMode, PersonalFmSubMode } from "@shared/types/platform/netease";
import * as player from "@/core/player";
import { useStatusStore } from "@/stores/status";
import { toast } from "@/composables/useToast";

const props = defineProps<{
  /** 是否打开对话框 */
  open: boolean;
}>();

const emit = defineEmits<{
  /** 更新打开状态 */
  "update:open": [value: boolean];
}>();

const { t } = useI18n();
const status = useStatusStore();

/** 当前选中的模式 */
const activeMode = ref<PersonalFmMode>("DEFAULT");
/** 当前选中的子场景 */
const activeSubMode = ref<PersonalFmSubMode>("EXERCISE");
/** 是否处于切换中 */
const switching = ref(false);

/** 打开对话框时同步当前正在生效的配置 */
watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    const currentOpt = status.fmOptions;
    activeMode.value = currentOpt?.mode ?? "DEFAULT";
    if (currentOpt?.submode) {
      activeSubMode.value = currentOpt.submode;
    }
  },
  { immediate: true },
);

/**
 * 切换模式
 * @param mode - 目标模式
 */
const selectMode = async (mode: PersonalFmMode): Promise<void> => {
  if (switching.value) return;
  activeMode.value = mode;

  if (mode !== "SCENE_RCMD") {
    switching.value = true;
    try {
      const modeLabel = MODES.find((m) => m.key === mode)?.title ?? "私人 FM";
      const ok = await player.playPersonalFm({ mode });
      if (ok) {
        toast.success(`已切换至 「${modeLabel}」`);
        emit("update:open", false);
      } else {
        toast.warning("模式切换失败，请稍后重试");
      }
    } catch {
      toast.warning("模式切换失败，请稍后重试");
    } finally {
      switching.value = false;
    }
  }
};

/**
 * 选中并切换场景
 * @param submode - 目标场景
 * @param label - 场景中文名
 */
const selectSubMode = async (submode: PersonalFmSubMode, label: string): Promise<void> => {
  if (switching.value) return;
  activeMode.value = "SCENE_RCMD";
  activeSubMode.value = submode;

  switching.value = true;
  try {
    const ok = await player.playPersonalFm({
      mode: "SCENE_RCMD",
      submode,
    });
    if (ok) {
      toast.success(`已切换至 「${label}」场景`);
      emit("update:open", false);
    } else {
      toast.warning("场景切换失败，请稍后重试");
    }
  } catch {
    toast.warning("场景切换失败，请稍后重试");
  } finally {
    switching.value = false;
  }
};
</script>

<template>
  <SDialog
    :open="open"
    :title="t('player.fm.modeSettings')"
    width="540px"
    @update:open="emit('update:open', $event)"
  >
    <FmModeChoices
      :active-mode="activeMode"
      :active-sub-mode="activeSubMode"
      :switching="switching"
      @mode="selectMode"
      @scene="selectSubMode"
    />
  </SDialog>
</template>
