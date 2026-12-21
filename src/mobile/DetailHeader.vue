<script setup lang="ts">
import { PLATFORM_SHORT_NAME } from "@shared/types/platform";
import { search, home, mobile } from "@/i18n/locales/zh-CN.json";
import artistFallback from "@/assets/images/artist.jpg";
import { useMobile } from "./store";

defineProps<{ collapsed: boolean }>();
const m = useMobile();
const expanded = ref(false);
const kind = computed(() => m.target?.kind);
</script>

<template>
  <div
    class="detail-heading flex items-center transition-[gap] duration-300"
    :class="collapsed ? 'gap-3 folded' : 'gap-4'"
  >
    <SImg
      class="detail-art shrink-0 transition-[width] duration-300"
      :class="kind === 'artist' ? 'rounded-full' : 'rounded-xl'"
      :src="m.header?.cover ?? m.tracks[0]?.thumbnail"
      :fallback="kind === 'artist' ? artistFallback : undefined"
    />
    <div class="flex min-w-0 flex-1 flex-col items-start gap-2">
      <STag round size="small" type="default">
        {{
          m.target && kind
            ? m.target.source === "local"
              ? mobile.mine.device
              : m.target.source === "streaming"
                ? mobile.mine.server
                : PLATFORM_SHORT_NAME[m.target.source] + " · " + search.tabs[`${kind}s`]
            : "NCM"
        }}
      </STag>
      <h1
        class="font-bold transition-[font-size,line-height] duration-300"
        :class="collapsed ? 'text-xl line-clamp-1' : 'text-2xl line-clamp-2'"
      >
        {{ m.header?.title || m.target?.title || home.hero.daily.tag }}
      </h1>
      <div
        class="grid w-full transition-[grid-template-rows,opacity] duration-300"
        :class="collapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'"
      >
        <div class="overflow-hidden">
          <span v-if="m.header?.subtitle" class="text-sm text-on-surface-variant/70 line-clamp-2">
            {{ m.header.subtitle }}
          </span>
          <p v-else-if="m.view === 'daily'" class="text-sm text-on-surface-variant/70">
            {{ home.quickActions.daily.desc }}
          </p>
        </div>
      </div>
    </div>
  </div>
  <button
    v-if="m.header?.description"
    class="mt-3 w-full text-left text-sm text-on-surface-variant/70"
    :aria-expanded="expanded"
    @click="expanded = !expanded"
  >
    <span :class="{ 'line-clamp-2': !expanded }" class="flex-1 whitespace-pre-line">
      {{ m.header.description }}
    </span>
    <IconLucideChevronDown
      class="size-4 transition-transform"
      :class="{ 'rotate-180': expanded }"
    />
  </button>
</template>

<style scoped>
.detail-heading {
  position: sticky;
  top: -6px;
  z-index: 2;
  background: var(--paper);
  margin: 0 -8px;
  padding: 6px 8px;
}
.folded .detail-art {
  width: 72px;
}
@media (max-height: 510px) {
  .detail-heading {
    position: static;
  }
  .detail-heading .detail-art {
    width: 80px;
  }
}

.detail-art {
  width: clamp(100px, 32vw, 160px);
  aspect-ratio: 1;
}
</style>
