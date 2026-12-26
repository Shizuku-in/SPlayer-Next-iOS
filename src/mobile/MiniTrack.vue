<script setup lang="ts">
import PlayerBarLyric from "@/components/player/PlayerBarLyric.vue";
import { useMobile } from "./store";

const m = useMobile();
const motion = usePreferredReducedMotion();
</script>

<template>
  <Transition name="slide-left" mode="out-in">
    <div v-if="m.current" :key="m.current.entryId" class="label">
      <SMarquee fit class="min-w-0 font-bold">{{ m.current.title }}</SMarquee>
      <PlayerBarLyric
        :lines="m.parsed?.lines ?? []"
        :index="
          m.state?.playing && m.state.preferences?.showLyricInBar !== false ? m.lyricIndex : -1
        "
        :active="!m.player && motion !== 'reduce'"
        :word-timed="m.parsed?.wordTimed && motion !== 'reduce'"
        :offset="m.state?.offsetMs"
        :mode="m.state?.preferences.barLyricMode"
      >
        <small key="artist">
          {{ m.state?.loading ? "载入中…" : m.current.artist || m.current.album || "本地音乐" }}
        </small>
      </PlayerBarLyric>
    </div>
  </Transition>
</template>
