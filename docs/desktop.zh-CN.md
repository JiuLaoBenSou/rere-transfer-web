# 热热传桌面版

两台设备连接到同一个局域网，打开热热传就能查找附近设备。Windows 版左侧显示附近设备和接收端，右侧用来传文件、看进度和发消息。

![Windows 版的附近设备和文件传输界面](../assets/windows-workspace.png)

## 下载和打开

| 系统 | 下载 | 打开方式 |
| --- | --- | --- |
| Windows 10/11 x64 | [Windows 安装程序](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/download/desktop-v0.8.5-windows/WarmDrop-0.8.5-windows-x64-setup.exe) | 双击安装，在开始菜单或桌面打开 **WarmDrop**。可在系统「已安装的应用」中卸载。 |
| macOS 13 或更新，Apple 芯片 | [Apple 芯片版](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/download/desktop-v0.8.1/WarmDrop-0.8.1-macos-arm64.zip) | 在 Finder 解压，打开 `WarmDrop.app`，也可以拖到「应用程序」。 |
| macOS 13 或更新，Intel 芯片 | [Intel 版](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/download/desktop-v0.8.1/WarmDrop-0.8.1-macos-x64.zip) | 在 Finder 解压，打开 `WarmDrop.app`，也可以拖到「应用程序」。 |

Mac 的芯片类型可在 →「关于本机」里查看。[Windows 发布页和校验值](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.5-windows) · [macOS 发布页和校验值](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.1)

当前为桌面预览版。Windows 包尚未取得发布者代码签名，macOS 包使用本地签名，尚未取得 Apple 公证。下载后首次打开时，系统可能会显示安全提示。请先核对 GitHub 发布页和校验值。 [Apple 的应用安全提示说明](https://support.apple.com/102445)

## 局域网传文件

1. 两端连接到同一路由器并打开热热传，等待附近设备出现并连上。
2. 如果两边没自动连上，打开「使用配对码」，任意一边输入对方的六位码。
3. 在「文件发给」勾选接收端，把文件拖进界面或点「选择文件」。收到文件后可下载，Windows 工具栏也可直接打开下载文件夹。

手机可以用相机扫 Windows 版左侧「手机扫码」里的二维码，直接在浏览器打开热热传。电脑已有连接时，手机扫码即可加入。Windows 版的版本号显示在左上角标志旁。

Windows 版界面从本机启动，发现和配对需要联网。文件由设备直接传送。如果要在后台接收，可以从右上角应用菜单选「隐藏到系统托盘」，点击托盘里的热热传图标回来。

[图文使用说明](https://rerechuan.com/how-to-use.html) · [反馈连接或传输问题](https://github.com/JiuLaoBenSou/rere-transfer-web/issues/new/choose)
