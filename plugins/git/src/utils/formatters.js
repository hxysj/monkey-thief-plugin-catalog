const statusLabels = {
  installed: "已安装",
  "not-installed": "未安装",
  "broken-link": "链接损坏",
  disabled: "不可用"
}

export function formatDateTime(value) {
  if (!value) {
    return "未记录"
  }

  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value))
}
