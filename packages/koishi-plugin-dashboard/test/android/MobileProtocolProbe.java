/**
 * MODULE: 仅在模拟器中检查实际设备协议。测试密钥只存在于本进程，
 * 无系统证书安装、无私人应用数据访问，所有请求固定发往映射的回环端口。
 */
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MobileProtocolProbe {
    private static final String HOST = "127.0.0.1";
    private static final String API = "/dashboard/api/";
    private final int port;
    private final String fingerprint;
    private final SSLContext context;
    private final KeyPair device;
    private final String publicKey;
    private final String deviceId;

    // --- 独立的模拟器信任与设备身份 --- //

    /** 将宿主交付的本次测试证书作为唯一信任锚，在 Android 运行时现场生成设备身份。 */
    private MobileProtocolProbe(JSONObject config) throws Exception {
        port = config.getInt("port");
        fingerprint = config.getString("fingerprint");
        byte[] der = Base64.getDecoder().decode(config.getString("certificate"));
        KeyStore trust = KeyStore.getInstance(KeyStore.getDefaultType());
        trust.load(null, null);
        trust.setCertificateEntry("local", CertificateFactory.getInstance("X.509")
            .generateCertificate(new ByteArrayInputStream(der)));
        TrustManagerFactory managers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        managers.init(trust);
        context = SSLContext.getInstance("TLS");
        context.init(null, managers.getTrustManagers(), null);
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        device = generator.generateKeyPair();
        publicKey = Base64.getEncoder().encodeToString(device.getPublic().getEncoded());
        deviceId = digest(publicKey.getBytes(StandardCharsets.UTF_8));
    }

    /** 返回与控制台契约一致的完整小写十六进制摘要。 */
    private static String digest(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) {
            hex.append(Character.forDigit((b & 255) >>> 4, 16)).append(Character.forDigit(b & 15, 16));
        }
        return hex.toString();
    }

    /** 只签署协议数组，保留时间戳的整数精度。 */
    private String sign(JSONArray material) throws Exception {
        Signature signature = Signature.getInstance("SHA256withECDSA");
        signature.initSign(device.getPrivate());
        signature.update(material.toString().getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(signature.sign());
    }

    // --- 每次请求均重建连接，在发送令牌前完成握手和全指纹核对 --- //

    /** 仅接受测试端固定的短 JSON 响应。以 HTTP/1.0 关闭连接分帧。 */
    private JSONObject call(String path, JSONObject body, String token, int expected) throws Exception {
        try (Socket raw = new Socket()) {
            raw.connect(new InetSocketAddress(HOST, port), 5000);
            try (SSLSocket socket = (SSLSocket) context.getSocketFactory().createSocket(raw, HOST, port, true)) {
                SSLParameters params = socket.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                socket.setSSLParameters(params);
                socket.setSoTimeout(6000);
                socket.startHandshake();
                X509Certificate peer = (X509Certificate) socket.getSession().getPeerCertificates()[0];
                peer.checkValidity();
                if (!digest(peer.getEncoded()).equals(fingerprint)) throw new SecurityException("PIN_REJECTED");
                byte[] payload = body == null ? new byte[0] : body.toString().getBytes(StandardCharsets.UTF_8);
                String headers = (body == null ? "GET " : "POST ") + API + path + " HTTP/1.0\r\nHost: " + HOST + ":" + port
                    + "\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: " + payload.length
                    + (token == null ? "" : "\r\nAuthorization: Bearer " + token) + "\r\n\r\n";
                socket.getOutputStream().write(headers.getBytes(StandardCharsets.US_ASCII));
                socket.getOutputStream().write(payload);
                socket.getOutputStream().flush();
                BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
                String line = reader.readLine();
                if (line == null || !line.contains(" " + expected + " ")) throw new AssertionError("STATUS " + path);
                while ((line = reader.readLine()) != null && !line.isEmpty()) {}
                return new JSONObject(reader.readLine());
            }
        }
    }

    /** 从手输码取回编号与精确时限，绑定后重复原请求只可得到恢复说明。 */
    private String pair(String code) throws Exception {
        JSONObject info = call("mobile/info", null, null, 200);
        String instance = info.getString("instanceId");
        if (!fingerprint.equals(info.getString("fingerprint")) || info.getInt("protocol") != 1) throw new AssertionError("INFO");
        JSONObject body = new JSONObject().put("protocol", 1).put("instanceId", instance)
            .put("code", code).put("fingerprint", fingerprint).put("confirmFingerprint", true);
        JSONObject details = call("mobile/pairing-info", body, null, 200);
        String id = details.getString("pairingId");
        JSONArray material = new JSONArray().put(1).put("lianboard").put("pair").put(instance)
            .put(id).put(details.getLong("expiresAt")).put(fingerprint).put(deviceId).put(code);
        body.put("pairingId", id).put("publicKey", publicKey).put("signature", sign(material)).put("name", "安卓隔离设备");
        JSONObject bound = call("mobile/pair", body, null, 200);
        if (!deviceId.equals(bound.getString("deviceId"))) throw new AssertionError("DEVICE");
        JSONObject repeat = call("mobile/pair", body, null, 200);
        if (!repeat.getBoolean("recover") || repeat.has("token")) throw new AssertionError("RECOVERY");
        call("message-trace/reminders", null, bound.getString("token"), 200);
        return instance;
    }

    /** 重新登录、拒绝重放、核对权限，并证明本机解绑后提醒及登录均失效。 */
    private void loginAndUnbind(String instance) throws Exception {
        JSONObject body = new JSONObject().put("instanceId", instance).put("deviceId", deviceId);
        JSONObject challenge = call("mobile/challenge", body, null, 200);
        if (!"login".equals(challenge.getString("purpose")) || !fingerprint.equals(challenge.getString("fingerprint"))
            || !instance.equals(challenge.getString("instanceId")) || !deviceId.equals(challenge.getString("deviceId"))) {
            throw new AssertionError("CHALLENGE");
        }
        String id = challenge.getString("id");
        JSONArray material = new JSONArray().put(1).put("lianboard").put("login").put(instance).put(deviceId)
            .put(id).put(challenge.getString("nonce")).put(challenge.getLong("expiresAt")).put(fingerprint);
        JSONObject proof = new JSONObject(body.toString()).put("challengeId", id).put("signature", sign(material));
        String token = call("mobile/authenticate", proof, null, 200).getString("token");
        call("mobile/authenticate", proof, null, 401);
        call("message-trace/reminders", null, token, 200);
        call("mobile/devices", null, token, 403);
        call("mobile/unbind", new JSONObject(), token, 200);
        call("message-trace/reminders", null, token, 401);
        call("mobile/challenge", body, null, 401);
    }

    /** 从标准输入取得本次临时夹具，异常只报告类型与固定测试阶段。 */
    public static void main(String[] args) {
        try {
            String data = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8)).readLine();
            JSONObject config = new JSONObject(data);
            MobileProtocolProbe probe = new MobileProtocolProbe(config);
            probe.loginAndUnbind(probe.pair(config.getString("code")));
            System.out.println("ANDROID_FLOW_OK");
        } catch (SecurityException rejected) {
            if (!"PIN_REJECTED".equals(rejected.getMessage())) System.exit(2);
            System.out.println("PIN_REJECTED");
        } catch (Throwable error) {
            System.err.println(error.getClass().getName() + " at " + error.getStackTrace()[0]);
            if (error instanceof AssertionError) System.err.println(error.getMessage());
            System.exit(1);
        }
        System.exit(0);
    }
}
