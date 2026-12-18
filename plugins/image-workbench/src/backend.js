import { backendApi } from "@sdk/host-api"

// 图片工作台通过统一 backend.call 通信，后端事件通过 backend:event 推送。
export const toolboxApi = {
  imagePromptCatalog: () => backendApi.call("prompts-catalog"),
  listImagePrompts: (payload) => backendApi.call("prompts-list", payload),
  imagePromptDetail: (payload) => backendApi.call("prompts-detail", payload),
  importImagePrompts: (payload) => backendApi.call("prompts-import", payload),
  imageAccounts: () => backendApi.call("accounts"),
  imageModels: (payload) => backendApi.call("models", payload),
  imageQuota: (payload) => backendApi.call("quota", payload),
  submitImageTask: (payload) => backendApi.call("submit", payload),
  submitImageBatch: (payload) => backendApi.call("submit-batch", payload),
  waitImageTasks: (payload) => backendApi.call("wait", payload),
  imageTaskPreviews: (payload) => backendApi.call("previews", payload),
  imageHistory: () => backendApi.call("history"),
  imageWebConversations: () => backendApi.call("web-conversations"),
  deleteImageWebConversations: (payload) =>
    backendApi.call("web-conversations-delete", payload),
  resumeImageTask: (payload) => backendApi.call("resume", payload),
  cancelImageTasks: (payload) => backendApi.call("cancel", payload),
  listImageTasks: (payload) => backendApi.call("list", payload),
  imageTaskDetail: (payload) => backendApi.call("detail", payload),
  imageTaskInputs: (payload) => backendApi.call("inputs", payload),
  clearImageResults: (payload) => backendApi.call("clear-results", payload),
  deleteImageTasks: (payload) => backendApi.call("delete", payload),
  exportImageTasks: (payload) => backendApi.call("export", payload),
  exportImageTaskBundle: (payload) => backendApi.call("task-export", payload),
  importImageTaskBundle: (payload) => backendApi.call("task-import", payload)
}

export function subscribeReady(eventName, listener) {
  const stop = backendApi.onEvent((data) => {
    if (data?.event === eventName) {
      listener(data.payload)
    }
  })
  return Promise.resolve(stop)
}
