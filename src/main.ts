import { createApp } from 'vue'
import App from './App.vue'
import { forgetOldDrafts } from './lib/draft'
import './style.css'
forgetOldDrafts()
createApp(App).mount('#app')
