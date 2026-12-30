package app.streamsplease.bridge

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import java.net.Inet4Address

private const val SERVICE = "_sp-pair-v1._udp"
private const val UNAVAILABLE = "Nearby discovery is unavailable. Check your network or use a QR code."
private const val LIMIT = 32
private val instanceName = Regex("(pc|phone)-[a-z0-9]{52}")

class NearbyServices(context: Context, private val television: Boolean) {
    private val manager = context.getSystemService(NsdManager::class.java)
    private var offer: Offer? = null
    private var browser: Browser? = null

    fun start(invoke: Invoke) {
        val args = invoke.getArgs()
        val instance = args.getString("instance")
        val key = args.getString("key")
        try {
            if (instance.isEmpty()) browse(key, invoke)
            else advertise(key, instance, args, invoke)
        } catch (_: RuntimeException) {
            stop(key)
            invoke.reject(UNAVAILABLE)
        }
    }

    private fun advertise(key: String, instance: String, args: JSObject, invoke: Invoke) {
        val info = NsdServiceInfo().apply {
            serviceName = instance
            serviceType = SERVICE
            port = args.getInt("port")
            setAttribute("v", "1")
            setAttribute("tag", args.getString("tag"))
            if (television) setAttribute("platform", "tv")
        }
        offer?.stop()
        val listener = Offer(manager, key, instance, invoke)
        offer = listener
        manager.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    private fun browse(key: String, invoke: Invoke) {
        browser?.stop()
        val listener = Browser(manager, key, invoke)
        browser = listener
        manager.discoverServices(SERVICE, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    fun changes(invoke: Invoke) {
        val active = browser?.takeIf { it.key == invoke.getArgs().getString("key") }
        if (active == null || !active.active) invoke.reject(UNAVAILABLE)
        else invoke.resolveObject(active.changes())
    }

    fun stop(key: String? = null) {
        if (key == null || offer?.key == key) {
            offer?.stop()
            offer = null
        }
        if (key == null || browser?.key == key) {
            browser?.stop()
            browser = null
        }
    }
}

private class Offer(
    private val manager: NsdManager,
    val key: String,
    private val instance: String,
    private val invoke: Invoke
) : NsdManager.RegistrationListener {
    override fun onServiceRegistered(info: NsdServiceInfo) {
        if (info.serviceName == instance) invoke.resolve() else invoke.reject(UNAVAILABLE)
    }

    override fun onRegistrationFailed(info: NsdServiceInfo, error: Int) = invoke.reject(UNAVAILABLE)
    override fun onServiceUnregistered(info: NsdServiceInfo) {}
    override fun onUnregistrationFailed(info: NsdServiceInfo, error: Int) {}

    fun stop() {
        runCatching { manager.unregisterService(this) }
    }
}

@Suppress("DEPRECATION")
private class Browser(
    private val manager: NsdManager,
    val key: String,
    private val invoke: Invoke
) : NsdManager.DiscoveryListener {
    private val main = Handler(Looper.getMainLooper())
    private val services = mutableMapOf<String, NsdServiceInfo>()
    private val queue = linkedSetOf<String>()
    private val updates = linkedMapOf<String, Map<String, Any>>()
    private var resolving = false
    var active = true
        private set

    override fun onDiscoveryStarted(type: String) = invoke.resolve()
    override fun onStartDiscoveryFailed(type: String, error: Int) = invoke.reject(UNAVAILABLE)
    override fun onDiscoveryStopped(type: String) { main.post { active = false } }
    override fun onStopDiscoveryFailed(type: String, error: Int) { main.post { active = false } }

    override fun onServiceFound(info: NsdServiceInfo) {
        main.post {
            val name = info.serviceName
            if (!active || !instanceName.matches(name)) return@post
            if (services.size == LIMIT && name !in services) return@post
            services[name] = info
            queue.add(name)
            resolveNext()
        }
    }

    override fun onServiceLost(info: NsdServiceInfo) {
        main.post {
            val name = info.serviceName
            if (!active || services.remove(name) == null) return@post
            queue.remove(name)
            update(name, mapOf("instance" to name))
        }
    }

    private fun update(name: String, change: Map<String, Any>) {
        if (updates.size >= LIMIT * 2) updates.remove(updates.keys.first())
        updates[name] = change
    }

    private fun resolveNext() {
        if (!active || resolving || queue.isEmpty()) return
        val name = queue.first()
        queue.remove(name)
        val info = services[name] ?: return
        resolving = true
        try {
            manager.resolveService(info, resolver(info))
        } catch (_: RuntimeException) {
            resolved(info, null)
        }
    }

    private fun resolver(source: NsdServiceInfo) = object : NsdManager.ResolveListener {
        override fun onServiceResolved(info: NsdServiceInfo) = resolved(source, info)
        override fun onResolveFailed(info: NsdServiceInfo, error: Int) = resolved(source, null)
    }

    private fun resolved(source: NsdServiceInfo, info: NsdServiceInfo?) {
        main.post {
            resolving = false
            val name = source.serviceName
            if (active && info != null && services[name] === source) {
                update(name, details(name, info))
            }
            resolveNext()
        }
    }

    private fun details(name: String, info: NsdServiceInfo): Map<String, Any> = mapOf(
        "instance" to name,
        "port" to info.port,
        "addresses" to addresses(info),
        "tv" to (info.attributes["platform"]?.decodeToString() == "tv"),
        "tag" to (info.attributes["tag"]?.decodeToString() ?: "")
    )

    private fun addresses(info: NsdServiceInfo): List<String> {
        val hosts = if (Build.VERSION.SDK_INT >= 34) info.hostAddresses else listOfNotNull(info.host)
        return hosts.filterIsInstance<Inet4Address>().take(8).mapNotNull { it.hostAddress }
    }

    fun changes(): List<Map<String, Any>> = updates.values.toList().also { updates.clear() }

    fun stop() {
        active = false
        runCatching { manager.stopServiceDiscovery(this) }
    }
}
