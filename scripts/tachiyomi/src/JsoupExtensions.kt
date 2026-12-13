package eu.kanade.tachiyomi.util

import okhttp3.Response
import org.jsoup.Jsoup
import org.jsoup.nodes.Document

fun Response.asJsoup(html: String? = null): Document {
    val base = request.url.toString()
    if (html != null) return Jsoup.parse(html, base)
    val charset = body.contentType()?.charset()?.name()
    return body.byteStream().use { Jsoup.parse(it, charset, base) }
}
