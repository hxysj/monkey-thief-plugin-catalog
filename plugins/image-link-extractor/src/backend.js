import { backendApi } from "@sdk/host-api"

export const toolboxApi = {
  exportImages: (payload) => backendApi.call("export", payload)
}
