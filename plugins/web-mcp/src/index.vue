<template>
  <main class="mcp-panel" :class="{ 'is-modal-open': modalOpen }">
    <header class="mcp-header">
      <div class="mcp-header-copy">
        <h1 class="mcp-page-title">网页端 MCP</h1>
        <p class="mcp-hint">
          管理 ChatGPT 与 Gemini 隧道连接、公网授权及本地项目目录权限。
        </p>
      </div>
      <div class="mcp-header-actions">
        <span v-if="anyActive" class="mcp-active-pill">连接运行中</span>
        <button class="mcp-button" type="button" @click="guideRef?.open()">
          <BookOpen :size="15" aria-hidden="true" />
          <span>使用手册</span>
        </button>
      </div>
    </header>
    <template v-if="state">
      <div class="mcp-connections">
        <section
          v-for="item in providers"
          :key="item.id"
          class="mcp-card mcp-provider"
        >
          <header class="mcp-provider-head">
            <span class="mcp-provider-icon" aria-hidden="true">
              <span
                v-if="item.id === 'chatgpt'"
                class="mcp-brand-icon mcp-openai-icon"
              />
              <AiIcon v-else name="gemini" class-name="mcp-brand-icon" />
            </span>
            <div class="mcp-provider-info">
              <div class="mcp-provider-title">
                <h2 class="mcp-title">{{ item.name }}</h2>
                <span class="mcp-mode">{{
                  item.mode || geminiModes[state.geminiConfig.mode]
                }}</span>
              </div>
              <p class="mcp-hint">{{ item.hint }}</p>
            </div>
            <div class="mcp-connection-actions">
              <button
                v-if="item.id === 'gemini' && state.gemini.canRetry"
                class="mcp-button"
                type="button"
                :disabled="busy || geminiDirty"
                @click="startConnection(item.id)"
              >
                重试连接
              </button>
              <button
                class="mcp-switch"
                type="button"
                role="switch"
                :aria-label="`${item.name} 连接`"
                :aria-checked="active(item.id)"
                :title="connectionAction(item.id)"
                :disabled="
                  busy ||
                  (!active(item.id) &&
                    (item.id === 'chatgpt' ? !chatgptConfigured : geminiDirty))
                "
                @click="changeConnection(item.id)"
              >
                <span class="mcp-switch-track" aria-hidden="true" />
              </button>
              <span
                class="mcp-status"
                :class="state[item.id].lifecycle"
                :title="state[item.id].error || undefined"
                role="status"
              >
                {{ statusLabels[state[item.id].lifecycle] }}
              </span>
            </div>
          </header>

          <div v-if="item.id === 'gemini'" role="status">
            <p
              v-if="geminiStatusMessage"
              class="mcp-connection-note"
              :class="[
                state.gemini.lifecycle,
                { 'has-issue': state.gemini.connectionIssue }
              ]"
            >
              <Activity :size="16" aria-hidden="true" />
              <span>{{ geminiStatusMessage }}</span>
            </p>
          </div>

          <div class="mcp-provider-row mcp-settings-entry">
            <span class="mcp-field-label">
              <KeyRound :size="15" class="mcp-label-icon" aria-hidden="true" />
              {{
                item.id === "chatgpt"
                  ? state.chatgptConfig.tunnelId
                    ? `Tunnel: ${state.chatgptConfig.tunnelId}`
                    : "未配置 Tunnel ID"
                  : `隧道: ${geminiModes[state.geminiConfig.mode]}`
              }}
            </span>
            <button
              class="mcp-button"
              type="button"
              :disabled="busy"
              @click="openSettingsModal(item.id)"
            >
              打开设置
            </button>
          </div>

          <div
            v-if="item.id === 'gemini'"
            class="mcp-provider-row mcp-endpoint"
          >
            <span class="mcp-field-label"
              ><Link2 :size="16" class="mcp-label-icon" aria-hidden="true" />
              {{
                !state.gemini.mcpUrl && geminiUrl ? "上次 MCP 地址" : "MCP 地址"
              }}</span
            >
            <code v-if="geminiUrl" class="mcp-output">{{ geminiUrl }}</code>
            <span v-else class="mcp-output mcp-output-placeholder">{{
              ["error", "disconnected"].includes(state.gemini.lifecycle)
                ? "公网地址未就绪"
                : active("gemini")
                  ? "等待公网地址就绪"
                  : "启动连接后显示公网 MCP 地址"
            }}</span>
            <template v-if="state.gemini.mcpUrl">
              <button
                class="mcp-button"
                type="button"
                :disabled="busy"
                @click="copyUrl"
              >
                <Copy :size="14" aria-hidden="true" /> 复制地址
              </button>
              <button
                class="mcp-button mcp-accent-button"
                type="button"
                :disabled="busy"
                @click="generateCode"
              >
                <KeyRound :size="14" aria-hidden="true" /> 生成授权码
              </button>
            </template>
          </div>
          <div
            v-if="item.id === 'gemini' && pairingCode"
            class="mcp-provider-row mcp-endpoint"
          >
            <span class="mcp-field-label"
              ><KeyRound :size="15" class="mcp-label-icon" aria-hidden="true" />
              一次性授权码</span
            >
            <code class="mcp-output">{{ pairingCode }}</code>
            <button class="mcp-button" type="button" @click="copyCode">
              <Copy :size="14" aria-hidden="true" /> 复制授权码
            </button>
          </div>

          <footer class="mcp-provider-row mcp-observations">
            <span class="mcp-observation"
              ><Clock3 :size="16" class="mcp-label-icon" aria-hidden="true" />
              最近工具调用：
              <span class="mcp-value">{{
                formatDateTime(state[item.id].lastToolCallAt)
              }}</span></span
            >
            <span v-if="item.id === 'gemini'" class="mcp-observation"
              ><Activity :size="16" class="mcp-label-icon" aria-hidden="true" />
              最近授权：
              <span class="mcp-value">{{
                formatDateTime(state.gemini.lastAuthorizedAt)
              }}</span></span
            >
            <span class="mcp-observation"
              ><Layers :size="16" class="mcp-label-icon" aria-hidden="true" />
              已授权项目：
              <span class="mcp-value">{{ grantCounts[item.id] }} 个</span></span
            >
            <button
              v-if="item.id === 'gemini'"
              class="mcp-button"
              type="button"
              aria-haspopup="dialog"
              @click="diagnosticsOpen = true"
            >
              <Activity :size="14" aria-hidden="true" /> 连接诊断
            </button>
          </footer>
        </section>
      </div>

      <div class="mcp-workspace">
        <section class="mcp-card mcp-workspace-card">
          <header class="mcp-section-head">
            <h2 class="mcp-title">
              <Layers :size="19" class="mcp-label-icon" aria-hidden="true" />
              项目授权
            </h2>
            <button
              class="mcp-button mcp-accent-button"
              type="button"
              :disabled="busy"
              @click="registerProject"
            >
              <Plus :size="16" aria-hidden="true" /> 注册目录
            </button>
          </header>
          <p class="mcp-hint">
            新注册的项目默认向 Gemini 和已配置隧道的 ChatGPT
            开放整个项目的读写权限。展开项目可调整授权范围或撤销授权。
          </p>
          <p v-if="!projects.length" class="mcp-empty-projects">
            尚未注册项目。
          </p>
          <ProjectGrantList
            v-else
            v-model:grant-roots="grantRoots"
            :projects="projects"
            :providers="providers"
            :selected-id="projectId"
            :has-chatgpt-tunnel="Boolean(state.chatgptConfig.tunnelId)"
            :busy="busy"
            @toggle="toggleProject"
            @save-grant="saveGrant"
            @open-terminal="openProjectTerminal"
            @unregister="unregisterProject"
          />
        </section>

        <section class="mcp-card mcp-workspace-card">
          <header class="mcp-section-head">
            <h2 class="mcp-title">
              <Clock3 :size="19" class="mcp-label-icon" aria-hidden="true" />
              活动记录
            </h2>
            <button
              class="mcp-button mcp-accent-button"
              type="button"
              :disabled="busy || loadingActivity"
              @click="loadActivity()"
            >
              <RefreshCw :size="14" aria-hidden="true" /> 刷新记录
            </button>
          </header>
          <p
            v-if="!activity.length"
            class="mcp-hint mcp-empty-activity"
            role="status"
          >
            {{ loadingActivity ? "正在读取记录…" : "暂无工具调用记录。" }}
          </p>
          <ol v-else class="mcp-records" aria-label="工具调用记录">
            <li v-for="entry in activity" :key="entry.id" class="mcp-record">
              <div class="mcp-record-head">
                <code class="mcp-record-tool">{{ entry.tool }}</code>
                <span
                  class="mcp-outcome"
                  :class="`mcp-outcome-${entry.outcome}`"
                  >{{ activityLabels[entry.outcome] }}</span
                >
              </div>
              <div class="mcp-record-meta">
                <span>{{
                  entry.provider === "chatgpt" ? "ChatGPT" : "Gemini"
                }}</span>
                <span v-if="entry.projectName">{{ entry.projectName }}</span>
                <time :datetime="entry.startedAt">{{
                  formatDateTime(entry.startedAt)
                }}</time>
                <span>{{ entry.durationMs }} ms</span>
              </div>
              <p v-if="entry.summary" class="mcp-record-summary">
                {{ entry.summary }}
              </p>
            </li>
          </ol>
          <button
            v-if="nextActivity"
            class="mcp-button mcp-record-more"
            type="button"
            :disabled="loadingActivity"
            @click="loadActivity(nextActivity)"
          >
            加载更早记录
          </button>
        </section>
      </div>
    </template>
    <p v-else-if="!stateReadFailed" class="mcp-hint" role="status">
      正在读取连接状态…
    </p>
    <BaseModal
      v-if="diagnosticsOpen"
      class="mcp-diagnostics-modal"
      title="Gemini 连接诊断"
      role="dialog"
      aria-modal="true"
      aria-label="Gemini 连接诊断"
      @close="diagnosticsOpen = false"
    >
      <p v-if="!diagnostics.length" class="mcp-hint" role="status">
        暂无连接诊断记录。
      </p>
      <ul v-else class="mcp-diagnostics">
        <li
          v-for="entry in diagnostics"
          :key="entry.key"
          class="mcp-diagnostic"
        >
          <span>{{ entry.label }}</span>
          <span v-if="entry.status">{{ `HTTP ${entry.status}` }}</span>
          <span v-if="entry.detail">{{
            diagnosticDetails[entry.detail] || entry.detail
          }}</span>
          <time :datetime="entry.at">{{ formatDateTime(entry.at) }}</time>
        </li>
      </ul>
    </BaseModal>
    <BaseModal
      v-if="settingsModalProvider === 'chatgpt'"
      class="mcp-settings-modal"
      title="ChatGPT 连接设置"
      role="dialog"
      aria-modal="true"
      aria-label="ChatGPT 连接设置"
      @close="closeSettingsModal"
    >
      <form class="mcp-modal-form" @submit.prevent="save">
        <label class="mcp-field">
          <span class="mcp-field-label">
            <KeyRound :size="15" class="mcp-label-icon" aria-hidden="true" />
            Tunnel ID
          </span>
          <input
            v-model.trim="tunnelId"
            class="mcp-input"
            placeholder="请输入 Tunnel ID"
            required
            autocomplete="off"
            :disabled="busy || active('chatgpt')"
          />
        </label>
        <label class="mcp-field">
          <span class="mcp-field-label">
            <KeyRound :size="15" class="mcp-label-icon" aria-hidden="true" />
            Runtime API Key
          </span>
          <input
            v-model="apiKey"
            class="mcp-input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            placeholder="请输入 API Key"
            :readonly="active('chatgpt')"
            :disabled="busy"
          />
        </label>
        <div class="mcp-settings-actions">
          <button
            class="mcp-button mcp-accent-button"
            type="submit"
            :disabled="busy || active('chatgpt')"
          >
            保存
          </button>
        </div>
      </form>
    </BaseModal>
    <BaseModal
      v-if="settingsModalProvider === 'gemini'"
      class="mcp-settings-modal"
      title="Gemini 高级连接设置"
      role="dialog"
      aria-modal="true"
      aria-label="Gemini 高级连接设置"
      @close="closeSettingsModal"
    >
      <div class="mcp-modal-stack">
        <form class="mcp-settings-form" @submit.prevent="saveGemini">
          <label class="mcp-field">
            <span class="mcp-field-label">隧道</span>
            <select
              v-model="gemini.mode"
              class="mcp-input"
              :disabled="busy || active('gemini')"
            >
              <option
                v-for="(label, key) in geminiModes"
                :key="key"
                :value="key"
              >
                {{ label }}
              </option>
            </select>
          </label>
          <label class="mcp-field-label mcp-settings-check">
            <input
              v-model="gemini.dcr"
              type="checkbox"
              :disabled="busy || active('gemini')"
            />
            允许动态注册（DCR）
          </label>
          <template v-if="gemini.mode === 'named'">
            <label class="mcp-field">
              <span class="mcp-field-label">公网域名</span>
              <input
                v-model.trim="gemini.origin"
                class="mcp-input"
                type="url"
                placeholder="https://mcp.example.com"
                :disabled="busy || active('gemini')"
                required
              />
            </label>
            <label class="mcp-field">
              <span class="mcp-field-label">本机端口</span>
              <input
                v-model.number="gemini.port"
                class="mcp-input"
                type="number"
                min="1"
                max="65535"
                :disabled="busy || active('gemini')"
                required
              />
            </label>
            <label class="mcp-field mcp-settings-wide">
              <span class="mcp-field-label">Tunnel Token</span>
              <input
                v-model.trim="gemini.token"
                class="mcp-input"
                type="password"
                autocomplete="off"
                :placeholder="
                  state.geminiConfig.identity
                    ? '已保存，可留空'
                    : 'Cloudflare Tunnel Token'
                "
                :disabled="busy || active('gemini')"
              />
            </label>
            <p class="mcp-hint mcp-settings-wide">
              Cloudflare 主机名路由的服务地址填
              <code>http://127.0.0.1:{{ gemini.port }}</code
              >。
            </p>
          </template>
          <template v-if="gemini.mode === 'pages'">
            <label class="mcp-field">
              <span class="mcp-field-label">Pages 公网域名</span>
              <input
                v-model.trim="gemini.origin"
                class="mcp-input"
                type="url"
                placeholder="https://cloudflare-mcp.pages.dev/d/<设备>"
                :disabled="busy || active('gemini')"
                required
              />
            </label>
            <label class="mcp-field">
              <span class="mcp-field-label">本机端口</span>
              <input
                v-model.number="gemini.port"
                class="mcp-input"
                type="number"
                min="1"
                max="65535"
                :disabled="busy || active('gemini')"
                required
              />
            </label>
            <label class="mcp-field mcp-settings-wide">
              <span class="mcp-field-label">Relay 地址</span>
              <input
                v-model.trim="gemini.relayUrl"
                class="mcp-input"
                type="url"
                placeholder="wss://...workers.dev/bridge/connect"
                :disabled="busy || active('gemini')"
                required
              />
            </label>
            <div class="mcp-field mcp-settings-wide">
              <label class="mcp-field-label" for="gemini-bridge-token"
                >Bridge Token</label
              >
              <div class="mcp-token-control">
                <input
                  id="gemini-bridge-token"
                  :value="gemini.token || bridgeTokenPreview"
                  class="mcp-input mcp-token-input"
                  :type="bridgeTokenVisible ? 'text' : 'password'"
                  autocomplete="new-password"
                  spellcheck="false"
                  :placeholder="
                    bridgeTokenSaved ? '已保存，可留空' : 'Bridge Token'
                  "
                  :readonly="active('gemini')"
                  :disabled="busy"
                  @input="editBridgeToken"
                />
                <button
                  class="mcp-button mcp-token-toggle"
                  type="button"
                  :disabled="
                    busy ||
                    bridgeTokenLoading ||
                    (!gemini.token && !bridgeTokenSaved)
                  "
                  :aria-label="
                    bridgeTokenVisible
                      ? '隐藏 Bridge Token'
                      : '显示 Bridge Token'
                  "
                  :title="
                    bridgeTokenLoading
                      ? '读取中'
                      : bridgeTokenVisible
                        ? '隐藏 Bridge Token'
                        : '显示 Bridge Token'
                  "
                  :aria-pressed="bridgeTokenVisible"
                  :aria-busy="bridgeTokenLoading"
                  @click="toggleBridgeToken"
                >
                  <EyeOff
                    v-if="bridgeTokenVisible"
                    :size="15"
                    aria-hidden="true"
                  />
                  <Eye v-else :size="15" aria-hidden="true" />
                </button>
              </div>
            </div>
            <label class="mcp-field mcp-settings-wide">
              <span class="mcp-field-label">出站代理（可选）</span>
              <input
                v-model.trim="gemini.proxy"
                class="mcp-input"
                placeholder="http://127.0.0.1:7897"
                :disabled="busy || active('gemini')"
              />
            </label>
          </template>
          <div class="mcp-settings-actions mcp-settings-wide">
            <button
              class="mcp-button mcp-accent-button"
              type="submit"
              :disabled="busy || active('gemini') || !geminiDirty"
            >
              保存设置
            </button>
          </div>
        </form>
        <form
          class="mcp-settings-form mcp-oauth-form"
          @submit.prevent="
            manageClient(manualClient ? 'replace-client' : 'configure-client')
          "
        >
          <label class="mcp-field mcp-settings-wide">
            <span class="mcp-field-label">手工 OAuth 回调</span>
            <input
              v-model.trim="redirectUri"
              class="mcp-input"
              type="url"
              placeholder="粘贴 Gemini 显示的完整回调地址"
              :disabled="busy || !state.gemini.mcpUrl"
              required
            />
          </label>
          <div class="mcp-settings-actions mcp-settings-wide">
            <button
              class="mcp-button"
              type="submit"
              :disabled="busy || !state.gemini.mcpUrl"
            >
              {{ manualClient ? "替换客户端" : "签发客户端" }}
            </button>
            <button
              v-if="manualClient"
              class="mcp-button"
              type="button"
              :disabled="busy"
              @click="manageClient('revoke-client')"
            >
              撤销
            </button>
          </div>
        </form>
        <div v-if="manualClient" class="mcp-endpoint">
          <span class="mcp-field-label">Client ID</span>
          <code class="mcp-output">{{ manualClient.clientId }}</code>
          <button
            class="mcp-button"
            type="button"
            @click="copyClientValue(manualClient.clientId, 'Client ID')"
          >
            复制 ID
          </button>
        </div>
        <div v-if="clientSecret" class="mcp-endpoint">
          <span class="mcp-field-label">Client Secret（仅本次可复制）</span>
          <button
            class="mcp-button"
            type="button"
            @click="copyClientValue(clientSecret, 'Client Secret')"
          >
            复制密钥
          </button>
          <button class="mcp-button" type="button" @click="clientSecret = ''">
            隐藏
          </button>
        </div>
      </div>
    </BaseModal>
    <WebMcpGuide ref="guideRef" />
  </main>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import {
  Activity,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Link2,
  Plus,
  BookOpen,
  RefreshCw
} from "lucide-vue-next"
import { backendApi, systemApi } from "@sdk/host-api"
import AiIcon from "@/components/AiIcon.vue"
import BaseModal from "@/components/BaseModal.vue"
import ProjectGrantList from "@/components/ProjectGrantList.vue"
import WebMcpGuide from "@/components/WebMcpGuide.vue"
import { formatDateTime } from "@/utils/formatters"
import { createMessage } from "@sdk/message"

