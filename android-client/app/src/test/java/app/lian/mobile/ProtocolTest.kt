package app.lian.mobile

import app.lian.mobile.auth.*
import app.lian.mobile.auth.Target
import app.lian.mobile.data.ConnectionCodec
import app.lian.mobile.data.Snapshot
import app.lian.mobile.data.StoredConnection
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec

/** 用独立的数组文本与加密读写方检验发布协议，不需要服务器或真实身份。 */
class ProtocolTest {
    private val target = Target("https://demo.invalid", "d17e2fb2-7375-4683-ad84-77fb5e80bee2", "b".repeat(64), "测试服务器")
    private val ticket = JSONObject().put("name", target.name).put("address", target.origin + "/dashboard/")
        .put("instanceId", target.instance).put("fingerprint", target.pin).put("expiresAt", 4500000000000L)
        .put("code", "x".repeat(43)).put("pairingId", "a".repeat(32)).put("protocol", 1).put("minClientProtocol", 1)

    // --- 地址、配对和挑战 --- //

    /** 只允许已支持的地址形式，不接受用户凭据或参数。 */
    @Test fun addressBoundary() {
        assertEquals(target.origin, canonicalOrigin("DEMO.invalid:443/dashboard/"))
        assertEquals("https://[::1]:8443", canonicalOrigin("https://[::1]:8443/"))
        assertEquals("https://192.0.2.1:8443", canonicalOrigin("192.0.2.1:8443"))
        listOf("http://demo.invalid","https://u:p@host","https://demo.invalid/test","https://demo.invalid?token=x",
            "https://demo.invalid#x","https://demo.invalid:99999","https://demo.invalid:").forEach {
            assertThrows(ClientFailure::class.java) { canonicalOrigin(it) }
        }
    }

    /** 两种完整材料共用相同解析器并严格检查截止与版本。 */
    @Test fun pairingAndVersion() {
        val pair = decodePairing(ticket.toString(), 1)
        assertEquals(target, pair.target)
        assertThrows(ClientFailure::class.java) { decodePairing(ticket.toString(), pair.expires) }
        val newer = JSONObject(ticket.toString()).put("minClientProtocol", 2)
        assertTrue(assertThrows(ClientFailure::class.java) { decodePairing(newer.toString(), 1) }.message!!.contains("客户端"))
        assertThrows(IllegalArgumentException::class.java) { decodePairing(ticket.put("fingerprint","abcd").toString(), 1) }
        assertTrue(assertThrows(ClientFailure::class.java) { checkProtocol(2) }.message!!.contains("客户端"))
        assertTrue(assertThrows(ClientFailure::class.java) { checkProtocol(0) }.message!!.contains("服务器"))
    }

    /** 不让其他设备、其他服务器或协议升级后的登录回包进入当前会话。 */
    @Test fun sessionIdentity() {
        val id = "d".repeat(64)
        val session = JSONObject().put("protocol", 1).put("deviceId", id).put("instanceId", target.instance)
            .put("token", "t".repeat(43)).put("expiresAt", 4500000000000L)
        assertEquals(4500000000000L, readSession(session, target, id).expires)
        for (field in listOf("deviceId", "instanceId")) {
            val wrong = JSONObject(session.toString()).put(field, "other")
            assertThrows(ClientFailure::class.java) { readSession(wrong, target, id) }
        }
        assertThrows(ClientFailure::class.java) { readSession(session.put("protocol", 2), target, id) }
    }

    /** 新旧两种密钥使用相同协议文本，签名不可跨用途或跨设备。 */
    @Test fun challengeProof() {
        for (algorithm in listOf("EC","RSA")) {
            val pair = KeyPairGenerator.getInstance(algorithm).apply { initialize(if (algorithm=="EC") 256 else 2048) }.generateKeyPair()
            val signer = DeviceSigner(pair)
            val challenge = JSONObject().put("protocol",1).put("instanceId",target.instance).put("deviceId",signer.id)
                .put("purpose","login").put("expiresAt",5000L).put("fingerprint",target.pin).put("id","one").put("nonce","two")
            val result = signChallenge(challenge, target, signer, 1L)
            val expected = """[1,"lianboard","login","${target.instance}","${signer.id}","one","two",5000,"${target.pin}"]"""
            val verifier = Signature.getInstance(if (algorithm == "EC") "SHA256withECDSA" else "SHA256withRSA")
            verifier.initVerify(pair.public)
            verifier.update(expected.toByteArray())
            assertTrue(verifier.verify(Base64.getDecoder().decode(result)))
            assertThrows(ClientFailure::class.java) { signChallenge(challenge,target,signer,5000) }
            for (key in listOf("purpose","instanceId","deviceId","fingerprint")) {
                val wrong = JSONObject(challenge.toString()).put(key,"wrong")
                assertThrows(ClientFailure::class.java) { signChallenge(wrong,target,signer,1) }
            }
        }
    }

    // --- 第七阶段过渡包交接夹具 --- //

    /** 按独立协议实现模拟过渡版写入和回读，核实版本、密钥别名、绑定关系及篡改拒绝。 */
    @Test fun migrationRoundTrip() {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val api = ConnectionCodec("app.lian.mobile", key)
        val aad = "app.lian.mobile/lianboard/connection/1".toByteArray()
        val old = JSONObject().put("version",1).put("origin",target.origin).put("instanceId",target.instance)
            .put("fingerprint",target.pin).put("name",target.name).put("deviceId","c".repeat(64))
            .put("keyAlias","lian-mobile-v1").put("pending",false)
        val writer = Cipher.getInstance("AES/GCM/NoPadding")
        writer.init(Cipher.ENCRYPT_MODE, key)
        writer.updateAAD(aad)
        val input = byteArrayOf(1) + writer.iv + writer.doFinal(old.toString().toByteArray())
        val migrated = api.decode(input)
        assertEquals(OLD_KEY, migrated.connection.alias)
        assertEquals(target, migrated.connection.target)
        val profile = migrated.copy(snapshot = Snapshot(1000,true,false,"SnowLuma","1.0"))
        val bytes = api.encode(profile)
        assertEquals(profile, api.decode(bytes))
        assertNotEquals(bytes.toList(), api.encode(profile).toList())
        val reader = Cipher.getInstance("AES/GCM/NoPadding")
        reader.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 1, 12))
        reader.updateAAD(aad)
        val recovered = JSONObject(String(reader.doFinal(bytes, 13, bytes.size - 13)))
        for (field in old.keys()) assertEquals(old[field], recovered[field])
        assertFalse(recovered.has("token") || recovered.has("code"))
        assertThrows(IllegalArgumentException::class.java) { api.decode(bytes.clone().apply { this[0] = 2 }) }
        assertThrows(java.security.GeneralSecurityException::class.java) { ConnectionCodec("app.lian.mobile.debug", key).decode(bytes) }
        bytes[18] = (bytes[18].toInt() xor 1).toByte()
        assertThrows(java.security.GeneralSecurityException::class.java) { api.decode(bytes) }
    }
}
