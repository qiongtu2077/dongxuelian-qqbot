# 莲莲控制台 Android 客户端

面向 Android 9（API 28）及以上的独立 Kotlin、Compose 和 Material 3 工程。安装机器人、部署控制台和运行服务端均无需 Gradle 或 Android SDK。

已有服务器请先看[无域名部署与故障恢复](deployment.md)。开发者可查阅[派生发行、自动构建与许可复核](release.md)。

## 独立构建

准备 JDK 17、Android SDK Platform 36、Build Tools 36.0.0。设置 `JAVA_HOME` 和 `ANDROID_HOME` 指向对应目录。初次构建需要下载 Gradle 和 Maven 依赖，可在依赖齐备后加 `--offline`。在本目录运行以下命令，Windows 使用 `.\gradlew.bat` 替换 `./gradlew`。

```sh
./gradlew :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest :app:assembleRelease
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
| `lian.applicationId` | 默认 `app.lian.mobile`，派生发行使用独立应用 ID。调试包另加 `.debug` |
| `lian.name`、`lian.icon` | 莲莲控制台、`@drawable/lianlian`。图标应指向工程内的资源 |
| `lian.versionCode`、`lian.versionName` | 27、2.3.0。调试构建另加 `-debug` 后缀 |
| `lian.originalRepository` | [原始项目](https://github.com/qiongtu2077/dongxuelian-qqbot) |
| `lian.repository` | 当前发行仓库，默认沿用原始项目 |
| `lian.feedback`、`lian.updates` | 默认采用发行仓库的 `/issues` 和 `/releases` |
| `lian.updateManifest` | 默认取发行仓库的 `/releases/latest/download/latest.json`，也可指定自建 HTTPS 清单 |
| `lian.autoUpdate` | 正式构建为 `true`，调试构建为 `false`。设为 `false` 仅手动检查 |
| 环境变量 `SOURCE_DATE_EPOCH` | 用 Unix 秒数固定关于页的构建时间，缺省采用本次构建时间 |

## 发布与升级

从其他仓库发行时设置 `-Plian.repository=https://github.com/OWNER/REPO`。自建更新源可单独设置 `-Plian.updateManifest=https://downloads.example.org/android/latest.json`。关于页的更新日志链接由 `lian.updates` 控制。下载请求使用系统信任链，不带设备登录信息。自建源只允许同源重定向，GitHub 发行资产允许跳转至其下载域名。

在本机生成 `:app:assembleRelease`，以发行密钥签名并验证后，使用 PowerShell 7 在本目录生成发行文件。下例变量分别指向本次签名包、上次签名包和一个新目录。首次发行可省略 `-Previous`。

```powershell
.\tools\release-index.ps1 -Apk $signed -Previous $last -Output $destination -Notes '本版更新说明'
```

脚本检查签名、包名和版本递增，从 APK 提取 `name` 和 `code`，写入 `date`、`notes`、`bytes` 和 `sha256`。将生成的 `latest.json` 及 `LianBoard.apk` 作为同一发行版的附件，或放在自建源同一目录下。脚本不上传文件。确保更新时清单与包保持一致，并保留上一版发行文件用于核对。

- 新安装可直接配对。已有私人版可直接覆盖，未迁移的设备需重新配对。已写入的[连接资料](connection-v1.md)会继续使用。不要卸载或清除数据。
- 登录并进入首页后每次启动最多自动检查一次。配对前从「关于」进入，配对后在「其他 → 关于与更新 → 检查应用更新」可主动重试。用户确认下载后，客户端依次核对长度、摘要、包名、版本号、版本名和签名。失败或取消可继续使用当前版本。
- 从 2.0.1 开始，未允许此来源安装时先展示授权入口。从设置返回后点「下载并安装」，弹窗显示进度和校验状态。Android 12 及以上使用系统自更新会话，系统仍可要求确认。旧系统通过临时只读授权交给安装器。安装后重新登录原设备，检查首页及管理员权限，再依次处理下一台。

## 连接与恢复

