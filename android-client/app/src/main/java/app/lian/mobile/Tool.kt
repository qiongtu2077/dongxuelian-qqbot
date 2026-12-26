package app.lian.mobile

/** 固定工具目录。外部 Intent、二维码和网页均不能新增入口。 */
enum class Tool(val label: String, val section: String) {
    Models("模型与接口","ai-model-api"), Persona("人格实验室","persona"),
    Features("功能与指令","features"), Lists("黑白名单","whitelist"),
    Workspace("工作台","agent"), Gallery("莲莲图集","gallery"),
    Deploy("部署管理","deploy"), Security("安全设置","settings"),
    Account("扫码登录与协议确认","control");

    val entry: String get() = if (this == Workspace) "/agent/" else "/dashboard/#section=$section"
}
