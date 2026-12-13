package eu.kanade.tachiyomi.network

import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.RequestBody.Companion.toRequestBody

private val plain = Headers.Builder().build()
private val policy = CacheControl.Builder().build()
private val empty = ByteArray(0).toRequestBody()

private fun request(url: HttpUrl, headers: Headers, cache: CacheControl): Request.Builder {
    val builder = Request.Builder().url(url).headers(headers)
    return if (cache.toString().isBlank()) builder else builder.cacheControl(cache)
}

// Keep the overloaded JVM entry points and Kotlin default-argument methods
// used by extensions that build requests outside HttpSource.
fun GET(url: String, headers: Headers = plain, cache: CacheControl = policy): Request =
    GET(url.toHttpUrl(), headers, cache)
fun GET(url: HttpUrl, headers: Headers = plain, cache: CacheControl = policy): Request =
    request(url, headers, cache).build()
fun POST(url: String, headers: Headers = plain, body: RequestBody = empty, cache: CacheControl = policy): Request =
    POST(url.toHttpUrl(), headers, body, cache)
fun POST(url: HttpUrl, headers: Headers = plain, body: RequestBody = empty, cache: CacheControl = policy): Request =
    request(url, headers, cache).post(body).build()
