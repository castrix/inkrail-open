package eu.kanade.tachiyomi.network

import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import okhttp3.*

class HttpException(val code: Int) : IOException("Source returned HTTP $code")
class UncaughtExceptionInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        try { return chain.proceed(chain.request()) }
        catch (error: IOException) { throw error }
        catch (error: RuntimeException) { throw IOException("Extension networking failed", error) }
    }
}
class UserAgentInterceptor(private val defaultUserAgent: String) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val sent = if (request.header("User-Agent") != null) request
            else request.newBuilder().header("User-Agent", defaultUserAgent).build()
        return chain.proceed(sent)
    }
}
class CloudflareInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val response = chain.proceed(chain.request())
        if (response.header("cf-mitigated") == "challenge") {
            response.close()
            throw IOException("Source needs interactive verification")
        }
        return response
    }
}
class NetworkHelper {
    val defaultUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
    private val cookies = ConcurrentHashMap<String, Cookie>()
    private val jar = object : CookieJar {
        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val now = System.currentTimeMillis()
            cookies.entries.removeIf { it.value.expiresAt < now }
            return cookies.values.filter { it.matches(url) }
        }
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            for (cookie in cookies) {
                val key = cookie.domain + "|" + cookie.path + "|" + cookie.name
                if (this@NetworkHelper.cookies.size < 512 || key in this@NetworkHelper.cookies.keys) this@NetworkHelper.cookies[key] = cookie
            }
        }
    }
    val client = OkHttpClient.Builder().cookieJar(jar)
        .connectTimeout(12, TimeUnit.SECONDS).readTimeout(35, TimeUnit.SECONDS).callTimeout(45, TimeUnit.SECONDS)
        .addInterceptor(UncaughtExceptionInterceptor())
        .addInterceptor(UserAgentInterceptor(defaultUserAgent))
        .addInterceptor(CloudflareInterceptor()).build()
    val cloudflareClient get() = client
}
