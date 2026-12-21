# 过渡版与正式版的本机连接资料 v1

两个版本只在同一台手机、同一 Android 用户、同一包名和签名的覆盖安装中交接。原应用身份为 `app.lian.mobile`。不要卸载、清空应用数据、复制文件到另一设备或导出密钥。调试包拥有独立的应用目录和密钥库。

## 文件与密钥

- 连接文件为 `File(context.noBackupFilesDir, "lianboard/connection.v1")`。用 Android `AtomicFile` 的 `openRead`、`startWrite`、`finishWrite` 和 `failWrite` 更新单一记录，禁止原地截断。
- 加密密钥为 AndroidKeyStore 中的 `lian-connection-v1`，AES-256，GCM，无填充。只在首次写入时创建。已有记录但密钥缺失、版本未知或解密失败时保留文件，不自动重建。
- 签名密钥与资料加密密钥分开。旧设备引用原 RSA-2048 别名 `lian-mobile-v1`。新配对生成 P-256，别名为 `lian-mobile-v2-` 加随机小写 UUID。用公钥重新计算设备编号并比对后才能签名。任何一方都不保存私钥字节。

## 文件布局

文件总长度为 30 至 65536 字节。每次加密让密钥库生成新的 12 字节 IV。附加认证数据是 UTF-8 编码的 `<应用包名>/lianboard/connection/1`，正式版使用 `app.lian.mobile/lianboard/connection/1`。

| 字节偏移 | 内容 |
| --- | --- |
| 0 | 单字节格式号 `0x01` |
| 1 至 12 | IV 原始字节 |
| 13 至末尾 | `AES/GCM/NoPadding` 加密 UTF-8 JSON 后的密文，末尾含 128 位认证标签 |

先校验文件格式号、长度及认证标签，再解析 JSON。格式号与设备接口协议号分别演进。

| 字段 | 类型与含义 |
| --- | --- |
| `version` | 整数 1 |
| `origin` | 规范化的 HTTPS 源地址，保留非默认端口，无路径、账号、查询或片段 |
| `name`、`instanceId` | 展示名与服务器实例 UUID，身份判断使用实例编号 |
| `fingerprint` | 用户确认的服务器叶证书 DER 的 SHA-256，64 位小写十六进制 |
| `deviceId` | 公钥 SPKI 标准 Base64 文本的 SHA-256，64 位小写十六进制 |
| `keyAlias` | 当前签名密钥别名 |
| `pending` | 布尔值。普通配对发出前为 true，确认会话后为 false |
| `snapshot` | 可省略。存在时含 `at`（Unix 毫秒整数）、`running` 和 `maintenance`（布尔值）、`protocol`（运行协议展示文字）、`version`（服务端版本字符串，可为空） |

不写入令牌、配对码、迁移资格、密码、挑战、消息、日志和原有私人通道配置。

## 覆盖、恢复与回退

1. 过渡版完成[旧设备持有证明及迁移兑换](../packages/koishi-plugin-dashboard/mobile-protocol.md)并验证新登录后，使用原签名别名写入 v1，保留原通道及授权。正式版读取 v1 后用同一设备签署新挑战，不复用旧会话。
   兑换前过渡版在同目录的 `migration-target.v1` 单独加密保存已核对的目标，附加数据为 v1 的附加数据加一个零字节。若兑换回包丢失，用原密钥重新登录。登录成功后写入 `connection.v1` 并删除临时目标。原生版只读取已完成的连接文件。
2. 普通配对请求回包丢失时保留 `pending` 记录。下次连接仅使用相同密钥登录，成功后原子写回已确认记录。不要重新生成密钥或重放配对码。
3. 同一实例改址或换证须在登录成功后才替换资料。换证还须人工核对。清除本机时删除连接文件、资料加密密钥和本工程生成的签名密钥，保留旧别名。旧授权退役遵循迁移计划。
4. 验证回退时，用同签名且允许覆盖安装的测试构建读取正式版写回的 v1。未知版本、密钥不同或密文损坏时应保留原件并停止。不要用卸载重装模拟覆盖。

可执行样本见 [ProtocolTest.migrationRoundTrip](app/src/test/java/app/lian/mobile/ProtocolTest.kt)。独立写入方生成不含快照的旧别名记录，正式读取方补入快照并重新加密，独立读取方逐字段核对。样本还验证换包名、版本不符和密文篡改均被拒绝。运行 `./gradlew :app:testDebugUnitTest` 即可检查格式。在模拟器中另以两套隔离身份分别验证旧版、过渡、原生、更新和高编号回读包之间的连续覆盖。原签名包单独验证覆盖安装。真实设备的迁移及观察仍由各自发行方执行。
