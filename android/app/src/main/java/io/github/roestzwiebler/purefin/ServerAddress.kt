package io.github.roestzwiebler.purefin

import java.net.URI

object ServerAddress {
    fun base(input: String): String {
        val text = input.trim()
        require(text.isNotEmpty()) { tr(R.string.error_enter_server_address, "Please enter a server address") }
        val uri = try { URI(if (text.contains("://")) text else "http://$text") } catch (_: Exception) { throw IllegalArgumentException(tr(R.string.error_invalid_server_address, "Invalid server address")) }
        val scheme = uri.scheme?.lowercase()
        require(scheme in listOf("http", "https") && !uri.host.isNullOrEmpty() && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null) { tr(R.string.error_invalid_http_address, "Please use an HTTP(S) address without user name, password or parameters") }
        require(uri.port in -1..65535 && uri.port != 0) { tr(R.string.error_invalid_port, "Invalid port") }
        val path = (uri.rawPath ?: "").replace(Regex("/web(?:/index\\.html)?/?$"), "").trimEnd('/') + "/"
        val port = if(uri.port == -1 || scheme == "https" && uri.port == 443 || scheme == "http" && uri.port == 80) "" else ":${uri.port}"
        return URI("$scheme://${uri.host.lowercase()}$port$path").toASCIIString()
    }
    fun origin(input: String): String {
        val uri = URI(base(input))
        return "${uri.scheme}://${uri.rawAuthority}"
    }
    /** PureFin: no hardcoded developer servers, so never migrate an address. */
    @Suppress("UNUSED_PARAMETER") fun movedDedicated(saved: String, mode: String): String? = null
}
