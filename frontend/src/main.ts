import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './assets/style.css'
import { installResizableTables } from './utils/resizableTables'

const app = createApp(App)
app.use(createPinia())
app.mount('#app')
installResizableTables(document.body)
