<script setup lang="ts">
defineProps<{ title: string }>();
</script>

<template>
  <section class="mb-8 last:mb-0">
    <h3
      class="animate-slide-in-item flex items-center gap-2 text-lg font-semibold text-on-surface mb-3 px-1"
    >
      <span class="w-0.75 h-4 rounded-full bg-primary" />
      {{ title }}
    </h3>
    <div class="rows flex flex-col gap-2.5"><slot /></div>
  </section>
</template>
<style scoped>
h3 {
  margin-top: 0;
}
.rows :slotted(.setting) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.875rem 1rem;
  background: var(--surface);
  border: 1px solid rgb(var(--s-outline-variant) / 0.15);
  border-radius: 0.75rem;
  font-size: 1rem;
  text-align: left;
  animation: slide-in-item 250ms cubic-bezier(0.25, 0.46, 0.45, 0.94) backwards;
}
.rows :slotted(.setting:nth-child(2)) {
  animation-delay: 30ms;
}
.rows :slotted(.setting:nth-child(3)) {
  animation-delay: 60ms;
}
.rows :slotted(.setting:nth-child(4)) {
  animation-delay: 90ms;
}
.rows :slotted(.setting:nth-child(5)) {
  animation-delay: 120ms;
}
.rows :slotted(.setting:nth-child(6)) {
  animation-delay: 150ms;
}
:root[data-reduced-motion] .rows :slotted(.setting) {
  animation: none;
}
</style>
