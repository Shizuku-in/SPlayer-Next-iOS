import "../../ios/bridge";
import { createApp } from "vue";
import { createPinia } from "pinia";
import MobileLayout from "./MobileLayout.vue";
import "./mobile.css";

createApp(MobileLayout).use(createPinia()).mount("#app");
