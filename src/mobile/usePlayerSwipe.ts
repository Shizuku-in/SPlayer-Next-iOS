import { useMobile, send } from "./store";

/** 只在封面和迷你栏接管单指手势，滑动过程中不向核心发送命令 */
export function usePlayerSwipe() {
  const m = useMobile();
  const reduced = usePreferredReducedMotion();
  const panel = useTemplateRef<HTMLElement>("panel");
  const shell = useTemplateRef<HTMLElement>("shell");
  const dragging = ref(false);
  let start: PointerEvent | undefined;
  let axis: "x" | "y" | undefined;
  let target: HTMLElement | undefined;
  let animation: Animation | undefined;
  let swiped = false;

  /** 中断时还原两个图层，不改变展开状态 */
  function clear() {
    animation?.cancel();
    animation = undefined;
    if (target) target.style.removeProperty("translate");
    panel.value?.style.removeProperty("transform");
    shell.value?.style.removeProperty("transform");
    shell.value?.style.removeProperty("opacity");
    target = start = axis = undefined;
    dragging.value = false;
  }
  onBeforeUnmount(clear);
  watch([() => m.current?.entryId, reduced, useDocumentVisibility()], clear);

  /** 多指操作不参与切歌，保留按钮原有的键盘点击 */
  function beginSwipe(event: PointerEvent) {
    if (animation) return;
    if (!event.isPrimary) {
      clear();
      swiped = true;
      return;
    }
    swiped = false;
    if (event.pointerType === "mouse") return;
    start = event;
    target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
  }

  /** 只更新合成属性，展开方向首次移动时才挂载播放页 */
  function moveSwipe(event: PointerEvent) {
    if (!start || !target || start.pointerId !== event.pointerId) return;
    const x = event.clientX - start.clientX;
    const y = event.clientY - start.clientY;
    if (Math.max(Math.abs(x), Math.abs(y)) > 14) swiped = true;
    if (!swiped || reduced.value === "reduce") return;
    if (!axis) {
      if (Math.abs(x) > Math.abs(y) * 1.5) axis = "x";
      else if (Math.abs(y) > Math.abs(x) * 1.5 && (m.player ? y > 0 : y < 0)) axis = "y";
    }
    if (axis === "x") target.style.translate = Math.tanh(x / 100) * 36 + "px";
    if (axis !== "y") return;
    dragging.value = true;
    const offset = Math.min(innerHeight, Math.max(0, (m.player ? 0 : innerHeight) + y));
    nextTick(() => {
      if (!dragging.value || !panel.value || !shell.value) return;
      const ratio = offset / innerHeight;
      panel.value.style.transform = "translateY(" + offset + "px)";
      shell.value.style.transform = "scale(" + (0.95 + 0.05 * ratio) + ")";
      shell.value.style.opacity = String(ratio);
    });
  }

  /** 释放后从当前位置继续到目标，短滑或系统取消时回弹 */
  async function endSwipe(event: PointerEvent) {
    if (!start || event.pointerId !== start.pointerId) return;
    const x = event.clientX - start.clientX;
    const y = event.clientY - start.clientY;
    start = undefined;
    const cancelled = event.type === "pointercancel";
    swiped ||= cancelled || Math.max(Math.abs(x), Math.abs(y)) > 14;
    const vertical =
      !cancelled && axis !== "x" && Math.abs(y) >= 60 && Math.abs(y) > Math.abs(x) * 1.5;
    const open = vertical ? y < 0 : m.player;
    if (!cancelled && axis !== "y" && Math.abs(x) >= 54 && Math.abs(x) > Math.abs(y) * 1.5)
      send({ type: x < 0 ? "next" : "previous" });
    if (dragging.value && panel.value && shell.value) {
      const options = {
        duration: 280,
        easing: "cubic-bezier(0.25, 1, 0.35, 1)",
        fill: "forwards" as const,
      };
      const slide = (animation = panel.value.animate(
        [
          { transform: panel.value.style.transform },
          { transform: open ? "translateY(0)" : "translateY(100%)" },
        ],
        options,
      ));
      const background = shell.value.animate(
        [
          { opacity: shell.value.style.opacity, transform: shell.value.style.transform },
          { opacity: open ? 0 : 1, transform: open ? "scale(0.95)" : "scale(1)" },
        ],
        options,
      );
      await slide.finished.catch(() => {});
      background.cancel();
      if (animation !== slide) return;
    } else if (target?.style.translate) {
      target.animate([{ translate: target.style.translate }, { translate: "0px" }], {
        duration: 200,
        easing: "ease-out",
      });
    }
    m.player = open;
    clear();
  }

  /** 忽略滑动结束后系统补发的点击 */
  function tapped(event: MouseEvent) {
    return !animation && (!event.detail || !swiped);
  }

  return {
    dragging,
    tapped,
    swipe: {
      pointerdown: beginSwipe,
      pointermove: moveSwipe,
      pointerup: endSwipe,
      pointercancel: endSwipe,
    },
  };
}