const providers = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    mode: "Secure Tunnel",
    hint: "在 ChatGPT 中选择 Tunnel ID。本机 tunnel-client 用 Runtime API Key 连接 OpenAI，并用本次启动生成的本地凭据访问 MCP。"
  },
  {
    id: "gemini",
    name: "Gemini",
    hint: "在 Gemini 自定义应用中填写公网 MCP 地址。用有效期 5 分钟的一次性授权码完成授权，之后 Gemini 用 OAuth 访问令牌调用。"
  }
]
const statusLabels = {
  stopped: "未启动",
  downloading: "正在下载连接组件",
  starting: "连接中",
  running: "连接就绪",
  disconnected: "暂时不可用",
  error: "连接失败"
}
const guideRef = ref(null)
const state = ref(null)
const anyActive = computed(
  () =>
    !!state.value?.chatgpt?.startRequested ||
    !!state.value?.gemini?.startRequested
)
const tunnelId = ref("")
const apiKey = ref("")
const pairingCode = ref("")
const geminiModes = {
  quick: "Quick Tunnel",
  named: "Named Tunnel",
  pages: "Pages Bridge"
}
const gemini = ref({
  mode: "quick",
  dcr: true,
  origin: "",
  port: 8788,
  token: "",
  relayUrl: "",
  proxy: ""
})
const bridgeTokenSaved = computed(
  () =>
    state.value?.geminiConfig.mode === "pages" &&
    state.value.geminiConfig.tokenConfigured
)
const bridgeTokenPreview = ref("")
const bridgeTokenVisible = ref(false)
const bridgeTokenLoading = ref(false)
let bridgeTokenRequest = 0