1. 在服务器本机或受信通道打开网页控制台，进入「安全设置 → 设备与连接 → 添加设备」。手机必须能访问证书覆盖的 HTTPS 地址。请使用设备服务的地址，手机上的回环地址指向手机自身。
2. 选择扫码、粘贴完整配对信息或手输地址和一次性码。地址支持 `example.org:8443`、`https://example.org:8443/` 和 `https://example.org:8443/dashboard/`。配对码不能拼在网址后面。
3. 核对服务器名称、实际地址和全部 64 位证书指纹。前 8 位仅用于快速识别。异地配对请用独立途径核实完整指纹，不一致就返回。确认后才提交配对码。首次绑定回包丢失时点「重新连接」，用原设备密钥恢复。
4. 已绑定设备冷启动后进入首页。在「其他 → 服务器连接」修改同一实例的地址。换证时暂停登录，核对新证书后再继续。换服务器应先解除本机绑定，再重新配对。离线清除只删除本机资料，须另在受信控制台撤销原授权。

## 功能与权限

- 在欢迎页或「其他 → 外观与主题」并排选择「莲莲」和「终末地」。莲莲使用竖屏插画和浅紫配色。仅终末地请求横屏，点主页左上角的齿轮可切回竖屏。主题保存在本机，旧版的跟随系统、浅色和深色选项继续有效。
- 莲莲、跟随系统、浅色和深色共用竖屏导航。首页把账号、运行时间和详情合在一张卡里，今日指标、待处理异常优先展示。再次点当前底部栏目可回到顶部，打开二级页后用标题栏或系统返回键逐级返回。
- 竖屏控制页先显示账号与常用操作。群设置有未保存提示，日志的技术信息按需展开，设置把应用偏好、连接与设备、控制台工具分组。字号较大时选项和操作可分行显示。
- 终末地首页左侧是终端控制、群聊与私聊、日志和资源，右侧打开常用工具，左下角的账号卡可查看运行概览。内存条的金色水位和硬盘的青色水位表示已用百分比，灰色部分表示未使用。无采样时保留灰色轮廓并显示破折号。点读数查看资源详情。
- 顶部「排队任务」显示当前等待处理的任务数，点击进入资源中心。「今日接收」按服务器统计日显示收到的消息数，点击进入今日概览。CPU 使用率和「主机资源」入口位于圆盘左下方。
- 终末地首页是唯一的总菜单。电路图只出现在首页圆盘的表镜内，内页使用雾灰渐变和低对比斜面，资源页和主题缩略图沿用磨砂表盘。
- 在首页齿轮下的「外观与主题」、其他设置或未配对欢迎页进入「横屏显示设置」。界面大小可调 90%–115%，字体大小可调 85%–130%，左栏宽度相对于各页默认值可增减 10 个百分点。拖动时先看示例，再点「应用设置」保存到本机。点「恢复默认」后同样需要应用。首页圆盘保持原比例，其他主题不受影响。
- 控制页左侧核对账号与服务状态，右侧切换服务和协议操作。群聊和日志的列表、详情分别滚动，切换记录不会堆叠详情页。窄窗口自动改为单栏，可用返回键回到列表。设置、配对和用量也会按可用宽度重排。
- 横屏首页的资源、账号和今日统计独立更新，采样期间可以进入其他页面。30 秒内返回首页可复用已有读数，点右上角刷新可主动重读。断开连接即清除这些临时数据。
- 2.1.1 的横屏账号卡优先显示已核实的在线 QQ 昵称，下面保留 QQ 号。配套服务端更新后首页只取仪表采样，不统计各目录体积。连接旧服务端仍能读取原有资源总览，未提供昵称时只显示已核实的 QQ 号。
- 「外观与主题 → 终末地动态视差」默认开启，仅在横屏首页处于前台时响应轻微倾斜或鼠标悬停。手指按下时固定图层，松开后平滑跟随。进入首页、恢复前台和横屏翻转时重新校准。设备缺少游戏旋转矢量传感器时画面保持静止，仍可使用鼠标。关闭后两种输入均不再产生视差。
- 「控制 → 群聊与私聊」可以添加群、移出管理列表，或在每个群的「详细设置」中编辑备注、功能开关、人格和回复概率。概率留空继承默认值，填 0 表示零概率。「私聊详细设置」分开管理全局私聊开关和允许私聊提取 JM 的 QQ 号。详细设置复用已配对设备的短期工具授权，请先更新服务端。
- 首页展示状态、今日统计和待处理异常。点「运行详情」核对进程、协议和账号。首页、控制页和操作确认框只在服务运行、协议已连接且已核对登录账号时显示完整 QQ 号。离线快照不保存号码。
- 控制页支持维护、群聊与私聊、频率、受管机器人和协议操作。确认框展示目标与影响，断线后重新登录并进入控制页回查原编号。服务启动和账号在线分开判断。扫码登录与协议确认在应用内打开。
- 日志包含追踪、动态、异常和原始日志。组合筛选、分页、时间线和脱敏复制复用服务端权限。知悉对所有设备生效，不改变故障恢复状态。
- 资源页展示主机采样、限制原因和关联任务。模型用量按已有账本展示模型和业务分布，缺少归属或单价时不推算。
- 终末地从首页右侧打开工具，竖屏主题从「其他 → 控制台工具」进入。工具包括模型与接口、人格实验室、功能与指令、黑白名单、工作台、莲莲图集、部署管理和安全设置。设备自动签名，无须浏览器登录。首次配对仍需可信入口，之后可在手机安全设置中添加设备。
- 「今日概览」按服务端接收日统计可追踪的消息，未开启参与的会话单列匿名计数。竖屏资源页用主环显示内存，进度条显示处理器和磁盘占用。「模型用量」可选今日、近 7 天、14 天、30 天或全部历史，近 N 天均含北京时间今天。

