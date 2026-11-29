package app.mangaba.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.InetAddress
import android.net.Uri
import android.os.Build
import android.content.pm.PackageManager
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class CredentialArgs {
    lateinit var name: String
    var value: String? = null
}

@InvokeArg
class BrowserArgs { lateinit var url: String }

@InvokeArg
class TransferDisplayArgs { var active: Boolean = false }

@InvokeArg
class PeerRouteArgs { lateinit var ip: String }

private const val LAN_PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"

@TauriPlugin(permissions = [Permission(strings = [LAN_PERMISSION], alias = "localNetwork")])
class AccountPlugin(private val activity: Activity) : Plugin(activity) {
    private val prefs = activity.getSharedPreferences("credentials", Context.MODE_PRIVATE)
    private val alias = "mangaba.credentials.v1"

    @Command
    fun transferDisplay(invoke: Invoke) {
        val active = invoke.parseArgs(TransferDisplayArgs::class.java).active
        activity.runOnUiThread {
            val flag = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            if (active) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
            invoke.resolve()
        }
    }

    @Command
    fun peerRoute(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 37 && activity.checkSelfPermission(LAN_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("localNetwork", invoke, "localNetworkResult")
            return
        }
        resolvePeerRoute(invoke)
    }

    @PermissionCallback
    fun localNetworkResult(invoke: Invoke) {
        if (activity.checkSelfPermission(LAN_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            invoke.reject("Acesso à rede local negado. Abra Configurações → Aplicativos → Mangaba → Permissões e permita o acesso a dispositivos próximos para sincronizar.")
            return
        }
        resolvePeerRoute(invoke)
    }

    private fun resolvePeerRoute(invoke: Invoke) {
        try {
            val ip = invoke.parseArgs(PeerRouteArgs::class.java).ip
            val target = InetAddress.getByName(ip)
            val cm = activity.getSystemService(ConnectivityManager::class.java)
            val active = cm.activeNetwork
            val vpn = cm.getNetworkCapabilities(active)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
            val wifi = if (vpn) null else cm.allNetworks.firstOrNull { network ->
                cm.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
                    cm.getLinkProperties(network)?.routes?.any { !it.isDefaultRoute && it.matches(target) } == true
            }
            val result = JSObject()
            result.put("network", wifi?.networkHandle ?: 0L)
            result.put("label", when { vpn -> "VPN do Android"; wifi != null -> "Wi-Fi"; else -> "rede padrão do Android" })
            invoke.resolve(result)
        } catch (e: Exception) { invoke.reject("Não foi possível consultar a rota local: " + e.message) }
    }

    @Synchronized
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return generator.generateKey()
    }

    @Command
    fun credential(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(CredentialArgs::class.java)
            val stored = prefs.getString(args.name, null)
            val result = JSObject()
            if (stored != null) {
                val parts = stored.split(".")
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
                cipher.updateAAD(args.name.toByteArray())
                result.put("value", String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8))
            }
            invoke.resolve(result)
        } catch (e: Exception) { invoke.reject("Falha ao ler credencial") }
    }

    @Command
    fun storeCredential(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(CredentialArgs::class.java)
            val editor = prefs.edit()
            val value = args.value
            if (value == null) editor.remove(args.name) else {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                cipher.updateAAD(args.name.toByteArray())
                val encrypted = cipher.doFinal(value.toByteArray())
                editor.putString(args.name, listOf(cipher.iv, encrypted).joinToString(".") {
                    Base64.encodeToString(it, Base64.NO_WRAP)
                })
            }
            check(editor.commit())
            invoke.resolve()
        } catch (e: Exception) { invoke.reject("Falha ao salvar credencial") }
    }

    @Command
    fun authorize(invoke: Invoke) {
        try {
            val url = Uri.parse(invoke.parseArgs(BrowserArgs::class.java).url)
            require(url.scheme == "https" && url.host == "myanimelist.net" && url.path == "/v1/oauth2/authorize")
            activity.startActivity(Intent(Intent.ACTION_VIEW, url))
            invoke.resolve()
        } catch (e: Exception) { invoke.reject("Falha ao abrir MyAnimeList") }
    }
}
