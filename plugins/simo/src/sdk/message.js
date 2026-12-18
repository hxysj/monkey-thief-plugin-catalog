import { emitHostEvent } from "./host-api"

function notify(type, message) {
  emitHostEvent("ui.toast", { type, message: String(message || "") })
}

export const createMessage = {
  success: (message) => notify("success", message),
  error: (message) => notify("error", message),
  warning: (message) => notify("warning", message),
  info: (message) => notify("info", message)
}