watch(
  [() => gemini.value.mode, () => state.value?.geminiConfig.revision],
  hideBridgeToken,
  { flush: "sync" }
)

const geminiDirty = computed(() => {
  const saved = state.value?.geminiConfig
  if (!saved) return false
  const { mode, dcr, origin, port, token, relayUrl, proxy } = gemini.value
  return (
    mode !== saved.mode ||
    dcr !== saved.dcr ||
    (mode === "named" &&
      (origin !== (saved.origin || "") || port !== saved.port || !!token)) ||
    (mode === "pages" &&
      (origin !== (saved.origin || "") ||
        port !== saved.port ||
        relayUrl !== (saved.relayUrl || "") ||
        proxy !== (saved.proxy || "") ||
        !!token))
  )
})
const manualClient = computed(() => state.value?.gemini.manualClient)
const redirectUri = ref("")
const clientSecret = ref("")
// 弹窗复用状态轮询获取的诊断记录。
const diagnosticsOpen = ref(false)
const settingsModalProvider = ref("")

function openSettingsModal(provider) {
  settingsModalProvider.value = provider
}

function closeSettingsModal() {
  if (settingsModalProvider.value === "gemini") hideBridgeToken()
  settingsModalProvider.value = ""
}

const modalOpen = computed(
  () => diagnosticsOpen.value || Boolean(settingsModalProvider.value)
)

