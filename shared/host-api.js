const pendingCalls = new Map()
const eventListeners = new Map()
let bridgeInitialized = false

function applyHostTheme(payload) {
  if (!payload || typeof payload !== "object") return
  const root = document.documentElement
  if (payload.theme) {
    root.dataset.theme = payload.theme
    root.style.colorScheme = payload.theme === "dark" ? "dark" : "light"
  }
  if (payload.cssVars && typeof payload.cssVars === "object") {
    for (const [key, value] of Object.entries(payload.cssVars)) {
      if (key.startsWith("--") && typeof value === "string") {
        root.style.setProperty(key, value)
      }
    }
  }
}

function handleHostMessage(event) {
  const data = event.data
  if (!data || typeof data !== "object") return

  if (data.type === "mt:response" && data.requestId) {
    const pending = pendingCalls.get(data.requestId)
    if (!pending) return
    pendingCalls.delete(data.requestId)
    if (data.error) {
      pending.reject(new Error(String(data.error)))
    } else {
      pending.resolve(data.result)
    }
    return
  }

  if (data.type === "mt:event" && data.event) {
    if (data.event === "host:theme") {
      applyHostTheme(data.payload)
    }
    const listeners = eventListeners.get(data.event)
    if (listeners) {
      for (const listener of listeners) {
        listener(data.payload)
      }
    }
  }
}

export function initPluginHost() {
  if (bridgeInitialized) return
  bridgeInitialized = true
  window.addEventListener("message", handleHostMessage)
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: "mt:ready" }, "*")
  }
}

export function onHostEvent(eventName, listener) {
  initPluginHost()
  let set = eventListeners.get(eventName)
  if (!set) {
    set = new Set()
    eventListeners.set(eventName, set)
  }
  set.add(listener)
  return () => set.delete(listener)
}

export function emitHostEvent(event, payload) {
  initPluginHost()
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: "mt:event", event, payload }, "*")
  }
}

export function callHost(method, payload) {
  initPluginHost()
  if (!window.parent || window.parent === window) {
    return Promise.reject(
      new Error(`当前未运行在 Monkey Thief 宿主中：${method}`)
    )
  }

  return new Promise((resolve, reject) => {
    const requestId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`

    pendingCalls.set(requestId, { resolve, reject })
    window.parent.postMessage(
      {
        type: "mt:call",
        requestId,
        method,
        payload
      },
      "*"
    )
  })
}

export const systemApi = {
  openExternal: (payload) => callHost("system.openExternal", payload),
  saveFile: (payload) => callHost("system.saveFile", payload),
  openPath: (payload) => callHost("system.openPath", payload)
}

export const toolboxApi = {
  exportImages: (payload) => callHost("images.export", payload)
}

export const storageApi = {
  get: (key) => callHost("storage.get", { key }),
  set: (key, value) => callHost("storage.set", { key, value }),
  delete: (key) => callHost("storage.delete", { key })
}

export const aiApi = {
  getContext: () => callHost("ai.getContext"),
  onContextChange: (listener) => onHostEvent("host:ai-context", listener),
  request: (payload) => callHost("ai.request", payload),
  onStream: (listener) => onHostEvent("ai:stream", listener)
}

export const assistantEditorApi = {
  onRequest: (listener) => onHostEvent("assistant:editor-request", listener),
  claim: (payload) => callHost("assistant.editorClaim", payload),
  result: (payload) => callHost("assistant.editorResult", payload),
  pending: () => callHost("assistant.editorPending")
}

export const codexPetsApi = {
  list: () => callHost("codexPets.list"),
  rename: (payload) => callHost("codexPets.rename", payload),
  toggle: (payload) => callHost("codexPets.toggle", payload),
  delete: (payload) => callHost("codexPets.delete", payload)
}

export const portsApi = {
  list: () => callHost("ports.list"),
  terminate: (payload) => callHost("ports.terminate", payload)
}

export const networkQualityApi = {
  run: (payload) => callHost("networkQuality.run", payload),
  cancel: (payload) => callHost("networkQuality.cancel", payload),
  exportReport: (payload) => callHost("networkQuality.exportReport", payload),
  onProgress: (listener) => onHostEvent("network-quality:progress", listener)
}

export const trafficMonitorApi = {
  snapshot: () => callHost("traffic.snapshot"),
  installedApps: () => callHost("traffic.installedApps"),
  appIcons: (payload) => callHost("traffic.appIcons", payload),
  checkProxy: (payload) => callHost("traffic.checkProxy", payload),
  getProfile: () => callHost("traffic.getProfile"),
  saveProfile: (payload) => callHost("traffic.saveProfile", payload),
  previewRule: (payload) => callHost("traffic.previewRule", payload)
}
