# 莲莲控制台 Android 客户端

面向 Android 9（API 28）及以上的独立 Kotlin、Compose 和 Material 3 工程。安装机器人、部署控制台和运行服务端均无需 Gradle 或 Android SDK。

## 独立构建

准备 JDK 17、Android SDK Platform 36、Build Tools 36.0.0。设置 `JAVA_HOME` 和 `ANDROID_HOME` 指向对应目录。初次构建需要下载 Gradle 和 Maven 依赖，可在依赖齐备后加 `--offline`。在本目录运行以下命令，Windows 使用 `.\gradlew.bat` 替换 `./gradlew`。

```sh
./gradlew :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest
```

| 文件 | 用途 |
| --- | --- |
| `app/build/outputs/apk/debug/app-debug.apk` | 安装到测试设备，包名为 `app.lian.mobile.debug` |
| `app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk` | 仅供下方自动化联调，日常试用无需安装 |
| `app/build/reports/tests/testDebugUnitTest/index.html` | 地址、协议版本、会话、签名和连接资料交接的测试报告 |

正式包名为 `app.lian.mobile`。本工程的 `:app:assembleRelease` 只生成未签名产物。自动构建仅使用调试包。正式发布时在本机核对原安装包的签名和内部版本号，使用同一发行身份并递增版本号。不要把签名文件、口令、旧设备资料或服务器配置放入工程。调试包不能覆盖正式包或读取其设备身份。

### 构建参数

Gradle 属性可通过 `-P属性名=值` 指定。仓库和外链使用 HTTPS，不带账号、查询参数或片段。应用只读取构建时写入的链接，配对服务器不能改写它们。

| 属性或环境变量 | 默认值或含义 |
| --- | --- |
| `lian.name`、`lian.icon` | 莲莲控制台、`@drawable/lianlian`。图标应指向工程内的资源 |
| `lian.versionCode`、`lian.versionName` | 20、2.0.0。调试构建另加 `-debug` 后缀 |
| `lian.originalRepository` | [原始项目](https://github.com/qiongtu2077/dongxuelian-qqbot) |
| `lian.repository` | 当前发行仓库，默认沿用原始项目 |
| `lian.feedback`、`lian.updates` | 默认采用发行仓库的 `/issues` 和 `/releases` |
| 环境变量 `SOURCE_DATE_EPOCH` | 用 Unix 秒数固定关于页的构建时间，缺省采用本次构建时间 |

## 连接与恢复

1. 在服务器本机或受信通道打开网页控制台，进入「安全设置 → 设备与连接 → 添加设备」。手机必须能访问证书覆盖的 HTTPS 地址。请使用设备服务的地址，手机上的回环地址指向手机自身。
2. 选择扫码、粘贴完整配对信息或手输地址和一次性码。地址支持 `example.org:8443`、`https://example.org:8443/` 和 `https://example.org:8443/dashboard/`。配对码不能拼在网址后面。
3. 核对服务器名称、实际地址和全部 64 位证书指纹。前 8 位仅用于快速识别。异地配对请用独立途径核实完整指纹，不一致就返回。确认后才提交配对码。首次绑定回包丢失时点「重新连接」，用原设备密钥恢复。
4. 已绑定设备冷启动后进入首页。在「其他 → 服务器连接」修改同一实例的地址。换证时暂停登录，核对新证书后再继续。换服务器应先解除本机绑定，再重新配对。离线清除只删除本机资料，须另在受信控制台撤销原授权。

首页、控制、日志、资源、其他均为原生入口。首页和控制显示快照时间，离线时禁用远程写入。查看日志需要管理员复核，详情返回后保留列表位置。外观可选浅色、深色或跟随系统，字号跟随系统。首屏和「其他」均可查看版本及发行链接。完整功能页、后台异常通知和安装包更新由后续阶段接入。

## 模拟器联调

只在专用的本机模拟器执行。准备支持 `toybox nc -z` 的模拟器、Android Platform Tools 中的 `adb` 或模拟器自带的等效工具、Node.js、可执行 `openssl req -addext` 的 OpenSSL，以及仓库根目录的 npm 依赖（`npm ci`）。确保 OpenSSL 能加载自己的 `openssl.cnf`。单独构建 APK 时无需这些联调依赖。

以下命令在仓库根目录的 PowerShell 中执行。先在模拟器管理器中确认本机调试端口，使用没有绑定资料的调试安装。保留模拟器的默认网络，测试服务只监听宿主机回环地址。

```powershell
$env:LIAN_TEST_ADB = (Get-Command adb.exe).Source
$port = Read-Host '专用模拟器的本机调试端口'
$env:LIAN_TEST_SERIAL = "127.0.0.1:$port"
& $env:LIAN_TEST_ADB connect $env:LIAN_TEST_SERIAL
& $env:LIAN_TEST_ADB -s $env:LIAN_TEST_SERIAL install -r -t android-client/app/build/outputs/apk/debug/app-debug.apk
& $env:LIAN_TEST_ADB -s $env:LIAN_TEST_SERIAL install -r -t android-client/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
# 每轮联调前只重连这个专用实例，先确认没有其他调试任务或端口映射。
& $env:LIAN_TEST_ADB disconnect $env:LIAN_TEST_SERIAL
& $env:LIAN_TEST_ADB connect $env:LIAN_TEST_SERIAL
node android-client/tools/device-flow.cjs
npm run test:mobile
```

驱动使用两个临时 `adb reverse` 映射、一次性证书和隔离控制台数据。检测到既有连接记录或测试资料会停止。各场景由驱动按顺序启动新进程，需保留中间状态，不能单独使用无夹具的全量仪器测试命令代替。

MuMu 的 ADB 36.0.0 在重复创建映射时曾报告 `disallowed connect`，导致握手在收到证书前关闭。每轮都执行上面的定向重连。驱动会在配对前检查映射，失败时先确认临时端口和调试桥已接通，不要跳过证书核对。

预期输出 12 次 `PASS Android`，包括两次撤销。覆盖三种配对、错误指纹、客户端和服务器版本冲突、登录和续期、断网及切网恢复、五栏与详情、主题、同证改址、拒绝换实例、换证重核、解绑、撤销和配对回包丢失。脚本在 `android-client/app/build/reports/device-flow/` 保存五张不含真实数据的截图。复测窄屏时先保存默认截图，在模拟器设置中缩小可用宽度并放大系统字号，复跑后恢复原设置。

扫码测试用网页生成的二维码像素在 Android 中解码，替代相机取景结果。断网测试使用临时映射和网络回调。真机相机、蜂窝可达性、硬件密钥与正式覆盖安装需另行验证。

## 开发交接

- [服务端设备协议](../packages/koishi-plugin-dashboard/mobile-protocol.md)定义配对、签名、登录与撤销。[连接资料 v1](connection-v1.md)固定过渡版和正式版的本机交接格式。
- `MainActivity` 只在前台订阅网络变化。`BoardModel` 串行管理导航、刷新与确认，进入日志、资源或详情时按需读取。进后台停止网络订阅，不启动周期轮询。
- `BoardRepository` 按实例保存最近一次完整状态，日志和资源只留在内存。`DeviceClient` 在过期前 30 秒内按需续期，401 后只对 GET 重新登录并重试一次。控制写入由用户确认，断线后先回读状态，不重放命令。