let savedPanelScrollTop = 0
let savedBodyOverflow = ""
let savedHtmlOverflow = ""

function onPanelWheel(event) {
  if (!modalOpen.value) return
  const target = event.target
  const panel =
    target instanceof Element ? target.closest(".base-modal__panel") : null
  if (!panel) {
    event.preventDefault()
    return
  }
  const { scrollTop, scrollHeight, clientHeight } = panel
  const deltaY = event.deltaY
  if (
    (deltaY < 0 && scrollTop <= 0) ||
    (deltaY > 0 && scrollTop + clientHeight >= scrollHeight - 1)
  ) {
    event.preventDefault()
  }
}

function setModalScrollLock(locked) {
  const mainEl = document.querySelector(".mcp-panel")
  if (locked) {
    if (mainEl instanceof HTMLElement) {
      savedPanelScrollTop = mainEl.scrollTop
      mainEl.scrollTop = savedPanelScrollTop
    }
    savedBodyOverflow = document.body.style.overflow
    savedHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = "hidden"
    document.documentElement.style.overflow = "hidden"
    window.addEventListener("wheel", onPanelWheel, { passive: false })
    window.addEventListener("touchmove", onPanelWheel, { passive: false })
  } else {
    window.removeEventListener("wheel", onPanelWheel)
    window.removeEventListener("touchmove", onPanelWheel)
    document.body.style.overflow = savedBodyOverflow
    document.documentElement.style.overflow = savedHtmlOverflow
    if (mainEl instanceof HTMLElement) {
      mainEl.scrollTop = savedPanelScrollTop
    }
  }
}

watch(modalOpen, (open) => {
  setModalScrollLock(open)
})
const diagnosticLabels = {
  local: "本机 MCP",
  ingress: "公网转发",
  bridge: "Pages Bridge 连接",
  resourceMetadata: "资源发现",
  serverMetadata: "OAuth 发现",
  challenge: "MCP 认证质询",
  registration: "动态注册",
  authorize: "浏览器授权",
  consent: "提交授权",
  callback: "回跳页面",
  token: "令牌交换",
  revocation: "令牌撤销",
  bearer: "访问令牌验证",
  tool: "工具调用"
}
const diagnosticDetails = {
  callback_page_sent: "已发送返回 Gemini 的页面，等待 Gemini 换取令牌",
  access_denied: "已拒绝授权",
  network_error: "请求失败或超时",
  entry_changed: "入口配置已变更，或已被另一个应用实例接管",
  entry_read_failed: "无法读取本机入口配置",
  verification_expired: "最近一次就绪检查已过期，正在重新检查",
  bridge_offline: "公网入口报告 Relay 尚未连接",
  bridge_connected: "已连接",
  bridge_disconnected: "与 Relay 的连接已断开，正在重连",
  bridge_unauthorized: "Relay 拒绝授权，请核对 Bridge Token",
  bridge_token_invalid: "Bridge Token 格式无效",
  bridge_connect_failed: "无法建立 Relay WebSocket 连接",
  bridge_proxy_failed: "代理未能建立到 Relay 的连接",
  bridge_not_found: "Relay 未找到连接路径，请核对 Relay 地址",
  bridge_http_error: "Relay 拒绝 WebSocket 连接",
  bridge_timeout: "连接 Relay 超时，正在重试",
  unexpected_response: "响应内容与预期不符",
  http_error: "接口返回异常状态",
  invalid_consent_form: "浏览器提交的授权表单无效",
  invalid_consent_session: "授权会话已失效或已提交，请从 Gemini 重新发起连接",
  invalid_pairing_code: "一次性授权码无效或已过期",
  token_accepted: "访问令牌通过验证",
  failed: "工具执行失败",
  denied: "工具权限不足",
  invalid: "工具参数无效"
}
const geminiStatusMessage = computed(() => {
  const geminiConnection = state.value?.gemini
  if (!geminiConnection) return ""
  const { lifecycle, connectionIssue, error } = geminiConnection
  if (!["starting", "disconnected", "error"].includes(lifecycle)) return ""
  const label = connectionIssue && diagnosticLabels[connectionIssue.stage]
  const detail = connectionIssue && diagnosticDetails[connectionIssue.detail]
  const status = connectionIssue?.status
    ? `（HTTP ${connectionIssue.status}）`
    : ""
  const issue = label && detail ? `${label} · ${detail}${status}` : ""
  if (error) return issue ? `${error}。最近一次检查：${issue}` : error
  if (issue) return issue
  if (lifecycle === "disconnected") return "连接未通过就绪检查，正在重试"
  return state.value.geminiConfig.mode === "pages"
    ? "等待 Relay 建立连接并完成公网检查"
    : "等待隧道建立并完成公网检查"
})
const diagnostics = computed(() =>
  Object.entries(diagnosticLabels).flatMap(([key, label]) => {
    const entry = state.value?.gemini.diagnostics?.[key]
    return entry ? [{ key, label, ...entry }] : []
  })
)
const stateReadFailed = ref(false)
const busy = ref(false)
const projects = ref([])
const projectId = ref("")
const selectedProject = computed(() =>
  projects.value.find((project) => project.id === projectId.value)
)
const chatgptConfigured = computed(
  () =>
    !!state.value?.chatgptConfig.apiKey &&
    tunnelId.value === state.value.chatgptConfig.tunnelId &&
    apiKey.value === state.value.chatgptConfig.apiKey
)
const geminiUrl = computed(
  () => state.value?.gemini.mcpUrl || state.value?.geminiConfig.lastMcpUrl
)
const grantCounts = computed(() =>
  Object.fromEntries(
    providers.map(({ id }) => [
      id,
      projects.value.filter((project) => project[id] !== null).length
    ])
  )
)
const grantRoots = ref({ chatgpt: "", gemini: "" })
const activity = ref([])
const nextActivity = ref(null)
const loadingActivity = ref(false)
const activityLabels = {
  success: "成功",
  denied: "拒绝",
  invalid: "参数无效",
  failed: "失败"
}
let poll
let codeExpiry
let mounted = false
let reading = false
let epoch = 0

