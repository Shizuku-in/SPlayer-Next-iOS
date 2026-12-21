import "../../ios/bridge";
import { createApp } from "vue";
import { createPinia } from "pinia";
import MobileLayout from "./MobileLayout.vue";
import "virtual:uno.css";
import "../styles/transitions.css";
import "../styles/reduced-motion.css";
import "./mobile.css";

createApp(MobileLayout).use(createPinia()).mount("#app");
