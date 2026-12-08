<p align="center">
  <img src="assets/warmdrop.svg" width="66" height="66" alt="">
</p>
<h1 align="center">热热传 · WarmDrop</h1>
<p align="center">电脑和手机连接同一个局域网，发现附近设备，直接传文件。</p>
<p align="center">
  <a href="https://rerechuan.com/?lang=zh-CN"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%BF%E7%94%A8-C17737?style=flat-square" alt="在线使用"></a>
  <img src="https://img.shields.io/badge/%E5%B1%80%E5%9F%9F%E7%BD%91%E7%9B%B4%E4%BC%A0-4F6E55?style=flat-square" alt="局域网直传">
  <img src="https://img.shields.io/badge/%E6%97%A0%E9%9C%80%E5%AE%89%E8%A3%85-5C5651?style=flat-square" alt="网页版无需安装">
  <img src="https://img.shields.io/badge/%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-5C5651?style=flat-square" alt="简体中文文档">
</p>
<p align="center">
  <a href="https://rerechuan.com/?lang=zh-CN">打开网页版</a> ·
  <a href="https://rerechuan.com/how-to-use.html">图文使用说明</a> ·
  <a href="docs/desktop.zh-CN.md"><strong>桌面版下载</strong></a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="https://github.com/JiuLaoBenSou/rere-transfer-web/issues/new/choose">反馈问题</a>
</p>

![热热传电脑界面。已连接另一台设备，可保存收到的文件并继续发消息。](assets/desktop-transfer.png)

## 怎么开始

1. 让设备连到同一路由器。电脑接网线、手机连 Wi‑Fi 也可以。
2. 两边打开热热传，等待同网自动连接。没连上时，两边都点「使用配对码」，任意一边输入对方的六位码。手机加入已有连接时，也可以扫连接里的二维码。
3. 拖入或选择文件即可发送。多台设备连接时，先在「文件发给」勾选接收端。收到的文件在「文件传输」里点下载。

<p align="center"><img src="assets/mobile-transfer.png" width="300" alt="热热传手机界面，已经收到交付说明并可下载。"></p>

## 能做什么

- **多台设备互传。** 同一个连接最多有六个接收端，可把不同文件发给指定设备。
- **传大文件。** 文件边传边做 SHA‑256 校验。实际可接收大小由接收端的浏览器和可用空间决定。
- **短时断线续传。** 保持两端页面打开，连接恢复后从已确认的位置继续。
- **同时传文字。** 传文件时也能发送文字和链接，图片可在接收界面预览。

## 文件走哪里

联网用于匹配设备和交换连接信息。浏览器也需要联网加载界面。建立直连后，文件在设备之间传送。详细的数据处理和保留时间见[隐私政策](https://rerechuan.com/privacy.html)。

网页版提供简体中文、繁體中文、English、日本語、한국어、Español、Français、Deutsch 和 Português，可在页面右上角切换。此处的仓库说明以简体中文为主。

## 项目与反馈

- [关于热热传](https://rerechuan.com/about.html) · [联系作者](https://rerechuan.com/contact.html) · [更新记录](CHANGELOG.md)
- 项目介绍和下载入口在本仓库。正式网页由 [GitHub Pages 发布分支](https://github.com/JiuLaoBenSou/rere-transfer-web/tree/gh-pages)托管。
- 提交问题时请写明系统、浏览器、复现步骤和提示文字。截图前请遮住配对码、邀请链接和私人内容。

截图来自热热传实际界面，使用演示文件与测试连接。
