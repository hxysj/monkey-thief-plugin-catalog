import { backendApi } from "@sdk/host-api"

export const trafficMonitorApi = {
  snapshot: () => backendApi.call("snapshot"),
  installedApps: () => backendApi.call("installedApps"),
  appIcons: (payload) => backendApi.call("appIcons", payload),
  checkProxy: (payload) => backendApi.call("checkProxy", payload),
  getProfile: () => backendApi.call("getProfile"),
  saveProfile: (payload) => backendApi.call("saveProfile", payload),
  previewRule: (payload) => backendApi.call("previewRule", payload)
}
