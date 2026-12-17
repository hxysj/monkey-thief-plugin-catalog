# 设备快传

插件自行维护局域网服务、配对身份、消息、文件与传输状态。数据位于 MT_PLUGIN_DATA_DIR/lan-share，安装目录只存放程序资源。启用后随基座启动服务，在关闭页面后由插件进程继续运行，停用或退出基座后终止。卸载默认保留插件数据，重新安装相同插件可继续读取。

运行 npm ci、npm run dev、npm run build、npm run test:backend。整个插件源码由 monkey-thief-plugin-catalog 项目统一维护，发布版本以 plugin.json 为准。

网页访客入口和原生设备通信协议沿用迁移前实现。目录选择、文件选择、拖拽及系统通知经过通用宿主权限。剪贴板及浏览器无路径文件通过插件后端分块暂存。

旧基座 workspace/lan-share 数据不会自动删除或覆盖。迁移前应停止旧服务并备份，导入旧数据需要显式操作。
