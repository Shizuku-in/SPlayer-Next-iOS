/** 桌面与移动端共用 AMLL 的弹簧参数和时间优化规则 */
export const amllDefaults = {
  useAMSpring: true,
  amllVerticalSpringMass: 1,
  amllVerticalSpringDamping: 15,
  amllVerticalSpringStiffness: 100,
  amllVerticalSpringSoft: false,
  amllScaleSpringMass: 1,
  amllScaleSpringDamping: 20,
  amllScaleSpringStiffness: 100,
  amllScaleSpringSoft: false,
  amllCleanUnintentionalOverlaps: true,
  amllTryAdvanceStartTime: true,
  amllSyncMainAndBackgroundLines: true,
  amllNormalizeSpaces: true,
  amllResetLineTimestamps: true,
};
