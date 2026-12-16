import { createApp } from 'vue'
import { initPluginHost } from '@sdk/host-api'
import App from './index.vue'

initPluginHost()
createApp(App).mount('#app')
