<script setup lang="ts">
import type { Collection, MobileTarget } from "@shared/types/mobile";
import { home, mobile } from "@/i18n/locales/zh-CN.json";
import DiscoveryGrid from "./DiscoveryGrid.vue";
import { send, useMobile } from "./store";

const m = useMobile();
const emit = defineEmits<{ open: [target: MobileTarget]; visit: [view: Collection] }>();
const hour = new Date().getHours();
const greeting =
  home.greeting[
    hour < 6
      ? "dawn"
      : hour < 12
        ? "morning"
        : hour < 14
          ? "noon"
          : hour < 18
            ? "afternoon"
            : "evening"
  ];
const hero = computed(() => {
  const kind = m.home?.featured;
  if (!kind || !m.tracks.length) return;
  const text = home.hero[kind === "favorites" ? "liked" : kind];
  return {
    tag: text.tag,
    title: text.title.replace("{song}", m.tracks[0].title),
    subtitle: text.subtitle.replace("{count}", String(m.tracks.length)),
  };
});
const blocks = computed(() =>
  [
    {
      title: m.home?.featured === "daily" ? home.recommend.title : home.recommend.titleGuest,
      subtitle:
        m.home?.featured === "daily" ? home.recommend.subtitle : home.recommend.subtitleGuest,
      items: m.cards.filter((c) => c.kind === "playlist"),
    },
    { ...home.artists, items: m.cards.filter((c) => c.kind === "artist") },
    { ...home.albums, items: m.cards.filter((c) => c.kind === "album") },
  ].filter((b) => b.items.length),
);
</script>

<template>
  <div class="explore flex flex-col gap-5">
    <div class="flex items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-3xl font-bold text-on-surface">{{ greeting }}</h1>
        <p class="mt-2 text-sm text-on-surface-variant/70">{{ home.subtitle.plain1 }}</p>
      </div>
      <div v-if="m.home" class="flex shrink-0 gap-4 text-center">
        <button
          v-for="stat in [
            { label: mobile.recent, value: m.home.history, view: 'history' as const },
            { label: mobile.favorites, value: m.home.favorites, view: 'favorites' as const },
          ]"
          :key="stat.view"
          class="flex-col gap-1"
          @click="emit('visit', stat.view)"
        >
          <span class="text-xl font-bold tabular-nums">{{ stat.value }}</span>
          <span class="text-xs text-on-surface-variant/60">{{ stat.label }}</span>
        </button>
      </div>
    </div>
    <SCard v-if="hero" radius="xl" flush class="hero flex items-center gap-3 p-3">
      <button class="feature-art" :aria-label="hero.tag" @click="emit('visit', m.home!.featured)">
        <SImg :src="m.tracks[0].thumbnail" class="size-full rounded-lg" />
      </button>
      <div class="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
        <STag type="default" round size="small" class="self-start">{{ hero.tag }}</STag>
        <h2 class="line-clamp-2 text-xl font-bold text-on-surface leading-snug">
          {{ hero.title }}
        </h2>
        <p class="line-clamp-2 text-sm text-on-surface-variant/70">{{ hero.subtitle }}</p>
        <div class="mt-0.5 flex gap-2">
          <SButton type="primary" round size="small" @click="m.edit('select', 0)">
            <template #icon><IconLucidePlay /></template>
            {{ home.hero.play }}
          </SButton>
          <SButton
            variant="secondary"
            circle
            :size="40"
            :aria-label="home.hero.addQueue"
            @click="m.edit('appendAll', 0)"
          >
            <template #icon><IconLucidePlus /></template>
          </SButton>
        </div>
      </div>
    </SCard>
    <div class="grid grid-cols-2 gap-3">
      <SCard
        radius="xl"
        size="small"
        hoverable
        role="button"
        tabindex="0"
        class="flex items-center gap-2"
        @click="m.state?.signedIn.netease ? emit('visit', 'daily') : send({ type: 'accounts' })"
      >
        <span class="quick"><IconLucideCalendarDays /></span>
        <div class="min-w-0">
          <div class="truncate text-sm font-medium">{{ home.quickActions.daily.title }}</div>
          <div class="truncate text-xs text-on-surface-variant/50">
            {{ m.state?.signedIn.netease ? home.quickActions.daily.desc : mobile.signIn }}
          </div>
        </div>
      </SCard>
      <SCard
        radius="xl"
        size="small"
        hoverable
        role="button"
        tabindex="0"
        class="flex items-center gap-2"
        @click="emit('visit', 'local')"
      >
        <span class="quick"><IconLucideLibraryBig /></span>
        <div class="min-w-0">
          <div class="truncate text-sm font-medium">{{ home.hero.local.tag }}</div>
          <div class="truncate text-xs text-on-surface-variant/50">
            {{ mobile.localLists.replace("{count}", String(m.state?.playlists.length ?? 0)) }}
          </div>
        </div>
      </SCard>
    </div>
    <section class="flex flex-col gap-3">
      <h3 class="text-lg font-semibold">{{ home.continue.continueTitle }}</h3>
      <div v-if="m.home?.recent.length" class="recent">
        <SCard
          v-for="(song, i) in m.home.recent"
          :key="song.source + song.id"
          radius="xl"
          size="small"
          hoverable
          role="button"
          tabindex="0"
          class="flex items-center gap-3"
          @click="m.edit('select', m.tracks.length + i)"
        >
          <span
            class="w-5 text-center text-sm font-semibold tabular-nums text-on-surface-variant/30"
          >
            {{ String(i + 1).padStart(2, "0") }}
          </span>
          <SImg :src="song.thumbnail" class="size-12 shrink-0 rounded-lg" />
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm">{{ song.title }}</div>
            <div class="truncate text-xs text-on-surface-variant/50">{{ song.artist }}</div>
          </div>
        </SCard>
      </div>
      <div
        v-else
        class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-on-surface/12 py-6 text-on-surface-variant/50"
      >
        <IconLucideHeadphones class="size-7" />
        <span class="text-sm">{{ home.continue.empty }}</span>
      </div>
    </section>
    <div v-if="m.busy" class="grid grid-cols-3 gap-4" role="status" aria-label="正在读取">
      <div v-for="i in 3" :key="i" class="aspect-square rounded-xl bg-on-surface/5 animate-pulse" />
    </div>
    <div v-else-if="m.home?.incomplete || m.loadError" class="account">
      <span>{{ m.loadError || mobile.incomplete }}</span>
      <button @click="m.browse()">
        <IconLucideRefreshCw />
        重试
      </button>
    </div>
    <section v-for="block in blocks" :key="block.title" class="flex flex-col gap-3">
      <div>
        <h3 class="text-lg font-semibold text-on-surface">{{ block.title }}</h3>
        <p class="mt-0.5 text-xs text-on-surface-variant/50">{{ block.subtitle }}</p>
      </div>
      <DiscoveryGrid strip :items="block.items" @open="emit('open', $event)" />
    </section>
  </div>
</template>

<style scoped>
.explore h3 {
  margin: 0;
}
.feature-art {
  width: clamp(84px, 26vw, 128px);
  aspect-ratio: 1;
  flex: none;
}
.quick {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  flex: none;
  border-radius: 8px;
  background: rgb(var(--s-primary) / 0.1);
  color: var(--accent);
}
.recent {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
}
@media (max-width: 360px) {
  .hero {
    gap: 10px;
  }
  .hero .s-button {
    font-size: 12px;
  }
  .quick {
    display: none;
  }
  .explore > div:first-child p {
    font-size: 12px;
  }
}
</style>
