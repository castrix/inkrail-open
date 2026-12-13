package eu.kanade.tachiyomi.source.model

import android.net.Uri
import kotlinx.serialization.json.JsonObject

/** Values passed between the extension and Inkrail. URLs stay opaque to the host. */
interface SManga {
    var url: String
    var title: String
    var artist: String?
    var author: String?
    var description: String?
    var genre: String?
    var status: Int
    var thumbnail_url: String?
    var initialized: Boolean
    var update_strategy: UpdateStrategy
    var memo: JsonObject?

    fun copyFrom(other: SManga) {
        if (other.url.isNotEmpty()) url = other.url
        if (other.title.isNotEmpty()) title = other.title
        artist = other.artist ?: artist
        author = other.author ?: author
        description = other.description ?: description
        genre = other.genre ?: genre
        thumbnail_url = other.thumbnail_url ?: thumbnail_url
        status = other.status
        initialized = other.initialized
        update_strategy = other.update_strategy
        memo = other.memo ?: memo
    }

    companion object {
        const val UNKNOWN = 0
        const val ONGOING = 1
        const val COMPLETED = 2
        const val LICENSED = 3
        const val PUBLISHING_FINISHED = 4
        const val CANCELLED = 5
        const val ON_HIATUS = 6
        fun create(): SManga = Title()
    }
}

class Title : SManga {
    override var url = ""
    override var title = ""
    override var artist: String? = null
    override var author: String? = null
    override var description: String? = null
    override var genre: String? = null
    override var status = 0
    override var thumbnail_url: String? = null
    override var initialized = false
    override var update_strategy = UpdateStrategy.ALWAYS_UPDATE
    override var memo: JsonObject? = null
}

enum class UpdateStrategy { ALWAYS_UPDATE, ONLY_FETCH_ONCE }

interface SChapter {
    var url: String
    var name: String
    var chapter_number: Float
    var date_upload: Long
    var scanlator: String?
    var memo: JsonObject?
    var thumbnail: Thumbnail?

    data class Thumbnail(val url: String, val aspectRatio: Double)
    companion object { fun create(): SChapter = Chapter() }
}

class Chapter : SChapter {
    override var url = ""
    override var name = ""
    override var chapter_number = -1f
    override var date_upload = 0L
    override var scanlator: String? = null
    override var memo: JsonObject? = null
    override var thumbnail: SChapter.Thumbnail? = null
}

data class SMangaUpdate(val manga: SManga?, val chapters: List<SChapter>?)
data class MangasPage(val mangas: List<SManga>, val hasNextPage: Boolean)
open class Page(val index: Int, val url: String = "", var imageUrl: String? = null, var uri: Uri? = null)

open class Filter<T>(val name: String, var state: T) {
    open class Header(name: String) : Filter<Int>(name, 0)
    open class Separator(name: String = "") : Filter<Int>(name, 0)
    open class Text(name: String, state: String = "") : Filter<String>(name, state)
    open class CheckBox(name: String, state: Boolean = false) : Filter<Boolean>(name, state)
    open class Select<V>(name: String, val values: Array<V>, state: Int = 0) : Filter<Int>(name, state)
    open class Group<V>(name: String, state: List<V>) : Filter<List<V>>(name, state)
    open class Sort(name: String, val values: Array<String>, state: Selection? = null) : Filter<Sort.Selection?>(name, state) {
        data class Selection(val index: Int, val ascending: Boolean)
    }
    open class TriState(name: String, state: Int = 0) : Filter<Int>(name, state) {
        fun isIgnored() = state == STATE_IGNORE
        fun isIncluded() = state == STATE_INCLUDE
        fun isExcluded() = state == STATE_EXCLUDE
        companion object {
            const val STATE_IGNORE = 0
            const val STATE_INCLUDE = 1
            const val STATE_EXCLUDE = 2
        }
    }
}
class FilterList(values: List<Filter<*>>) : ArrayList<Filter<*>>(values) {
    constructor(vararg items: Filter<*>) : this(items.toList())
}