## 异常通知

进入「其他 → 异常通知」主动开启。系统权限关闭时不发送或签收。前台每 30 秒检查，后台由 WorkManager 在联网时以 15 分钟为最短周期调度，省电策略可能延后或跳过。无需第三方推送或常驻服务。

按实例与设备分别去重。滚动一小时最多发三条，超额项下次复查后合并。通知只展示类别和次数，默认锁屏隐藏。点击后使用已配对设备的签名重新登录。检测到撤销或解除绑定后取消任务并清除提醒，其他设备知悉或故障恢复后在下次成功检查时撤下。

## 终末地工具页回归

终末地工具页使用 APK 内置的 `station-tools.css`。模型连接与优先级、人格列表与编辑、功能介绍与指令速查可左右对照。工作台在顶部横向切换自己的栏目，聊天记录和输入区并排显示。工具页沿用本机的界面大小、字体大小和分栏设置，空间不足时允许折行或上下浏览。扫码桌面和独立 QQ 登录页保留各自的网页样式。

在仓库根目录用 `npm ci` 安装依赖，保留 Dashboard、Agent 前端构建产物及服务端路由。脚本自动查找 Chrome 或 Edge，也可用 `PUPPETEER_EXECUTABLE_PATH` 指定浏览器路径。横竖屏可分别运行。

- `node android-client/tools/station-tools.cjs` 单独检查终末地横屏的三档界面大小、字号和分栏组合。
- `node android-client/tools/station-tools.cjs --portrait` 单独检查 `portrait-tools.css`。在 320、360、390、430 像素宽的视口下覆盖莲莲、浅色和深色，字号为 100% 至 130%。跟随系统时复用对应的明暗色板。另检查图集预览与闪卡选项、配对码、聊天附件、计划、定时任务、文件传输和配置导出，并报告浏览器滚动帧间隔。

两组测试均在本地加载正式前端包和 APK 网页桥脚本，覆盖九个工具入口、工作台十三个栏目、键盘压缩视口、控件命中、确认取消、表单提交和弹窗滚动。脚本核对请求方法和路径是否已注册，接口返回离线样本，不连接真实实例。浏览器测试不验证系统明暗切换、真实输入法、系统文件选择器、线上接口或真机帧率。下方模拟器联调另在 WebView 中检查横竖屏样式隔离、工具页返回、隔离实例的策略写入和扫码桌面回显。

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

