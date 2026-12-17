import { backendApi } from "@sdk/host-api"

export const networkQualityApi = {
  run: (payload) => backendApi.call("run", payload),
  cancel: (payload) => backendApi.call("cancel", payload),
  exportReport: (payload) => backendApi.call("export", payload),
  onProgress: (listener) => backendApi.onEvent(({ event, payload }) => {
    if (event === "network-quality:progress") listener(payload)
  })
}
