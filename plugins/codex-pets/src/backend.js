import { backendApi } from "@sdk/host-api"

export const codexPetsApi = {
  list: () => backendApi.call("list"),
  rename: (payload) => backendApi.call("rename", payload),
  toggle: (payload) => backendApi.call("toggle", payload),
  delete: (payload) => backendApi.call("delete", payload)
}
