# 安卓发行复核清单

## 公开前确认

本仓库根目录和安卓工程目前没有声明项目许可证。发布源码、应用图标或 APK 之前，维护者须明确许可范围并确认图标及其他素材的使用权限。下表只记录关于页所列组件的上游许可依据。正式分发前还要按实际版本核对传递依赖及随包声明。

| 组件 | 许可依据 |
| --- | --- |
| Kotlin | [Apache 2.0](https://github.com/JetBrains/kotlin/blob/master/license/LICENSE.txt) |
| AndroidX、Compose、WorkManager | [Apache 2.0](https://github.com/androidx/androidx/blob/androidx-main/LICENSE.txt) |
| ZXing | [Apache 2.0](https://github.com/zxing/zxing/blob/master/LICENSE) |
| ZXing Android Embedded | [Apache 2.0](https://github.com/journeyapps/zxing-android-embedded/blob/master/COPYING) |

- 从新的克隆目录按[构建说明](README.md)执行单测和编译。运行 `./gradlew :app:dependencies --configuration releaseRuntimeClasspath` 复核实际依赖。在受控设备上验证新装和更新，再验收[独立服务器](deployment.md)。
- 检查 Git 待提交清单、构建输出、日志和解压后的 APK。排除服务地址、测试数据、设备记录、会话、证书私钥、签名文件和口令。提交截图前检查通知、二维码和聊天正文。
- [Android 工作流](../.github/workflows/android-build.yml)在安卓目录或工作流发生变更时执行，也可手动运行。它运行单元测试，编译调试版和仪器测试，上传的唯一文件为 `app-debug.apk`。在 Actions 运行详情的 Artifacts 下载 `lianboard-debug`，保留七天。调试签名不能用于正式升级。模拟器回归需另按文档运行。[GitHub 构建产物说明](https://docs.github.com/en/actions/how-tos/writing-workflows/choosing-what-your-workflow-does/storing-and-sharing-data-from-a-workflow)

## 派生发行

用独立的[应用 ID](https://developer.android.com/build/configure-app-module)、发行签名和渠道，保留原项目链接。应用 ID 决定安卓安装身份。更改后是独立安装，需要新配对。源码命名空间保持不变。更新源和反馈链接使用发行方控制的 HTTPS 地址。先把自己的图标资源加入 `app/src/main/res/`，替换示例中的资源名。运行下面的命令前，先进入 `android-client`。

```sh
./gradlew :app:assembleRelease \
  "-Plian.applicationId=org.example.board" \
  "-Plian.name=Example Board" "-Plian.icon=@drawable/example_board" \
  "-Plian.repository=https://github.com/OWNER/REPO" \
  "-Plian.feedback=https://github.com/OWNER/REPO/issues" \
  "-Plian.updates=https://github.com/OWNER/REPO/releases" \
  "-Plian.updateManifest=https://downloads.example.org/android/latest.json" \
  "-Plian.autoUpdate=false" "-Plian.versionCode=21" "-Plian.versionName=2.0.1"
```

构建输出为未签名文件。省略 `lian.updateManifest` 时，客户端按发行仓库推导清单地址。自建源须同时提供同目录的 APK。测试工具默认操作原工程的调试包名，先在默认配置运行回归，再在独立设备核对派生包身份、图标、关于页链接和实际下载来源。

## 正式签名和回滚

1. 仅在本机使用发行方自己的签名工具，凭据由本机保护，不能写进仓库、命令行、自动构建或日志。保管好上次签名包和发行记录。
2. 使用 Android Build Tools 的 `apksigner verify --print-certs` 分别核对新旧 APK 的证书摘要，用 `aapt2 dump badging` 核对包名、内部版本和显示版本。包名与签名需一致，内部版本严格递增。
3. 在 PowerShell 7 执行 `./tools/release-index.ps1 -Apk $signed -Previous $last -Package org.example.board -Output $destination -Notes '本版更新说明'`。仅首次发行可省略前一版。检查新目录中的 `latest.json` 与 `LianBoard.apk` 成对，逐项核对日期、变更、大小和 SHA-256。
4. 在测试设备覆盖安装。验证登录、消息追踪、通知去重和撤销。模拟断网、错签、同版本、取消和重试。真实设备另测锁屏、关闭应用、节电延迟及权限恢复。公开发布要独立确认，工作流不会创建 Release。
5. 发现问题先暂停分发。已安装的设备用相同签名及更高内部编号交付修复包，避免清除数据。服务端按[升级与回滚说明](deployment.md)核对版本、指纹和设备登录。

## 消息追踪与性能复核

使用[测试文件维护指南](../测试文件维护指南.md)的隔离场景与压测命令，按相同环境比较开关两轮。分别记录完整中间件和追踪组件的吞吐、同步 P95、RSS、留存、清理、丢弃及不完整状态。目标为入口同步 P95 增量不超过 5 ms，正常负载 RSS 增量不超过 30 MiB。五倍压力使用已说明来源的基线，合成负载结果不能代替生产峰值与低峰观察。
