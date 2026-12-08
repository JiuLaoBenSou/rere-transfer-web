# 热热传更新日志

桌面版按安装包版本记录。每个版本的 GitHub 发布页都附安装包与校验值。 [桌面版安装说明](https://github.com/JiuLaoBenSou/rere-transfer-web/blob/main/docs/desktop.zh-CN.md)

## 桌面版

### 0.8.8 · 2026-12-09

Windows x64、macOS Apple 芯片、macOS Intel。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.8)

1. 重排配对弹窗，独立显示本机配对码和输入区。获取配对码失败时，可在弹窗内重试。
2. 应用菜单增加「软件更新」。左侧显示版本状态，右侧显示当前的检查、下载或打开动作。
3. 更新时自动选择本机适用的安装包，下载后核对大小和 SHA-256。GitHub 接口限流时可从官网读取版本信息。
4. 下载后，Windows 可打开安装程序，macOS 可在 Finder 找到 ZIP 并解压替换应用。

### 0.8.7 · 2026-12-08

Windows x64、macOS Apple 芯片、macOS Intel。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.7)

1. 已接收文件支持勾选、全选和鼠标框选。一次下载多个文件时保存为一个 ZIP。
2. 从收到的文件名可直接拖到资源管理器或 Finder。大文件在本机准备完成后即可拖出。
3. 单文件下载图标移到文件名右侧。图片仍可预览和复制。
4. 意外掉线后可恢复附近发现。短时断线期间仍保留已确认的传输进度。

### 0.8.6 · 2026-12-06

Windows x64、macOS Apple 芯片、macOS Intel。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.6)

1. macOS 改为从本机启动桌面工作区，与 Windows 版共享附近设备和文件传输界面。
2. 侧栏显示安装版本和「手机扫码」，工具栏可打开下载文件夹。
3. macOS 使用系统窗口按钮，应用菜单可以把窗口最小化到程序坞。
4. macOS 从 0.8.1 升级后，需要重新设置本机昵称和已记住的设备。

### 0.8.5 · 2026-12-05

Windows x64。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.5-windows)

1. 左侧加入「手机扫码」，可用手机打开网页版，或直接加入电脑上的当前连接。
2. 左上角显示实际安装版本。
3. 应用菜单重新排列语言、系统托盘、使用说明、关于、反馈和隐私政策。

### 0.8.4 · 2026-12-05

Windows x64。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.4-windows)

1. 附近设备出现或配对进度变化时，等待的一端会即时收到更新。
2. 加快同网两端的自动连接，配对码继续可用。

### 0.8.3 · 2026-12-05

Windows x64。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.3-windows)

1. 顶部标题栏融入侧栏与传输区的配色。
2. 顶部留白可拖动窗口，右上角保留 Windows 的最小化、最大化和关闭按钮。
3. 对齐标题栏和侧栏的分隔线。

### 0.8.2 · 2026-12-05

Windows x64。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.2-windows)

1. 启用本地桌面工作区。左侧查看附近设备并选择接收端，右侧查看文件进度和传输记录。
2. 加入打开系统下载文件夹和隐藏到系统托盘的入口。
3. 提供 Windows 安装程序，支持开始菜单、桌面快捷方式和系统卸载。

### 0.8.1 · 2026-12-05

Windows x64、macOS Apple 芯片、macOS Intel。 [发布页与安装包](https://github.com/JiuLaoBenSou/rere-transfer-web/releases/tag/desktop-v0.8.1)

1. 首次发布 Windows 与 macOS 桌面预览包，可解压后打开。
2. 桌面版可与网页版加入同一连接，双向传文件、发文字和保存下载。
3. 通过网络进行配对，文件通过设备之间的局域网直连发送。

## 网页版早期版本

### 0.8.1 · 2026-10-28

1. 设备退出后保留原昵称归属，同一设备重新加入时可恢复原昵称。
2. 房间内增加「复制连接诊断」和更准确的直连失败提示。

### 0.8 · 2026-10-26

1. 手机扫码打开邀请链接后自动尝试加入房间。
2. 聊天和文件使用独立传输通道，发文件时也可以发文字。
3. 显示设备类型和昵称，支持改名与重新加入。

### 0.7 · 2026-10-26

1. 网页迁至热热传自己的 GitHub Pages 地址。
2. 邀请链接与二维码同步使用新地址，原入口可跳转到新版。

### 0.6 · 2026-10-26

1. 一个房间支持最多六台设备。
2. 文件发给勾选的接收端，文字发给所有已直连的设备。
3. 增加房间成员状态与离线席位回收。

### 0.5 · 2026-10-26

1. 加入六位数字配对码，二维码和完整链接继续可用。
2. 配对码过期后可在原房间获取新码。

### 0.4 · 2026-10-25

1. 改进短时断线恢复和设备重新加入。
2. 增加聊天框，连接后自动接收文字和文件。

### 0.3 · 2026-10-25

1. 发布首个 HTTPS 网页版，通过网络建立配对。
2. 文件与文字在设备之间直接传送。

## 网页版后续更新

这些改动通过 GitHub Pages 发布，按上线阶段记录。 [网页发布历史](https://github.com/JiuLaoBenSou/rere-transfer-web/commits/gh-pages/)

### 2026-12-08 至 12-09

1. 加入收件选择、批量 ZIP 下载和掉线后自动发现。
2. 配对弹窗分开显示本机码、输入区和重试提示。

### 2026-12-02 至 12-05

1. 同网设备优先自动发现和连接，无法自动连上时可输入配对码。
2. 批量传输显示完成数和总数。支持拖入 Final Cut Pro 工程包并在本地打包。
3. 将同一台设备上打开的多个浏览器或应用实例标为不同「接收端」。
4. 大文件支持边传边校验，并按接收端实际可用空间接收。

### 2026-10-29 至 11-03

1. 正式网址迁到 rerechuan.com，并补齐图文说明、联系、隐私和反馈入口。
2. 增加九种语言、各语言的搜索入口和自动昵称。
3. 优化手机和电脑之间的连接。手机端把收件箱与传文件放在一起，共享文件可按需下载。
4. 文件选好即可发送，增加传输速率显示和传输性能优化。
