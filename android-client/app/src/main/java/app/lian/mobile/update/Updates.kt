package app.lian.mobile.update

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.runtime.*
import androidx.core.content.FileProvider
import app.lian.mobile.BuildConfig
import java.io.File
import java.net.URI
import kotlinx.coroutines.*

// --- 安装文件与授权 --- //

/** 要求归档和当前安装的实际签名集合相同，严格递增版本并匹配清单。 */
fun verifyPackage(context: Context, file: File, release: Release) {
    val pm = context.packageManager
    val flags = PackageManager.GET_SIGNING_CERTIFICATES
    val current = pm.getPackageInfo(context.packageName, flags)
    val next = checkNotNull(pm.getPackageArchiveInfo(file.absolutePath, flags))
    check(next.packageName == current.packageName && next.longVersionCode > current.longVersionCode)
    check(next.longVersionCode == release.code && next.versionName == release.name)
    val signers = checkNotNull(current.signingInfo).apkContentsSigners.toSet()
    check(signers.isNotEmpty() && checkNotNull(next.signingInfo).apkContentsSigners.toSet() == signers)
}

/** 仅为已核验的单个文件授权读取，不传递原始文件路径。 */
fun installer(context: Context, file: File): Intent {
    val uri = FileProvider.getUriForFile(context, context.packageName + ".updates", file)
    return Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
}

// --- 独立于机器人连接的更新状态 --- //

/** 每个前台进程自动检查一次，手动可重试。后台失败不改变机器人连接或控制提示。 */
class Updates(
    private val context: Context,
    private val scope: CoroutineScope,
    val source: ReleaseSource = ReleaseSource(URI(BuildConfig.UPDATE_MANIFEST)),
    private val automatic: Boolean = BuildConfig.AUTO_UPDATE
) {
    private var checked = false
    private var job: Job? = null
    var checking by mutableStateOf(false)
        private set
    var offer by mutableStateOf<Release?>(null)
        private set
    var progress by mutableStateOf<Int?>(null)
        private set
    var message by mutableStateOf("")
        private set
    var ready by mutableStateOf<File?>(null)
        private set
    var installing by mutableStateOf(false)
        private set
    var installRequested by mutableStateOf(false)
        private set
    var confirmation by mutableStateOf<Intent?>(null)
        private set

    /** 自动查询仅从成功登录后的首页触发，更新源在编译时固定。 */
    fun checkNow(manual: Boolean) {
        if (job?.isActive == true || offer != null) return
        if (!manual && (checked || !automatic)) return
        checked = true
        message = ""
        checking = true
        job = scope.launch {
            try {
                val release = withContext(Dispatchers.IO) { source.read() }
                if (release.code > BuildConfig.VERSION_CODE) offer = release
                else message = "已是最新版本"
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { message = "暂时无法检查更新，请稍后重试" }
            finally { checking = false }
        }
    }

    /** 下载使用私有临时文件，通过全部检查后才移动到可授权目录。 */
    fun download() {
        val release = offer ?: return
        if (job?.isActive == true || ready != null) return
        progress = 0
        message = ""
        job = scope.launch {
            val task = coroutineContext
            try {
                val file = withContext(Dispatchers.IO) {
                    val root = File(context.cacheDir,"updates")
                    val verified = File(root,"verified")
                    check(verified.isDirectory || verified.mkdirs())
                    val temp = File.createTempFile("incoming-", ".apk",root)
                    try {
                        source.fetch(release.apk,release.bytes) { input ->
                            temp.outputStream().use { output ->
                                verifiedCopy(input,output,release) { done ->
                                    task.ensureActive()
                                    progress = (done * 100 / release.bytes).toInt()
                                }
                            }
                        }
                        task.ensureActive()
                        verifyPackage(context,temp,release)
                        task.ensureActive()
                        val target = File(verified, release.sha256 + ".apk")
                        verified.listFiles()?.filter { it.extension == "apk" }?.forEach { it.delete() }
                        check(temp.renameTo(target))
                        target
                    } finally { temp.delete() }
                }
                ready = file
                installRequested = true
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { if (isActive) message = "下载或校验失败，已保留当前版本。请检查网络或发行文件。" }
            // 用户取消后可以立即重试，旧任务退出时不得重置新任务的进度。
            finally { if (isActive) progress = null }
        }
    }

    // --- 经用户确认的安装 --- //

    /** 界面前台消费一次安装意图，旋转或从权限设置返回时不会重复提交。 */
    fun install(legacy: (Intent) -> Unit) {
        val file = ready ?: return
        if (installing) return
        installRequested = false
        if (!context.packageManager.canRequestPackageInstalls()) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            try { legacy(installer(context,file)) }
            catch (_: Exception) { message = "系统无法打开安装界面，请检查安装权限后重试。" }
            return
        }
        installing = true
        message = ""
        job = scope.launch {
            try {
                message = installSelfUpdate(context,file) { confirmation = it }
            } catch (error: CancellationException) { throw error }
            catch (_: Exception) { message = "安装未完成，请检查系统安装权限后重试。" }
            finally { installing = false; confirmation = null }
        }
    }

    /** 系统需要人工操作时只打开它返回的确认界面，不重复下载。 */
    fun confirmInstall(open: (Intent) -> Unit) {
        val intent = confirmation ?: return
        confirmation = null
        try { open(intent) }
        catch (_: Exception) {
            job?.cancel()
            message = "系统未能显示安装确认，请检查安装权限后重试。"
        }
    }

    /** 仅关闭当前提示，取消下载后不能自动弹出安装器。 */
    fun later() {
        if (installing) return
        job?.cancel()
        offer = null
        ready = null
        installRequested = false
        progress = null
        message = ""
    }

    /** 系统设置与安装器均由用户操作，取消后保留可重新检查的入口。 */
    fun installationReturned(result: String) {
        later()
        message = result
    }
}
