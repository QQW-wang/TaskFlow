import { createApp } from 'vue'
import App from './App.vue'
import './theme.css'
import { key, mobile } from './data'

async function start() {
  if (!mobile && location.hostname === '127.0.0.1' && location.hash === '#legacy') {
    history.replaceState(null, '', location.pathname)
    sessionStorage.setItem('tf-imported', '1')
  }
  const ticket = /^#desktop=([\w-]{43})$/.exec(location.hash)
  if (!mobile && location.hostname === '127.0.0.1' && ticket) {
    sessionStorage.removeItem('tf-imported')
    history.replaceState(null, '', location.pathname)
    try {
      const response = await fetch('/desktop/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: ticket[1] }),
      })
      if (!response.ok) throw Error()
      sessionStorage.setItem(key, (await response.json()).access_token)
    } catch {
      document.body.textContent = '本机入口已过期。请回到 TaskFlow 启动窗口，点击「打开工作区」。'
      return
    }
  }
  createApp(App).mount('#app')
}
void start()
