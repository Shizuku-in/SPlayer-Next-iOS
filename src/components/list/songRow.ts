// @unocss-include
/** 桌面和移动端共用歌曲行的密度、边框和选中状态 */
export function songRowClass(
  compact: boolean,
  playing: boolean,
  batch = false,
  selected = false,
): string[] {
  if (compact) {
    return [
      "group flex items-center gap-3 pl-3 pr-4 h-14 rounded-lg cursor-pointer transition-colors duration-150",
      batch
        ? selected
          ? "bg-primary/10"
          : "hover:bg-on-surface/5"
        : playing
          ? "bg-primary/14"
          : "hover:bg-on-surface/6 active:bg-on-surface/10",
    ];
  }

  return [
    "group flex items-center gap-3 pl-3 pr-6 h-19 rounded-xl cursor-pointer border-2 border-solid transition-[background-color,border-color] duration-200",
    batch
      ? selected
        ? "bg-primary/10 border-primary/30"
        : "bg-surface-panel border-primary/12 hover:border-primary/20 hover:bg-on-surface/5"
      : playing
        ? "bg-primary/16 border-primary/40"
        : "bg-surface-panel border-primary/12 hover:border-primary/30 hover:bg-on-surface/8 active:bg-on-surface/12",
  ];
}
