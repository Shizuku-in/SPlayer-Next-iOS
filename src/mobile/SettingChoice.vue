<script setup lang="ts" generic="T extends string | number">
const props = defineProps<{
  title: string;
  description?: string;
  options: readonly T[];
  modelValue: T;
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: T] }>();
/** 通过选项位置取回原始类型，保留 iOS 系统选择器和触控区域 */
function select(event: Event) {
  const option = props.options[(event.target as HTMLSelectElement).selectedIndex];
  if (option !== undefined) emit("update:modelValue", option);
}
</script>

<template>
  <label class="setting">
    <span>
      {{ title }}
      <small v-if="description" class="block text-sm text-on-surface-variant/70 mt-0.5">
        {{ description }}
      </small>
    </span>
    <span
      class="field relative flex items-center text-sm text-on-surface bg-field border border-solid border-on-surface/20 rounded-lg"
    >
      <select :aria-label="title" :value="modelValue" :disabled="disabled" @change="select">
        <option v-for="value in options" :key="value" :value="value">
          <slot :value="value" />
        </option>
      </select>
      <IconLucideChevronDown
        class="pointer-events-none absolute right-3 text-on-surface-variant/50"
      />
    </span>
  </label>
</template>
<style scoped>
small {
  white-space: normal;
  line-height: 1.45;
}
.field {
  width: clamp(126px, 34vw, 200px);
  flex: none;
  height: 34px;
}
.field select {
  width: 100%;
  padding: 0 28px 0 12px;
  text-overflow: ellipsis;
  height: 44px;
}
.field svg {
  width: 14px;
  height: 14px;
}
.field select:disabled {
  opacity: 0.5;
}
</style>
