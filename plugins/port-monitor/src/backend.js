import { backendApi } from "@sdk/host-api"

export const portsApi = {
  list: () => backendApi.call("list"),
  terminate: (payload) => backendApi.call("terminate", payload)
}
