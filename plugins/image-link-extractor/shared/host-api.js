function callHost(method, payload) {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID()
    const timeout = window.setTimeout(() => {
      window.removeEventListener("monkey-thief-plugin-response", handleResponse)
      reject(new Error(`主程序未响应：${method}`))
    }, 30_000)

    function handleResponse(event) {
      if (event.detail?.requestId !== requestId) return
      window.clearTimeout(timeout)
      window.removeEventListener("monkey-thief-plugin-response", handleResponse)
      if (event.detail.error) {
        reject(new Error(event.detail.error))
        return
      }
      resolve(event.detail.result)
    }

    window.addEventListener("monkey-thief-plugin-response", handleResponse)
    window.parent.postMessage({
      type: "monkey-thief-plugin-call",
      requestId,
      method,
      payload
    }, "*")
  })
}

export const systemApi = {
  openExternal: (payload) => callHost("system.openExternal", payload),
  saveFile: (payload) => callHost("system.saveFile", payload)
}

export const toolboxApi = {
  exportImages: (payload) => callHost("images.export", payload)
}
