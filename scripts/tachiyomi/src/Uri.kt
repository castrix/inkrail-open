package android.net

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

class Uri private constructor(private val raw: String) {
    val host get() = URI(raw).host
    val path get() = URI(raw).path
    val pathSegments get() = path.orEmpty().split('/').filter { it.isNotEmpty() }
    val lastPathSegment get() = pathSegments.lastOrNull()
    val scheme get() = URI(raw).scheme
    fun getQueryParameter(key: String) = URI(raw).rawQuery?.split("&")?.firstOrNull {
        decode(it.substringBefore('=')) == key
    }?.substringAfter('=')?.let { decode(it) }
    override fun toString() = raw
    companion object {
        @JvmStatic fun parse(url: String) = Uri(url)
        @JvmStatic fun decode(string: String) = URLDecoder.decode(string, "UTF-8")
        @JvmStatic fun encode(string: String) = URLEncoder.encode(string, "UTF-8").replace("+", "%20")
    }
}
