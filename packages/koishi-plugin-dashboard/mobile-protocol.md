# 莲莲控制台设备协议 1

本契约供安卓客户端和受信控制台共用。所有路径以 `/dashboard/api/mobile/` 为前缀。请求体使用 UTF-8 JSON。配对码、迁移凭据、签名和令牌只在指定通道内传送，不写网址、日志、分析事件或剪贴板历史。首次核对使用本机或受信通道提供的完整服务器证书 SHA-256 指纹，表示为 64 个小写十六进制字符。不得在核对前提交凭据。换证停连复核，换实例须重新配对。

## 签名和标识

- `publicKey` 是规范 DER SubjectPublicKeyInfo 的标准 Base64，保留所需填充，不换行。设备编号 `deviceId` 是这段 **Base64 文本** 的 SHA-256 小写十六进制。设备名不参与身份判断。
- 手机用系统密钥库签名。普通设备支持 P-256 的 SHA256withECDSA（DER 签名）及 RSA-2048、3072 或 4096 的 SHA256withRSA。旧手机使用原 RSA-2048 密钥。对下表中数组进行紧凑 JSON 编码，保持顺序、数字类型和字符串原值，不转义斜杠，签署 UTF-8 字节。签名字段 `signature` 用标准 Base64 表示裸签名，不包含 SSH 封装。
- 服务端时间和截止时间均为 Unix 毫秒整数。签名中的截止时间严格使用服务端返回值。客户端收到非预期版本、实例、地址或指纹时停止操作。

| 用途 | 签名数组，未加引号的名称指对应字段值 |
|---|---|
| 配对 | `[1,"lianboard","pair",instanceId,pairingId,expiresAt,fingerprint,deviceId,code]` |
| 登录 | `[1,"lianboard","login",instanceId,deviceId,id,nonce,expiresAt,fingerprint]` |
| 内置工具 | `[1,"lianboard","tools",instanceId,deviceId,id,nonce,expiresAt,fingerprint]` |
| 旧设备证明 | `[1,"lianboard","migration",instanceId,deviceId,id,nonce,expiresAt,fingerprint,address]` |
| 迁移兑换 | `[1,"lianboard","migrate",instanceId,pairingId,expiresAt,fingerprint,deviceId,code]` |

## 配对、恢复与撤销

1. 受信页面 `POST pairings` 提交 `address` 和可选的 `name`，需要管理员权限。读取返回的 `pairing`。扫码和粘贴使用同一份对象。手输可通过 `GET info` 获得实例、协议与指纹，仍需独立核对。配对信息含 `protocol, minClientProtocol, instanceId, name, address, fingerprint, validTo, pairingId, code, expiresAt`。需保留精确截止时间，不能使用界面本地化字符串签名。
   手动输入只需地址和一次性码。先取得 `GET info` 并核对证书，随后向 `POST pairing-info` 发送 `protocol, instanceId, fingerprint, confirmFingerprint: true, code`。响应提供 `pairingId, expiresAt` 及服务器身份，不回显一次性码，也不消费配对资格。仅普通有效待用码可查询，此接口与配对共享失败锁定。
2. 通过 HTTPS 向 `POST pair` 发送 `protocol, instanceId, fingerprint, confirmFingerprint: true, pairingId, code, publicKey, signature`，可附加 `name, version`。普通配对码有效十分钟。返回 `deviceId, instanceId, protocol, token, expiresAt`。签名不通过、过期、已取消、设备超限或实例不符时不签发会话。
3. `recover: true` 仅证明同一设备已登记，不含会话。用 `POST challenge` 提交 `instanceId, deviceId`，核实响应中实例、设备、用途、指纹及截止时间。向 `POST authenticate` 发送 `instanceId, deviceId, challengeId, signature` 和可选的 `version`，其中 `challengeId` 取前一步的 `id`。一分钟内只能使用一次，重启后重新申请。
4. 使用 `Authorization: Bearer <token>`。设备会话有效一天，同一设备重新登录后旧会话失效。原生应用凭有效设备会话直接查看概览、消息追踪、原始日志、用量、资源和设备，管理 Bot、知悉异常、切换调试与撤销设备。撤销后该设备旧会话立即失效。网页 Cookie 不享有这些额外权限。设备可直接 `POST unbind` 提交空对象，成功后清除本机资料、缓存及提醒。撤销他机需在应用内确认。五分钟内失败十次锁定来源十五分钟。

## 已绑定旧设备的迁移

1. 服务端默认关闭迁移，显式配置见根目录部署教程第 7 节。旧客户端在专用 SSH 入口使用原有受信来源配置的 Host 和 Origin。普通回环、代理及公网入口均不能签发迁移资格。
2. 旧通道 `POST migration/challenge` 提交 `publicKey`，返回 `id, nonce, expiresAt, purpose, deviceId, instanceId, fingerprint, address` 等字段。旧授权必须唯一匹配当前绑定名额、强制命令及同一公钥。待用配对身份不具备资格。
3. 核对地址和完整指纹，旧通道 `POST migration/authorize` 提交 `challengeId, publicKey, fingerprint, confirmFingerprint: true, signature`。挑战有效一分钟且单次消费。成功取得带 `purpose: "migrate"` 的两分钟资格，字段同配对信息。相同设备新资格替换之前未用的资格。
4. 再次核对实际证书后向 HTTPS `POST migrate` 提交与普通配对相同的字段，使用迁移兑换签名数组。服务端重新读取原授权、核对服务器身份并在同一注册表事务中登记。普通配对码与迁移资格不可混用。未确认新连接前保留原登录，不自动删改旧授权。
5. 回包丢失按上文同密钥重新登录。若旧手机已登记或被撤销，不签发新的迁移资格。切换另一部手机应独立走完流程，不能复用第一部的凭据。私人过渡包仅在原渠道分发。新登录成功后按[连接资料 v1](../../android-client/connection-v1.md)交接。覆盖安装原生版并再次验证自动登录后，才可清理对应的旧授权。两台都稳定运行两周后再评估关闭旧手机入口，保留电脑远程通道。

