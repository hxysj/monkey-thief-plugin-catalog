export const createMessage = {
  success(message) {
    window.dispatchEvent(new CustomEvent("monkey-thief-plugin-message", {
      detail: { type: "success", message }
    }))
  },
  error(message) {
    window.dispatchEvent(new CustomEvent("monkey-thief-plugin-message", {
      detail: { type: "error", message }
    }))
  }
}
