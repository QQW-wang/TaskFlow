<script setup lang="ts">
import { ref } from 'vue'
import { Eye, EyeOff, ArrowRight, CheckCheck } from '@lucide/vue'
import { api, key, type User } from './data'
import Scenery from './Scenery.vue'
const emit = defineEmits<{ login: [User] }>()
const imported = globalThis.sessionStorage?.getItem('tf-imported') === '1'
const email = ref(''),
  password = ref(''),
  username = ref(''),
  confirm = ref(''),
  error = ref('')
const register = ref(false),
  visible = ref(false),
  remember = ref(false),
  busy = ref(false)
async function submit() {
  if (busy.value) return
  error.value = ''
  if (register.value && password.value !== confirm.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  busy.value = true
  try {
    const data = { email: email.value.trim(), password: password.value }
    if (register.value)
      await api('/auth/register', 'POST', { ...data, username: username.value.trim() })
    const res = await api<{ access_token: string; user: User }>('/auth/login', 'POST', data)
    ;(remember.value ? localStorage : sessionStorage).setItem(key, res.access_token)
    emit('login', res.user)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main class="login">
    <article>
      <strong class="brand"><CheckCheck />TaskFlow</strong>
      <div>
        <h1>把今天，<br />留给重要的事。</h1>
        <p>随手记录，安排日程，专注眼前的每一步。</p>
      </div>
      <Scenery />
    </article>
    <section>
      <form @submit.prevent="submit">
        <h1>{{ register ? '创建账号' : '欢迎回来' }}</h1>
        <p v-if="imported && !register">已打开迁入的旧版工作区，请使用原电脑账号登录。配对手机时请核对原账号。</p>
        <p v-else>{{ register ? '创建你的个人任务空间' : '登录 TaskFlow，继续你的计划。' }}</p>
        <label
          >邮箱<input
            v-model="email"
            type="email"
            placeholder="you@example.com"
            required
            autocomplete="email"
        /></label>
        <label v-if="register"
          >用户名<input
            v-model="username"
            placeholder="2–50 位中英文、数字或下划线"
            minlength="2"
            maxlength="50"
            required
            autocomplete="username"
        /></label>
        <label
          >密码<span class="field"
            ><input
              v-model="password"
              :type="visible ? 'text' : 'password'"
              placeholder="至少 8 位"
              minlength="8"
              maxlength="128"
              :autocomplete="register ? 'new-password' : 'current-password'"
              required />
            <button type="button" aria-label="切换密码可见性" @click="visible = !visible">
              <EyeOff v-if="visible" /><Eye v-else /></button></span
        ></label>
        <template v-if="register">
          <meter
            min="0"
            max="4"
            :value="
              Number(password.length >= 8) +
              Number(password.length >= 12) +
              Number(/\d/.test(password) && /[a-z]/i.test(password)) +
              Number(/[^a-z0-9]/i.test(password))
            "
            aria-label="密码强度"
          ></meter>
          <label
            >确认密码<input type="password" v-model="confirm" required autocomplete="new-password"
          /></label>
        </template>
        <label class="inline"
          ><input type="checkbox" v-model="remember" />在此设备保持登录至令牌到期</label
        >
        <span class="danger" role="alert">{{ error }}</span>
        <button class="primary" :disabled="busy">
          {{ busy ? '请稍候…' : register ? '注册并登录' : '登录' }}<ArrowRight />
        </button>
        <button
          type="button"
          class="accent"
          @click="
            () => {
              register = !register
              error = ''
              password = confirm = ''
            }
          "
        >
          {{ register ? '已有账号？去登录' : '还没有账号？免费注册' }}
        </button>
      </form>
    </section>
  </main>
</template>