function showMcpError(cause) {
  createMessage.error(cause?.message || String(cause), {
    position: "top-right"
  })
}

function hideBridgeToken() {
  ++bridgeTokenRequest
  bridgeTokenPreview.value = ""
  bridgeTokenVisible.value = false
  bridgeTokenLoading.value = false
}

function onAdvancedToggle(event) {
  if (!event.currentTarget.open) hideBridgeToken()
}

function editBridgeToken(event) {
  const token = event.target.value.trim()
  if (!token || bridgeTokenLoading.value) hideBridgeToken()
  bridgeTokenPreview.value = ""
  gemini.value.token = token
}

async function toggleBridgeToken() {
  if (bridgeTokenVisible.value) {
    hideBridgeToken()
    return
  }
  if (gemini.value.token) {
    bridgeTokenVisible.value = true
    return
  }
  if (!bridgeTokenSaved.value || bridgeTokenLoading.value) return

  const sequence = ++bridgeTokenRequest
  bridgeTokenLoading.value = true
  try {
    const token = await backendApi.call("read-gemini-bridge-token", {
      expectedRevision: state.value.geminiConfig.revision
    })
    if (sequence === bridgeTokenRequest) {
      bridgeTokenPreview.value = token
      bridgeTokenVisible.value = true
    }
  } catch (cause) {
    if (sequence === bridgeTokenRequest) showMcpError(cause)
  } finally {
    if (sequence === bridgeTokenRequest) bridgeTokenLoading.value = false
  }
}

function active(provider) {
  // 开关显示记住的启停状态，连接失败时也可关闭自动恢复。
  return state.value[provider].startRequested
}

function connectionAction(provider) {
  if (state.value[provider].lifecycle === "downloading") return "取消下载"
  if (active(provider)) return "停止连接"
  if (provider === "chatgpt" && !chatgptConfigured.value)
    return "请先保存 Tunnel ID 和 Runtime API Key"
  if (provider === "gemini" && geminiDirty.value) return "请先保存 Gemini 设置"
  return "启动连接"
}

function applyState(next, action) {
  // 保存或恢复会更新配置版本，普通轮询保留正在编辑的内容。
  if (state.value?.chatgptConfig.revision !== next.chatgptConfig.revision) {
    tunnelId.value = next.chatgptConfig.tunnelId || ""
    apiKey.value = next.chatgptConfig.apiKey || ""
  }
  if (!state.value || action === "save-gemini") {
    const { mode, dcr, origin, port, relayUrl, proxy } = next.geminiConfig
    gemini.value = {
      mode,
      dcr,
      origin: origin || "",
      port,
      token: "",
      relayUrl: relayUrl || "",
      proxy: proxy || ""
    }
  }
  if (
    state.value?.gemini.generation !== next.gemini.generation ||
    manualClient.value?.clientId !== next.gemini.manualClient?.clientId
  ) {
    redirectUri.value = next.gemini.manualClient?.redirectUri || ""
    clientSecret.value = ""
  }
  if (
    !next.gemini.mcpUrl ||
    state.value?.gemini.generation !== next.gemini.generation ||
    state.value?.gemini.lastAuthorizedAt !== next.gemini.lastAuthorizedAt
  ) {
    pairingCode.value = ""
  }
  for (const { id, name } of providers) {
    const previous = state.value?.[id]
    const connection = next[id]
    if (connection.error && connection.error !== previous?.error) {
      showMcpError(`${name}：${connection.error}`)
    }
    if (connection.activityError && !previous?.activityError) {
      showMcpError(`${name} 的调用活动记录写入失败。`)
    }
  }
  state.value = next
  stateReadFailed.value = false
}

// 状态轮询只更新观察结果，进行中的编辑和较新的操作结果保持有效。
async function refresh() {
  if (busy.value || reading) return
  const observed = epoch
  reading = true
  try {
    const next = await backendApi.call("state")
    if (mounted && observed === epoch) {
      const changed =
        state.value &&
        state.value.chatgptConfig.revision !== next.chatgptConfig.revision
      applyState(next)
      if (changed) await loadProjects({ resetProvider: "chatgpt" })
    }
  } catch (cause) {
    if (
      mounted &&
      observed === epoch &&
      !state.value &&
      !stateReadFailed.value
    ) {
      stateReadFailed.value = true
      showMcpError(cause)
    }
  } finally {
    reading = false
  }
}

async function run(action, payload, onSuccess) {
  if (busy.value) return
  ++epoch
  busy.value = true
  try {
    const result = await backendApi.call(action, payload)
    if (mounted && onSuccess) await onSuccess(result)
    const next = await backendApi.call("state")
    if (mounted) {
      applyState(next, action)
      if (action === "save-chatgpt" || action === "save-gemini")
        await loadProjects({
          resetProvider: action === "save-chatgpt" ? "chatgpt" : "gemini"
        })
    }
  } catch (cause) {
    if (mounted) showMcpError(cause)
  } finally {
    busy.value = false
  }
}

