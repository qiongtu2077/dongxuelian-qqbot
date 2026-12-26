# 莲莲控制台部署与恢复

本页适用于独立 Dashboard 服务和 Android 客户端。先按[机器人部署说明](../README.md#部署前准备)完成安装，在本机确认网页能登录。机器人端无需 JDK、Gradle 或 Android SDK。手机只使用自己的设备密钥。电脑端现有的登录和受信通道可以继续使用。

## 首次启用无域名服务器

以下以 Linux、独立 Dashboard 和 IPv4 为例。先确保已有可用的服务器管理通道，并保存当前服务和防火墙配置。以下示例只用于新部署。已有实例须先核对服务使用的数据目录和证书，避免在另一个空目录签发新身份。

1. 确认服务用户能执行 Node.js 和支持 `req -addext` 的 OpenSSL，系统时间正确。确认 `DONGXUELIAN_AI_DATA_DIR` 指向独立于代码版本的持久化目录。未设置时使用 `KOISHI_DIR/data`。服务用户须能读写该目录。限制设备子目录为仅服务用户可访问，禁止放进网页静态资源或版本库。
2. 选择手机能访问的固定 IP，将下面的 `192.0.2.42` 换成实际地址。首次启动加密入口前就要配置好。外部地址必须为 HTTPS，不能填 `0.0.0.0`、账号、密码、参数或片段。示例使用高端口 8443，避免为监听低端口给服务额外权限。
3. 使用仓库安装脚本生成的 `lian-dashboard.service` 时，执行 `sudo systemctl edit lian-dashboard.service`，将下列内容写入服务覆盖配置。该配置独立于发布时重写的主服务文件。已有依赖明文端口的受信代理须先核对回源地址。[systemd 配置说明](https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html)

```ini
[Service]
Environment="DASHBOARD_HOST=127.0.0.1"
Environment="DASHBOARD_HTTPS_ENABLED=1"
Environment="DASHBOARD_HTTPS_HOST=0.0.0.0"
Environment="DASHBOARD_HTTPS_PORT=8443"
Environment="DASHBOARD_MOBILE_PUBLIC_ORIGIN=https://192.0.2.42:8443"
```

4. 在维护窗口执行 `sudo systemctl daemon-reload` 和 `sudo systemctl restart lian-dashboard.service`。不使用 systemd 的独立部署可在项目根目录按下例启动。二者选一种，不能同时启动两个进程。示例数据路径只用于全新环境。

```sh
export KOISHI_DIR="$PWD"
export DONGXUELIAN_AI_DATA_DIR="$KOISHI_DIR/data"
export DASHBOARD_HOST=127.0.0.1 DASHBOARD_PORT=5150
export DASHBOARD_HTTPS_ENABLED=1 DASHBOARD_HTTPS_HOST=0.0.0.0 DASHBOARD_HTTPS_PORT=8443
export DASHBOARD_MOBILE_PUBLIC_ORIGIN=https://192.0.2.42:8443
node packages/koishi-plugin-dashboard/standalone.js
```

5. 用 `ss -ltn` 确认明文入口仅监听回环，HTTPS 监听预期端口。安装脚本的原明文监听默认值可能为 `0.0.0.0`，不能跳过这一步。手机访问只需在云安全组和主机防火墙放行对应的 TCP 端口，尽量限制为已知来源或专用网络。不要为手机开放 5150、协议端口或调试端口。已有 UFW 的环境可先执行 `sudo ufw status numbered`，按实际来源替换示例后使用 `sudo ufw allow proto tcp from 198.51.100.0/24 to any port 8443`。保留现有管理连接和 SSH 规则。[Ubuntu 防火墙说明](https://documentation.ubuntu.com/server/how-to/security/firewalls/)

## 核对身份与配对

首次启动自动生成实例和自签证书。在服务器上把 `DATA` 设为服务实际使用的数据目录。下面只读取公开证书。核对有效期、IP 备用名称和完整 SHA-256 指纹。[OpenSSL x509 说明](https://docs.openssl.org/3.5/man1/openssl-x509/)

```sh
DATA="${DONGXUELIAN_AI_DATA_DIR:?请先指定服务实际数据目录}"
CERT="$DATA/lianboard-devices/identity/certificate.pem"
openssl x509 -in "$CERT" -noout -dates -ext subjectAltName -sha256 -fingerprint
curl --cacert "$CERT" https://127.0.0.1:8443/dashboard/api/mobile/info
curl --cacert "$CERT" -o /dev/null -sS -w '%{http_code}\n' https://127.0.0.1:8443/dashboard/api/status
```

使用上述监听配置时，第一条请求返回实例、协议和指纹，第二条未经授权应返回 401。手机通过外部 IP 连接。只在受信终端查看指纹，比较时可忽略冒号和大小写。不要跳过证书验证。

1. 在本机或已配置的受信 SSH 通道登录控制台，进入「安全设置 → 设备与连接 → 添加设备与待用配对码」。按提示验证管理员身份，填写手机可访问的地址，生成一次性配对资料。公网网页不签发配对码。
2. 用手机扫码、粘贴，或手输地址和配对码。先独立核对地址和全部 64 位指纹，一致才确认。配对码有效期为 10 分钟，成功后失效。取消未使用的码。配对回包丢失时先尝试重新连接。
3. 重开应用，确认原设备进入首页，核对控制台上的设备列表、版本和最近访问。第二台设备使用新码，默认上限 10 台。升级服务器和 2.0.3 客户端后，已配对设备可在「其他 → 控制台工具 → 安全设置」直接签发新码。配对设备拥有管理权限，请及时撤销丢失或不再使用的设备。
4. 在安卓系统允许通知后再在应用中开启提醒。后台调度可能延后。锁屏隐私、应用退出、节电和网络策略应在实际机型复核。通知只展示异常类别和次数，点击后重新验证。

## 升级、回滚与故障处理

升级前记录当前发布编号、设备数量、实例和证书指纹。在原数据根下保留整个 `lianboard-devices/`，包括 `identity/` 和 `registry.json`。私钥、设备授权和追踪明细不得进入代码包、部署快照或普通日志。自动发布包无法用于恢复这些身份资料。

| 情况 | 操作与复核 |
| --- | --- |
| 正常升级 | 通过 Dashboard「部署」预览并核对基线及受保护路径，再执行发布。禁止绕过预览直接覆盖目录。核对服务环境、监听端口、指纹、设备数量和原设备冷启动登录。无须重新配对。 |
| 发布失败 | 查看部署回执、失败步骤、回滚状态和当前版本。自动回滚成功后重做端口和免配对检查。失败或状态未知时暂停重复提交，保留运行数据及上次正常版本，通过原管理通道核对后恢复。 |
| 需要停用手机入口 | 只将覆盖配置中的 `DASHBOARD_HTTPS_ENABLED` 改为 `0`，重载并重启，撤回本次新增放行规则，复核原管理入口。保留设备目录。 |
| 地址或证书变化 | 同实例且证书覆盖新主机时在「服务器连接」改址。改环境变量不会重签已有证书。换证后用独立管理通道核对新指纹。实例变化须重新配对。 |
| 无法连接或登录受限 | 查监听地址、端口映射、时钟、证书备用名称及登录记录。五分钟内失败十次会锁定十五分钟。先排除原因，再重试。 |
| 私钥缺失、证书不匹配或注册表损坏 | 停止写入并保留原件，核对服务用户、挂载和数据根。由管理员恢复同一实例的一致资料。不得删除原目录让程序重建。确认无法恢复时按新实例重新核对和配对。 |
| 更换手机或手动恢复 | 在受信控制台撤销丢失或已清空的设备，再为新设备生成独立配对码。离线清除仅删除本机资料。 |
| 安卓更新失败 | 取消后保留当前版本，复查发行源、摘要、包名和签名。回退功能时用同一签名且内部编号更高的修复版，保留连接格式兼容性。不要卸载或清除数据。 |

参见[设备协议](../packages/koishi-plugin-dashboard/mobile-protocol.md)、[应用构建与升级](README.md)和[发行复核清单](release.md)。