Android 13 及以上预期输出 21 次 `PASS Android`，包括两次撤销。低版本没有运行时通知授权，少一个拒绝场景。测试仅临时切换调试包的通知权限，结束时恢复。覆盖三种配对、弱网延迟、错误指纹、客户端和服务器版本冲突、登录和续期、断网及切网恢复、五栏与详情、横竖屏主题切换、首页采样和冷启动核验期间打开设置、昵称及水位、单群编辑回读与移除、私聊提取名单增删、同证改址、拒绝换实例、换证重核、解绑、撤销和配对回包丢失。额外核对统计下钻、四栏筛选、维护回读、丢包续查、内置两种方向的九个工具逐个打开、扫码页面返回与策略写入、扫码桌面二进制回显、资源环形指标、模型用量五档范围、设备页及前后台通知。逐条核对与网页共用的十二种状态和原因。在应用不可见时检查前台停刷，用延迟一次性任务触发同一后台 Worker，核验系统通知、重新鉴权、异常定位和知悉清理。脚本在 `android-client/app/build/reports/device-flow/` 保存九张不含真实数据的截图。复测窄屏时先保存默认截图，在模拟器设置中缩小可用宽度并放大系统字号，复跑后恢复原设置。

扫码测试用网页生成的二维码像素在 Android 中解码，替代相机取景结果。断网测试使用临时映射和网络回调。视差单测使用合成姿态，联调在模拟器注入鼠标移动并触摸偏移后的按钮。真机另测两侧横屏倾斜、切后台后重新归零、外接鼠标、蜂窝数据、相机和硬件密钥。

### 显示边界和滚动性能

在上述独立调试安装中，确保没有配对资料和正在运行的设备联调。以下测试覆盖窄屏、大字体、短窗口、滑块上下界、草稿返回、长任务原因、主题切换和更新弹窗。实际渲染耗时由 Android 的 `FrameMetrics` 采集，区分首次和重复访问。不同宿主负载下的帧时间仅供同机比较。

```powershell
$classes = 'StationSettingsTest','StationTaskTest','StationDisplayFlowTest','PortraitSettingsTest','PortraitOperationsTest','PortraitDisplayFlowTest','UpdatePromptTest'
$suite = ($classes | ForEach-Object { "app.lian.mobile.$_" }) -join ','
& $env:LIAN_TEST_ADB -s $env:LIAN_TEST_SERIAL shell am instrument -w -e class $suite app.lian.mobile.debug.test/androidx.test.runner.AndroidJUnitRunner
& $env:LIAN_TEST_ADB -s $env:LIAN_TEST_SERIAL logcat -d -s LianStationFrames:I LianPortraitFrames:I '*:S' | Select-String 'phase=.* frames='
```

### 更新回归

使用上面已安装当前调试包和测试包的专用模拟器。在仓库根目录执行以下命令。指定高于当前安装的内部编号，示例基于默认编号 27。测试结束后重新构建当前版本，避免把下一版调试包误作当前版本安装。

```powershell
Push-Location android-client
.\gradlew.bat :app:assembleDebug "-Plian.versionCode=28" "-Plian.versionName=2.3.1"
Pop-Location
node android-client/tools/update-flow.cjs android-client/app/build/outputs/apk/debug/app-debug.apk
Push-Location android-client
.\gradlew.bat :app:assembleDebug :app:assembleDebugAndroidTest
Pop-Location
```

驱动要求 `ANDROID_HOME`、JDK 17 的 `java` 和 `keytool`。用临时证书重签测试副本，在设备上验证同签升级、旧包、不同包、版本错配、错误签名和篡改。另模拟检查断网、下载取消、系统安装返回及重试，并核对授权范围。预期两项测试通过。另用 AndroidJUnitRunner 运行 `app.lian.mobile.UpdatePromptTest`，验证权限提示、主动下载和安装进度。全程不安装候选包、不访问发行站点。

## 开发交接

- [服务端设备协议](../packages/koishi-plugin-dashboard/mobile-protocol.md)定义配对、签名、登录与撤销。[连接资料 v1](connection-v1.md)固定过渡版和正式版的本机交接格式。
- `MainActivity` 只在前台订阅网络变化。`BoardModel` 串行管理导航、刷新与确认，进入日志、资源或详情时按需读取。进后台停止界面刷新，已开启的异常通知由独立后台任务检查。
- `BoardRepository` 按实例保存最近一次完整状态，日志和资源只留在内存。`DeviceClient` 在过期前 30 秒内按需续期，401 后只对 GET 重新登录并重试一次。控制写入由用户确认，断线后先回读状态，不重放命令。