// 目录授权只通过桌面管理接口保存，空字符串授权整个项目，null 撤销授权。
async function loadProjects({ selectId, resetProvider } = {}) {
  const items = await backendApi.call("projects")
  if (!mounted) return
  const previous = selectedProject.value
  projects.value = items
  if (selectId) projectId.value = selectId
  if (!selectedProject.value) projectId.value = ""
  if (previous?.id !== selectedProject.value?.id) {
    syncGrants()
    return
  }
  // 只同步发生变化的授权，保留另一端的编辑。
  for (const { id } of providers) {
    if (id === resetProvider || previous?.[id] !== selectedProject.value?.[id])
      syncGrant(id)
  }
}

function syncGrant(provider) {
  grantRoots.value[provider] = selectedProject.value?.[provider] ?? ""
}

function syncGrants() {
  for (const { id } of providers) syncGrant(id)
}

function toggleProject(id) {
  projectId.value = projectId.value === id ? "" : id
  syncGrants()
}

async function registerProject() {
  try {
    const path = await systemApi.selectDirectory({ title: "注册 MCP 项目目录" })
    if (path && mounted) {
      await run("register-project", { path }, (project) =>
        loadProjects({ selectId: project.id })
      )
    }
  } catch (cause) {
    if (mounted) showMcpError(cause)
  }
}

// 项目目录授权同时开放该目录内的完整工具操作权限，撤销时移除该端授权。
function saveGrant(provider, relativeRoot) {
  const project = selectedProject.value
  if (!project) return
  return run(
    "set-project-grant",
    {
      projectId: project.id,
      expectedRevision: project.revision,
      provider,
      tunnelId: state.value.chatgptConfig.tunnelId,
      geminiIdentity: state.value.geminiConfig.identity,
      relativeRoot
    },
    () => loadProjects({ resetProvider: provider })
  )
}

function openProjectTerminal() {
  const project = selectedProject.value
  if (!project) return
  // 桌面端只传项目标识，终端目录由后端查询。
  return run("open-project-terminal", {
    projectId: project.id,
    expectedRevision: project.revision
  })
}

function unregisterProject() {
  const project = selectedProject.value
  if (
    !window.confirm(`注销「${project.name}」并撤销两端授权？本地文件会保留。`)
  )
    return
  return run(
    "unregister-project",
    {
      projectId: project.id,
      expectedRevision: project.revision
    },
    () => loadProjects()
  )
}

// 用最后一条记录的序号读取更早的活动，避开新记录插入时的分页位移。
async function loadActivity(before = null) {
  if (loadingActivity.value) return
  loadingActivity.value = true
  try {
    const page = await backendApi.call("activity", { before })
    if (mounted) {
      activity.value = before ? [...activity.value, ...page.items] : page.items
      nextActivity.value = page.next
    }
  } catch (cause) {
    if (mounted) showMcpError(cause)
  } finally {
    loadingActivity.value = false
  }
}

function save() {
  if (busy.value) return
  const payload = {
    expectedRevision: state.value.chatgptConfig.revision,
    tunnelId: tunnelId.value,
    apiKey: apiKey.value
  }
  return run("save-chatgpt", payload)
}

// 命名隧道 Token 仅提交给本地配置接口，不参与状态回显。
function saveGemini() {
  if (busy.value) return
  return run("save-gemini", {
    ...gemini.value,
    expectedRevision: state.value.geminiConfig.revision
  })
}

async function manageClient(action) {
  if (
    manualClient.value &&
    !window.confirm(
      action === "revoke-client"
        ? "撤销手工客户端及其所有授权？"
        : "替换会撤销旧客户端及其所有授权，继续吗？"
    )
  )
    return
  let result
  await run(
    action,
    {
      ...connection("gemini"),
      redirectUri: redirectUri.value,
      expectedClientId: manualClient.value?.clientId
    },
    (value) => {
      result = value
    }
  )
  // 只有签发响应包含密钥，轮询和重新打开页面均不恢复密钥。
  if (mounted && result?.clientId === manualClient.value?.clientId)
    clientSecret.value = result?.clientSecret || ""
}

async function copyClientValue(value, label) {
  try {
    await copyText(value)
    createMessage.success(`${label} 已复制`)
  } catch (cause) {
    if (mounted) showMcpError(cause)
  }
}

// 启停、领取授权码和复制地址均绑定当前连接代次。
function connection(provider) {
  return { provider, generation: state.value[provider].generation || null }
}

function changeConnection(provider) {
  if (active(provider)) return run("stop", connection(provider))
  return startConnection(provider)
}

// 重试沿用当前配置和连接代次，直接重新启动。
function startConnection(provider) {
  const payload = connection(provider)
  payload.expectedRevision = state.value[`${provider}Config`].revision
  return run("start", payload)
}

function copyUrl() {
  return run("copy-url", connection("gemini"), async (url) => {
    await copyText(url)
    createMessage.success("MCP 地址已复制")
  })
}

function generateCode() {
  return run("pairing-code", connection("gemini"), (code) => {
    window.clearTimeout(codeExpiry)
    pairingCode.value = code
    codeExpiry = window.setTimeout(() => {
      pairingCode.value = ""
    }, 300000)
  })
}

async function copyCode() {
  try {
    await copyText(pairingCode.value)
    createMessage.success("授权码已复制")
  } catch (cause) {
    if (mounted) showMcpError(cause)
  }
}

onMounted(() => {
  mounted = true
  refresh()
  loadProjects().catch((cause) => {
    if (mounted) showMcpError(cause)
  })
  loadActivity()
  poll = window.setInterval(refresh, 2500)
})

onBeforeUnmount(() => {
  mounted = false
  setModalScrollLock(false)
  hideBridgeToken()
  window.clearInterval(poll)
  window.clearTimeout(codeExpiry)
})
</script>

<style scoped lang="less">
@import (reference) "@/controls.less";

