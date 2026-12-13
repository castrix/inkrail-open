package inkrail

import android.content.SharedPreferences
import androidx.preference.*
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import eu.kanade.tachiyomi.source.*
import eu.kanade.tachiyomi.source.model.*
import eu.kanade.tachiyomi.source.online.HttpSource
import eu.kanade.tachiyomi.network.HttpException
import java.io.*
import java.net.URLClassLoader
import kotlinx.coroutines.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import uy.kohesive.injekt.Injekt
import kotlin.system.exitProcess

private val gson = Gson()
private val output = DataOutputStream(BufferedOutputStream(System.out))
private const val maxBytes = 32 * 1024 * 1024
private data class Result(val data: Any?, val bytes: ByteArray? = null)

@Synchronized
private fun respond(id: Int, result: Result?, error: String?) {
    val payload = gson.toJson(mapOf("id" to id,"result" to result?.data,"error" to error,"bytes" to (result?.bytes?.size ?: 0))).toByteArray()
    require(payload.size <= maxBytes)
    output.writeInt(payload.size)
    output.write(payload)
    result?.bytes?.let { output.write(it) }
    output.flush()
}

private fun JsonObject.text(key: String) = get(key)?.takeUnless { it.isJsonNull }?.asString
private fun SManga.export(source: HttpSource) = mapOf(
    "url" to url, "title" to title, "author" to author, "artist" to artist, "description" to description, "genre" to genre,
    "status" to status, "thumbnail" to thumbnail_url, "initialized" to initialized, "strategy" to update_strategy.name,
    "memo" to memo?.toString(), "realUrl" to runCatching { source.getMangaUrl(this) }.getOrNull()
)
private fun JsonObject.book() = SManga.create().also { m ->
    m.url = text("url")!!; m.title = text("title").orEmpty(); m.author = text("author")
    m.artist = text("artist"); m.description = text("description"); m.genre = text("genre")
    m.thumbnail_url = text("thumbnail"); m.status = get("status")?.asInt ?: 0
    m.initialized = get("initialized")?.asBoolean ?: false
    m.update_strategy = UpdateStrategy.valueOf(text("strategy") ?: "ALWAYS_UPDATE")
    m.memo = text("memo")?.let { Json.parseToJsonElement(it).jsonObject }
}
private fun SChapter.export() = mapOf(
    "url" to url, "name" to name, "chapterNumber" to chapter_number.takeIf { it.isFinite() }, "date" to date_upload,
    "scanlator" to scanlator, "memo" to memo?.toString(), "thumbnail" to thumbnail
)
private fun JsonObject.chapter() = SChapter.create().also { c ->
    c.url = text("url")!!; c.name = text("name").orEmpty(); c.chapter_number = get("chapterNumber")?.asFloat ?: -1f
    c.date_upload = get("date")?.asLong ?: 0; c.scanlator = text("scanlator")
    c.memo = text("memo")?.let { Json.parseToJsonElement(it).jsonObject }
    c.thumbnail = get("thumbnail")?.let { gson.fromJson(it, SChapter.Thumbnail::class.java) }
}

private fun preferences(src: HttpSource, command: JsonObject): Result {
    if (src !is ConfigurableSource) return Result(emptyList<Any>())
    val screen = PreferenceScreen(Injekt.app)
    src.setupPreferenceScreen(screen)
    val options = screen.flattened()
    val store = Injekt.app.getSharedPreferences("source_" + src.id, 0)
    if (command.has("position")) {
        val pref = options[command["position"].asInt]
        val key = requireNotNull(pref.key)
        val raw = command["value"].asString
        require(pref.isEnabled && pref.isVisible)
        val value: Any = when (pref) {
            is MultiSelectListPreference -> JsonParser.parseString(raw).asJsonArray.map { it.asString }.toSet()
            is TwoStatePreference -> raw.toBooleanStrict()
            is EditTextPreference, is ListPreference -> raw
            else -> throw UnsupportedOperationException()
        }
        require(pref.onPreferenceChangeListener?.onPreferenceChange(pref, value) != false)
        val edit = store.edit()
        when (value) {
            is Set<*> -> edit.putStringSet(key, value.filterIsInstance<String>().toSet())
            is Boolean -> edit.putBoolean(key, value)
            else -> edit.putString(key, raw)
        }
        edit.commit()
        return Result(true)
    }
    val saved = store.getAll()
    return Result(options.map { pref ->
        val list = pref as? ListPreference
        val type = if (pref is SwitchPreference) "SwitchPreferenceCompat" else pref.javaClass.simpleName
        mapOf("type" to type, "props" to mapOf(
            "key" to pref.key, "title" to pref.title?.toString(), "enabled" to pref.isEnabled,
            "visible" to (pref.isVisible && !pref.key.isNullOrBlank()), "defaultValue" to pref.defaultValue,
            "entries" to list?.entries?.map { it.toString() }, "entryValues" to list?.entryValues?.map { it.toString() },
            "currentValue" to saved[pref.key]
        ))
    })
}

