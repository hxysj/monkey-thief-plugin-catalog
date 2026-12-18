import { backendApi } from "@sdk/host-api"

export function callZhishu(action, params) {
  return backendApi.call(action, params ?? {})
}

export function subscribeReady(eventName, listener) {
  const stop = backendApi.onEvent((data) => {
    if (data?.event === eventName) {
      listener(data.payload)
    }
  })
  return Promise.resolve(stop)
}
