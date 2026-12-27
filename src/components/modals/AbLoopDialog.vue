<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import * as abLoop from "@/services/abLoop";
import type { AbLoopAction } from "@shared/types/abLoop";

defineProps<{ open: boolean }>();

const emit = defineEmits<{ "update:open": [value: boolean] }>();

const { t } = useI18n();
const status = useStatusStore();

/** 将通用面板的毫秒操作转给桌面端循环服务 */
function edit(action: AbLoopAction, delta = 0) {
  switch (action) {
    case "enable":
    case "disable":
      abLoop.setEnabled(action === "enable");
      break;
    case "setA":
    case "setB":
      abLoop[action](status.position);
      break;
    case "nudgeA":
    case "nudgeB":
      abLoop[action](delta / 1000);
      break;
    case "clearA":
    case "clearB":
      abLoop[action]();
  }
}
</script>

<template>
  <SDialog
    :open="open"
    :title="t('abLoop.title')"
    width="440px"
    @update:open="emit('update:open', $event)"
  >
    <AbLoopPanel
      :loop="status.abLoop"
      :label="(key) => t(`abLoop.${key}`, { n: 0.1 })"
      @action="edit"
    />

    <template #footer="{ close }">
      <SButton type="primary" @click="close">{{ t("common.close") }}</SButton>
    </template>
  </SDialog>
</template>
