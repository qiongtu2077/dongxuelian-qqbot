package app.lian.mobile.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import app.lian.mobile.auth.Connection
import app.lian.mobile.auth.DeviceSigner
import app.lian.mobile.auth.KEY_PREFIX
import app.lian.mobile.auth.OLD_KEY
import app.lian.mobile.auth.PROFILE_VERSION
import app.lian.mobile.auth.Target
import app.lian.mobile.auth.canonicalOrigin
import org.json.JSONObject
import java.io.File
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// --- 过渡版与正式版共享的版本化格式 --- //

const val STORE_ALIAS = "lian-connection-v1"
private const val KEYSTORE = "AndroidKeyStore"

/** 已绑定实例的最小离线快照，不含账号、消息、授权令牌或配对码。 */
data class Snapshot(val at: Long, val running: Boolean, val maintenance: Boolean, val protocol: String, val version: String)
data class StoredConnection(val connection: Connection, val snapshot: Snapshot? = null)

/** 加密记录绑定应用身份和格式版本。旧版本只允许读取自己认识的格式。 */
class ConnectionCodec(appId: String, private val key: SecretKey) {
    private val aad = "$appId/lianboard/connection/1".toByteArray()

    /** 由密钥库生成随机向量，版本字节、12 字节向量和带标签密文依次写入。 */
    fun encode(profile: StoredConnection): ByteArray {
        val connection = profile.connection
        val target = connection.target
        val data = JSONObject().put("version", PROFILE_VERSION).put("origin", target.origin)
            .put("name", target.name).put("instanceId", target.instance).put("fingerprint", target.pin)
            .put("deviceId", connection.deviceId).put("keyAlias", connection.alias).put("pending", connection.pending)
        profile.snapshot?.let {
            data.put("snapshot", JSONObject().put("at", it.at).put("running", it.running)
                .put("maintenance", it.maintenance).put("protocol", it.protocol).put("version", it.version))
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        cipher.updateAAD(aad)
        check(cipher.iv.size == 12)
        return byteArrayOf(PROFILE_VERSION.toByte()) + cipher.iv + cipher.doFinal(data.toString().toByteArray())
    }

    /** 先验证完整性再解析字段，任何未知版本、失配或损坏都保留源文件。 */
    fun decode(bytes: ByteArray): StoredConnection {
        require(bytes.size in 30..65536 && bytes[0].toInt() == PROFILE_VERSION)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes.copyOfRange(1, 13)))
        cipher.updateAAD(aad)
        val data = JSONObject(String(cipher.doFinal(bytes, 13, bytes.size - 13), Charsets.UTF_8))
        require(data.getInt("version") == PROFILE_VERSION)
        val target = Target(canonicalOrigin(data.getString("origin")), data.getString("instanceId"),
            data.getString("fingerprint"), data.getString("name"))
        val alias = data.getString("keyAlias")
        require(alias == OLD_KEY || alias.matches(Regex(KEY_PREFIX + "[a-f0-9-]{36}")))
        val connection = Connection(target, alias, data.getString("deviceId"), data.getBoolean("pending"))
        require(target.pin.matches(Regex("[a-f0-9]{64}")) && connection.deviceId.matches(Regex("[a-f0-9]{64}")))
        val cache = data.optJSONObject("snapshot")?.let {
            Snapshot(it.getLong("at"), it.getBoolean("running"), it.getBoolean("maintenance"),
                it.getString("protocol"), it.getString("version"))
        }
        return StoredConnection(connection, cache)
    }
}

// --- 设备密钥与原子写入 --- //

/** 每次新配对创建独立的不可导出密钥，旧密钥只通过已认证的交接资料引用。 */
class ConnectionStore(private val context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "lianboard/connection.v1"))
    private val keys by lazy { KeyStore.getInstance(KEYSTORE).apply { load(null) } }

    /** 首次绑定时才创建加密密钥，恢复时绝不以新密钥覆盖旧身份。 */
    private fun codec(create: Boolean): ConnectionCodec {
        val secret = keys.getKey(STORE_ALIAS, null) as? SecretKey ?: run {
            check(create)
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
            generator.init(KeyGenParameterSpec.Builder(STORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generator.generateKey()
        }
        return ConnectionCodec(context.packageName, secret)
    }

    /** 核对证书通过后创建本机签名身份。 */
    fun newSigner(): Pair<String, DeviceSigner> {
        val alias = KEY_PREFIX + UUID.randomUUID()
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE)
        generator.initialize(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setDigests(KeyProperties.DIGEST_SHA256).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1")).build())
        return alias to DeviceSigner(generator.generateKeyPair())
    }

    /** 通过持有的私钥句柄签名，不读出私钥字节。 */
    fun signer(connection: Connection): DeviceSigner {
        val privateKey = keys.getKey(connection.alias, null) as PrivateKey
        val signer = DeviceSigner(KeyPair(keys.getCertificate(connection.alias).publicKey, privateKey))
        check(signer.id == connection.deviceId)
        return signer
    }

    /** 读取正式文件或系统原子写入保留的前一份有效记录。 */
    fun read(): StoredConnection? {
        val input = try { file.openRead() } catch (error: java.io.FileNotFoundException) {
            if (file.baseFile.exists()) throw error
            return null
        }
        return input.use {
            require(it.channel.size() in 30L..65536L)
            codec(false).decode(it.readBytes())
        }
    }

    /** 写入失败时回退到上一份可用连接，不动私人版的旧通道。 */
    fun write(profile: StoredConnection) {
        val bytes = codec(!file.baseFile.exists()).encode(profile)
        val out = file.startWrite()
        try {
            out.write(bytes)
            file.finishWrite(out)
        } catch (error: Exception) {
            file.failWrite(out)
            throw error
        }
    }

    /** 只移除本工程新建的设备身份，私人旧身份退役由迁移阶段单独处理。 */
    fun clear(connection: Connection?) {
        file.delete()
        check(!file.baseFile.exists())
        val alias = connection?.alias
        if (alias != null && alias.startsWith(KEY_PREFIX)) keys.deleteEntry(alias)
        if (keys.containsAlias(STORE_ALIAS)) keys.deleteEntry(STORE_ALIAS)
    }
}