## 控制命令与回执

`GET /dashboard/api/mobile/control` 需要未撤销的设备会话，应用使用 Bearer 凭据，无需额外密码。返回共享设置、受管服务能力、`revision` 和本设备最后一次操作。加 `?id=<操作编号>` 可回查指定回执。无匹配项返回空，不回显其他设备的操作细节。

`POST /dashboard/api/mobile/control` 只提交一次。正文包括 UUID 格式的 `id`、读取时的 `revision` 和 `action`。维护、私聊、群聊使用布尔目标值，群聊另带已配置的 `groupId`。频率为正整数，协议目标为 `sl` 或 `napcat`。服务操作只使用已登记动作和固定单元。

受理返回 202。按原编号读取 `running`、`confirmed`、`failed` 或 `unknown`。同设备相同内容重放只返回原回执。编号冲突、操作忙和配置变化返回 409，须重读后由用户重新确认。最近 128 条回执与设备注册表一同保存，含设备编号和请求摘要，不写管理员密码和原始正文。进程启动不等于协议账号已在线。

## 横屏首页

- `GET /dashboard/api/bot/status` 复用现有设备登录。仅已配对的原生设备通过 Bearer 访问，且机器人进程存活、心跳有效、适配器已连接、OneBot 登录账号与当前配置一致时，`evidence.nickname` 才可能返回非空字符串。旧心跳、昵称缺失、普通网页和 Cookie 会话不含此字段。账号校验摘要只在服务端内部使用。
- `GET /dashboard/api/resource/status?view=home` 只返回 `ok`、`serverMode`、`memAvailableMb`、`memTotalMb`、`queueLength`、`cpu` 和 `disk.filesystem`。文件系统采样不可用时为 null，可用时只含 `availableMb`、`usedPercent`。不传 `view` 时仍返回完整资源总览。

## 异常提醒

设备登录后调用 `GET /dashboard/api/message-trace/reminders`。服务端按实例和设备隔离签收，仅返回至多 50 项待提醒的匿名编号、类别和次数。`active` 为本设备已签收且仍需处理的编号。完整读取后可撤下不再有效的通知。证据不完整时跳过该轮。

本机提交系统通知并保存去重记录后，向 `POST /dashboard/api/message-trace/reminders/confirm` 发送 `ids` 数组。签收响应丢失时仅重试签收。通知详情须重新验证管理员权限，全局知悉与当前设备签收分别处理。

## 运行边界

- 受信来源可查看设备。网页签发或取消配对、撤销他机、调整设备上限及修改追踪配置仍需复核。常规登录的直接访问范围以 `pairedDeviceActions` 为准，旧版管理员复核接口仍受十五分钟和凭据轮换限制。本机部署器沿用原有本地模式。
- 2.0.3 及以上打开内置工具时，在 `POST challenge` 里另传 `purpose: "tools"`。核对服务端返回的用途后签名，`POST authenticate` 返回 `tools: true` 及十五分钟的独立会话。每台已配对设备可保留一个普通会话和一个工具会话，撤销时同时失效。工具会话仅接受 HTTPS Bearer，可管理配置、部署和签发新设备配对码。修改管理员密码仍需提供当前密码。令牌由原生网络层保管，页面不能读取。扫码桌面另需一次性票据。
- 第一次生成身份前设置 `DASHBOARD_MOBILE_PUBLIC_ORIGIN`。首次签发将该地址的主机加入证书备用名称。已有证书不会随地址变更自动重签。使用标准主机名校验的客户端仅能访问证书覆盖的地址，地址与指纹都要核对。
- 在途挑战仅在当前进程内有效。持久化目录为 `DONGXUELIAN_AI_DATA_DIR/lianboard-devices/`，证书私钥、注册表、待用凭据摘要均不随发布包、备份或回滚覆盖。
- 正常签名核对和持久化失败应分别提示。遇到锁定请等待，遇到文件损坏或服务错误保留原资料交由维护者处理，不自动重新生成密钥。
- 本地复测使用仓库根目录的 `npm run test:mobile`。测试数据全部临时生成，不需真实服务器、手机或管理员口令。

## 可选的独立验证

- 二维码复核使用单独的本地测试工具。将 `jsqr@1.4.0` 安装在临时目录，把该目录的 `node_modules` 加入本次进程的 `NODE_PATH`，运行 `node scripts/dashboard-mobile-smoke.js --decode-qr`。检查桌面、窄屏两个实际渲染结果与模拟剪贴板的完整内容一致。不会调用外部二维码服务，客户端不依赖解码工具。
- 安卓协议探针需要已授权并连上调试桥的本机模拟器。设置 `LIAN_TEST_ADB` 为调试桥路径，`LIAN_TEST_SERIAL` 为该实例的 `127.0.0.1:端口`，`JAVA_HOME` 为 JDK 17 目录，`LIAN_TEST_ANDROID_JAR` 和 `LIAN_TEST_D8_JAR` 为安卓平台及编译器的 jar 路径。执行 `node packages/koishi-plugin-dashboard/test/android/mobile-probe.js`。探针只操作本次随机映射、临时字节码与隔离目录。
- 这项测试在 Android 运行时使用临时 P-256 密钥，检查错误指纹拒绝、正确配对、响应丢失、重新签名登录、重放、权限、提醒和解绑。本轮不测试蜂窝数据。模拟结果不覆盖真机相机、硬件密钥和过渡安装包。