private suspend fun execute(sources: Map<String,HttpSource>, command: JsonObject): Result {
    val op = command.text("op")
    if (op == "list") return Result(sources.map { (id,src) ->
        mapOf("id" to id, "name" to src.name, "lang" to src.lang, "homeUrl" to src.baseUrl,
            "latest" to src.supportsLatest, "configurable" to (src is ConfigurableSource))
    })
    val source = sources[command.text("source")] ?: error("Unknown source")
    return when (op) {
        "browse" -> {
            val page = command["page"]?.asInt ?: 1
            val query = command.text("query").orEmpty()
            val data = when {
                query.isNotEmpty() -> source.getSearchManga(page, query, source.getFilterList())
                command["latest"]?.asBoolean == true && source.supportsLatest -> source.getLatestUpdates(page)
                else -> source.getPopularManga(page)
            }
            Result(mapOf("items" to data.mangas.take(500).map { it.export(source) }, "more" to data.hasNextPage))
        }
        "details" -> {
            val book = command.getAsJsonObject("book").book()
            val data = source.getMangaUpdate(book, emptyList(), true, true)
            data.manga?.let { book.copyFrom(it) }
            val chapters = data.chapters.orEmpty().map { chapter ->
                source.prepareNewChapter(chapter, book)
                chapter.export()
            }
            Result(mapOf("book" to book.export(source), "chapters" to chapters))
        }
        "pages" -> Result(source.getPageList(command.getAsJsonObject("chapter").chapter()).map {
            mapOf("index" to it.index, "url" to it.url, "imageUrl" to it.imageUrl)
        })
        "cover", "image" -> {
            val response = if (op == "cover") source.inkrailRequest(command["url"].asString) else {
                val ref = command.getAsJsonObject("page")
                val page = Page(ref["index"].asInt, ref.text("url").orEmpty(), ref.text("imageUrl"))
                if (page.imageUrl.isNullOrBlank()) page.imageUrl = source.getImageUrl(page)
                source.getImage(page)
            }
            response.use {
                if (!it.isSuccessful) throw HttpException(it.code)
                require(it.body.contentLength() <= maxBytes)
                val bytes = it.body.byteStream().readNBytes(maxBytes + 1)
                require(bytes.size in 1..maxBytes)
                Result(it.header("Content-Type").orEmpty().substringBefore(';'), bytes)
            }
        }
        "preferences" -> preferences(source, command)
        else -> error("Unknown operation")
    }
}

fun main(args: Array<String>) {
    // The extension never gets stdout as a logging sink. Frames are binary so
    // a page does not need an intermediate JSON string or base64 representation.
    System.setOut(PrintStream(OutputStream.nullOutputStream()))
    val loader = URLClassLoader(arrayOf(File(args[0]).toURI().toURL()), Source::class.java.classLoader)
    val entry = Class.forName(args[1], true, loader).getDeclaredConstructor().newInstance()
    val compiled = when (entry) {
        is SourceFactory -> entry.createSources()
        is Source -> listOf(entry)
        else -> error("No entry point")
    }
    val sources = compiled.filterIsInstance<HttpSource>().associateBy { it.id.toString() }
    val input = System.`in`.bufferedReader(Charsets.UTF_8)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(4))
    while (true) {
        val line = input.readLine() ?: break
        val msg = JsonParser.parseString(line).asJsonObject
        val id = msg["id"].asInt
        scope.launch {
            try {
                respond(id, withTimeout(55_000L) { execute(sources,msg) }, null)
            } catch (e: Throwable) {
                if (System.getProperty("inkrail.debug") == "true") e.printStackTrace(System.err)
                val reason = when (e) {
                    is HttpException -> "Source returned HTTP " + e.code
                    is java.net.SocketTimeoutException, is TimeoutCancellationException -> "Source timed out."
                    is LinkageError, is UnsupportedOperationException -> "This extension requires an unsupported Android feature."
                    else -> "Extension request failed (" + e.javaClass.simpleName + ")."
                }
                respond(id, null, reason)
            }
        }
    }
    scope.cancel()
    exitProcess(0)
}