@keyframes mcp-modal-enter {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.mcp-panel {
  --mcp-gap: 14px;
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: var(--mcp-gap);
  overflow-y: auto;
  overflow-x: hidden;
  // 弹窗打开时 overflow 会切到 hidden，预留滚动条宽度避免内容横向跳动
  scrollbar-gutter: stable;
  padding: 12px 16px 24px;
  color: var(--color-text);

  &.is-modal-open {
    overflow: hidden;
  }

  .mcp-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
    padding: 12px 18px;
    border: 1px solid var(--color-line);
    border-radius: 14px;
    background: var(--color-panel);

    .mcp-header-copy {
      display: flex;
      min-width: 0;
      flex: 1 1 260px;
      flex-direction: column;
      gap: 2px;

      .mcp-page-title {
        margin: 0;
        font-size: var(--font-size-lg);
        line-height: 1.3;
      }
    }

    .mcp-header-actions {
      display: flex;
      flex: none;
      align-items: center;
      gap: 8px;

      .mcp-active-pill {
        padding: 3px 9px;
        border-radius: 999px;
        background: var(--color-success-soft);
        color: var(--color-success);
        font-size: var(--font-size-xs);
        white-space: nowrap;
      }
    }
  }

  .mcp-card {
    min-width: 0;
    padding: 14px 20px;
    border: 1px solid var(--color-line);
    border-radius: 14px;
    background: var(--color-panel);
    box-shadow: 0 1px 2px rgb(0 0 0 / 4%);
  }

  .mcp-title {
    margin: 0;
    font-size: var(--font-size-lg);
    letter-spacing: -0.015em;
    line-height: 1.35;
  }

  .mcp-hint {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-sm);
    line-height: 1.55;
  }

  .mcp-settings-entry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  // 设置 / 诊断弹框共用外观：去掉蒙层，改用阴影和描边突出面板
  .mcp-settings-modal,
  .mcp-diagnostics-modal {
    :deep(.base-modal__backdrop) {
      background: transparent;
    }

    :deep(.base-modal__panel) {
      border-color: var(--color-line);
      border-radius: 14px;
      box-shadow:
        0 24px 64px rgb(15 23 42 / 18%),
        0 4px 14px rgb(15 23 42 / 8%);
      animation: mcp-modal-enter 160ms ease-out;

      @media (prefers-reduced-motion: reduce) {
        animation: none;
      }
    }

    :deep(.base-modal__header) {
      padding: 20px 24px 14px;
      border-bottom: 1px solid var(--color-line);
      background: linear-gradient(
        180deg,
        var(--color-panel-soft),
        var(--color-panel)
      );

      h2 {
        font-weight: 600;
        letter-spacing: -0.01em;
      }
    }

    :deep(.base-modal__close) {
      border-color: transparent;
      background: var(--color-panel);
      color: var(--color-text-muted);

      &:hover {
        border-color: var(--color-line);
        background: var(--color-primary-soft);
        color: var(--color-primary);
      }
    }

    :deep(.base-modal__content) {
      padding: 18px 24px 24px;
    }
  }

  .mcp-settings-modal {
    :deep(.base-modal) {
      z-index: 2000;
    }

    :deep(.base-modal__panel) {
      width: min(680px, 100%);
      max-height: calc(100vh - 48px);
      overflow-y: auto;
    }

    :deep(.base-modal__content) {
      overflow: visible;
      flex: none;
    }

    .mcp-modal-form,
    .mcp-modal-stack {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .mcp-modal-form .mcp-field {
      flex-direction: column;
    }

    .mcp-settings-form {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
      gap: 12px 16px;

      .mcp-field {
        flex-direction: column;
      }

      .mcp-settings-wide {
        grid-column: 1 / -1;
      }

      .mcp-field-label {
        font-weight: 500;
      }

      .mcp-input {
        min-height: 38px;
        border-radius: 8px;
      }

      .mcp-settings-check {
        align-self: end;
        min-height: var(--mcp-control-height, 36px);
        accent-color: var(--color-primary);
        white-space: normal;
      }

      .mcp-token-control {
        position: relative;

        .mcp-token-input {
          padding-right: 46px;
        }

        .mcp-token-toggle {
          position: absolute;
          top: 50%;
          right: 5px;
          min-height: calc(var(--mcp-control-height, 36px) - 10px);
          padding: 4px 8px;
          transform: translateY(-50%);
          border-color: transparent;
          background: transparent;
          color: var(--color-text-muted);

          &:hover:not(:disabled) {
            border-color: transparent;
            background: var(--color-primary-soft);
            color: var(--color-primary);
          }
        }
      }

      .mcp-settings-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .mcp-settings-actions {
        align-items: center;
        justify-content: flex-end;
      }
    }

    .mcp-oauth-form {
      margin-top: 18px;
      padding-top: 18px;
      border-top: 1px dashed var(--color-line);
    }

    .mcp-endpoint {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;

      .mcp-output {
        display: flex;
        min-width: 0;
        min-height: var(--mcp-control-height, 36px);
        flex: 1 1 200px;
        align-items: center;
        padding: 5px 10px;
        border: 1px solid var(--color-line);
        border-radius: 7px;
        background: var(--color-panel);
        color: var(--color-text);
        font-size: var(--font-size-sm);
        overflow-wrap: anywhere;
        user-select: all;
      }
    }
  }

  .mcp-diagnostics-modal {
    :deep(.base-modal__panel) {
      width: min(600px, 100%);
    }

    .mcp-diagnostics {
      margin: 0;
      padding: 0;
      overflow: auto;
      list-style: none;

      .mcp-diagnostic {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
        padding: 5px 0;
        color: var(--color-text-muted);
        font-size: var(--font-size-sm);
        overflow-wrap: anywhere;
      }
    }
  }

  .mcp-button {
    .mcp-button-style();
  }

  .mcp-field {
    display: flex;
    min-width: 0;
    gap: 6px;

    .mcp-input {
      .mcp-input-style();
    }
  }

  .mcp-field-label {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 8px;
    font-size: var(--font-size-sm);
    white-space: nowrap;
  }

  .mcp-label-icon {
    flex: none;
    color: var(--color-text-muted);
  }

  .mcp-connections {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(420px, 1fr));
    align-items: start;
    gap: var(--mcp-gap);

    .mcp-provider {
      --mcp-control-height: 36px;
      --mcp-provider-row-padding: 14px;
      display: flex;
      flex-direction: column;
      padding-block: 14px;

      .mcp-provider-head {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        gap: 8px 14px;
        padding: 3px 0 var(--mcp-provider-row-padding);

        .mcp-provider-icon {
          display: flex;
          width: 36px;
          height: 36px;
          flex: none;
          align-items: center;
          justify-content: center;

          .mcp-brand-icon {
            width: 100%;
            height: 100%;
          }

          .mcp-openai-icon {
            background-color: currentColor;
            mask: url("@/assets/ai-icons/openai.svg") center / contain no-repeat;
          }
        }

        .mcp-provider-info {
          min-width: 0;
          flex: 1 1 146px;

          .mcp-provider-title {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 5px 8px;
            margin: 0 0 4px;

            .mcp-mode {
              padding: 3px 8px;
              border-radius: 999px;
              background: var(--color-primary-soft);
              color: var(--color-primary);
              font-size: var(--font-size-xs);
              white-space: nowrap;
            }
          }
        }

        .mcp-connection-actions {
          display: flex;
          flex: none;
          align-items: center;
          gap: 8px;
          margin-inline-start: auto;

          .mcp-switch {
            display: flex;
            min-height: 32px;
            padding: 0;
            align-items: center;
            justify-content: center;
            border: 0;
            border-radius: 999px;
            background: transparent;
            cursor: pointer;

            .mcp-switch-track {
              display: flex;
              width: 40px;
              height: 23px;
              align-items: center;
              padding: 3px;
              border-radius: 999px;
              background: color-mix(
                in srgb,
                var(--color-text) 30%,
                var(--color-panel)
              );
              transition: background-color 150ms ease;

              &::before {
                width: 17px;
                height: 17px;
                flex: none;
                border-radius: 50%;
                background: #fff;
                box-shadow: 0 1px 2px rgb(0 0 0 / 14%);
                content: "";
                transition: transform 150ms ease;
              }
            }

            &[aria-checked="true"] .mcp-switch-track {
              background: var(--color-primary-solid);

              &::before {
                transform: translateX(17px);
              }
            }

            &:focus-visible {
              outline: 2px solid var(--color-primary);
              outline-offset: 2px;
            }

            &:disabled {
              opacity: 0.65;
              cursor: not-allowed;
            }
          }

          .mcp-status {
            color: var(--color-text);
            font-size: var(--font-size-sm);
            white-space: nowrap;

            &.running {
              color: var(--color-success);
            }

            &.starting,
            &.downloading {
              color: var(--color-primary);
            }

            &.disconnected {
              color: var(--color-warning);
            }

            &.error {
              color: var(--color-danger);
            }
          }
        }
      }

      .mcp-provider-row {
        padding: var(--mcp-provider-row-padding) 0;
        border-top: 1px solid var(--color-line);
      }

      .mcp-connection-note {
        --mcp-note-accent: var(--color-primary);
        display: flex;
        align-items: flex-start;
        gap: 8px;
        margin: 0 0 12px;
        padding: 8px 10px;
        border-inline-start: 2px solid var(--mcp-note-accent);
        background: color-mix(in srgb, var(--mcp-note-accent) 8%, transparent);
        color: var(--color-text);
        font-size: var(--font-size-sm);
        line-height: 1.5;
        overflow-wrap: anywhere;

        &.disconnected,
        &.starting.has-issue {
          --mcp-note-accent: var(--color-warning);
        }

        &.error {
          --mcp-note-accent: var(--color-danger);
        }

        svg {
          flex: none;
          margin-block-start: 2px;
          color: var(--mcp-note-accent);
        }
      }

      .mcp-credentials,
      .mcp-endpoint {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 16px;
      }

      .mcp-advanced {
        container-type: inline-size;

        > .mcp-field-label {
          display: list-item;
          width: fit-content;
          cursor: pointer;
        }

        .mcp-endpoint {
          margin: 10px 0 0;
        }

        .mcp-settings-form {
          display: grid;
          grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
          gap: 12px 16px;
          margin-top: 12px;

          .mcp-field {
            flex-direction: column;
          }

          .mcp-settings-wide {
            grid-column: 1 / -1;
          }

          .mcp-settings-check {
            align-self: end;
            min-height: var(--mcp-control-height);
            white-space: normal;
          }

          .mcp-token-control,
          .mcp-settings-actions {
            display: flex;
            gap: 8px;
          }

          .mcp-settings-actions {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: flex-end;
            gap: 8px;
          }
        }

        .mcp-oauth-form {
          padding-top: 12px;
          border-top: 1px solid var(--color-line);
        }

        @container (max-width: 520px) {
          .mcp-settings-form {
            grid-template-columns: minmax(0, 1fr);
          }
        }
      }

      .mcp-credentials {
        .mcp-field {
          flex: 1 1 202px;
          align-items: center;
          gap: 12px;

          &.mcp-key-field {
            flex-basis: 232px;
          }
        }
      }

      .mcp-endpoint {
        .mcp-output {
          display: flex;
          min-width: 0;
          min-height: var(--mcp-control-height);
          flex: 1 1 200px;
          align-items: center;
          padding: 5px 10px;
          border: 1px solid var(--color-line);
          border-radius: 7px;
          background: var(--color-panel);
          color: var(--color-text);
          font-size: var(--font-size-sm);
          overflow-wrap: anywhere;
          user-select: all;

          &.mcp-output-placeholder {
            color: var(--color-text-muted);
            user-select: none;
          }
        }
      }

      .mcp-observations {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 32px;
        padding-bottom: 5px;
        color: var(--color-text-muted);
        font-size: var(--font-size-sm);
        line-height: 1.5;

        .mcp-observation {
          display: inline-flex;
          align-items: center;
          gap: 6px;

          .mcp-value {
            color: var(--color-text);
          }
        }
      }
    }
  }

  .mcp-workspace {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    align-items: start;
    gap: var(--mcp-gap);

    .mcp-workspace-card {
      display: flex;
      min-height: 220px;
      flex-direction: column;
      gap: 12px;

      .mcp-section-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;

        .mcp-title {
          display: inline-flex;
          align-items: center;
          gap: 8px;
        }
      }

      .mcp-empty-projects {
        margin: 0;
        padding: 10px 12px;
        border-radius: 9px;
        background: var(--color-panel-soft);
        color: var(--color-text-muted);
        font-size: var(--font-size-sm);
      }

      .mcp-empty-activity {
        display: flex;
        min-height: 64px;
        flex: 1;
        align-items: center;
        justify-content: center;
        text-align: center;
      }

      .mcp-records {
        display: flex;
        max-height: 266px;
        flex-direction: column;
        overflow-y: auto;
        margin: 0;
        padding: 0;
        list-style: none;

        .mcp-record {
          padding: 9px 3px;
          border-top: 1px solid var(--color-line);

          .mcp-record-head,
          .mcp-record-meta {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 4px 8px;
            overflow-wrap: anywhere;
          }

          .mcp-record-head {
            justify-content: space-between;

            .mcp-record-tool {
              color: var(--color-text);
              font-size: var(--font-size-sm);
            }

            .mcp-outcome {
              padding: 2px 7px;
              border-radius: 999px;
              background: var(--color-danger-soft);
              color: var(--color-danger);
              font-size: var(--font-size-xs);

              &.mcp-outcome-success {
                background: var(--color-success-soft);
                color: var(--color-success);
              }
            }
          }

          .mcp-record-meta,
          .mcp-record-summary {
            margin: 4px 0 0;
            color: var(--color-text-muted);
            font-size: var(--font-size-xs);
          }
        }
      }

      .mcp-record-more {
        align-self: flex-start;
      }
    }
  }
}
</style>
