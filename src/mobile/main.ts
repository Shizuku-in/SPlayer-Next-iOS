import "../../ios/bridge";
import { createApp } from "vue";
import { SwitchRoot, SwitchThumb } from "reka-ui";
import { createPinia } from "pinia";
import MobileLayout from "./MobileLayout.vue";
import "virtual:uno.css";
import "../styles/transitions.css";
import "../styles/reduced-motion.css";
import "./mobile.css";

createApp(MobileLayout)
  .use(createPinia())
  .component("SwitchRoot", SwitchRoot)
  .component("SwitchThumb", SwitchThumb)
  .mount("#app");
