package android.content

import android.net.Uri
import com.google.gson.Gson
import com.google.gson.JsonObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

open class Context {
    val packageName get() = "inkrail.extensions"
    val applicationContext get(): Context = this
    val cacheDir get() = File(root, "cache").apply { mkdirs() }
    val filesDir get() = File(root, "files").apply { mkdirs() }
    val resources get() = android.content.res.Resources.getSystem()
    fun getSharedPreferences(name: String, mode: Int): SharedPreferences = preferences.computeIfAbsent(name) {
        val filename = java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray()))
        Preferences(File(root, "preferences/$filename.json"))
    }
    fun startActivity(intent: Intent): Unit = throw ActivityNotFoundException()
    companion object {
        const val MODE_PRIVATE = 0
        val root = File(System.getProperty("inkrail.data", ".")).canonicalFile
        private val preferences = ConcurrentHashMap<String, Preferences>()
    }
}
class ActivityNotFoundException : RuntimeException("Interactive Android activities are unavailable")
class Intent {
    var data: Uri? = null
    fun putExtra(key: String, value: String) = this
    fun setAction(action: String) = this
}
interface SharedPreferences {
    fun contains(key: String): Boolean
    fun getString(key: String, fallback: String?): String?
    fun getStringSet(key: String, fallback: Set<String>?): Set<String>?
    fun getBoolean(key: String, fallback: Boolean): Boolean
    fun getInt(key: String, fallback: Int): Int
    fun getLong(key: String, fallback: Long): Long
    fun getFloat(key: String, fallback: Float): Float
    fun getAll(): Map<String, *>
    fun edit(): Editor
    interface Editor {
        fun putBoolean(key: String, value: Boolean): Editor
        fun putString(key: String, value: String?): Editor
        fun putStringSet(key: String, value: Set<String>?): Editor
        fun putInt(key: String, value: Int): Editor
        fun putLong(key: String, value: Long): Editor
        fun putFloat(key: String, value: Float): Editor
        fun remove(key: String): Editor
        fun clear(): Editor
        fun apply()
        fun commit(): Boolean
    }
}

private class Preferences(private val file: File) : SharedPreferences {
    private val gson = Gson()
    @Volatile private var values = if (file.exists()) gson.fromJson(file.readText(), JsonObject::class.java) else JsonObject()
    override fun contains(key: String) = values.has(key)
    override fun getString(key: String, fallback: String?) = values[key]?.asString ?: fallback
    override fun getStringSet(key: String, fallback: Set<String>?) = values[key]?.asJsonArray?.map { it.asString }?.toSet() ?: fallback
    override fun getBoolean(key: String, fallback: Boolean) = values[key]?.asBoolean ?: fallback
    override fun getInt(key: String, fallback: Int) = values[key]?.asInt ?: fallback
    override fun getLong(key: String, fallback: Long) = values[key]?.asLong ?: fallback
    override fun getFloat(key: String, fallback: Float) = values[key]?.asFloat ?: fallback
    override fun getAll(): Map<String, *> = values.entrySet().associate { it.key to gson.fromJson(it.value, Any::class.java) }
    override fun edit(): SharedPreferences.Editor = Editor()

    private inner class Editor : SharedPreferences.Editor {
        val edits = mutableMapOf<String,Any?>()
        var reset = false
        override fun putString(key: String, value: String?) = apply { edits[key] = value }
        override fun putStringSet(key: String, value: Set<String>?) = apply { edits[key] = value }
        override fun putBoolean(key: String, value: Boolean) = apply { edits[key] = value }
        override fun putInt(key: String, value: Int) = apply { edits[key] = value }
        override fun putLong(key: String, value: Long) = apply { edits[key] = value }
        override fun putFloat(key: String, value: Float) = apply { edits[key] = value }
        override fun remove(key: String) = apply { edits[key] = null }
        override fun clear() = apply { reset = true }
        override fun apply() { commit() }
        override fun commit(): Boolean = synchronized(this@Preferences) {
            val next = if (reset) JsonObject() else values.deepCopy()
            for ((key,value) in edits) {
                if (value == null) next.remove(key) else next.add(key, gson.toJsonTree(value))
            }
            file.parentFile.mkdirs()
            val temp = Files.createTempFile(file.parentFile.toPath(), "settings-", ".tmp")
            try {
                Files.writeString(temp, gson.toJson(next))
                Files.move(temp, file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } finally { Files.deleteIfExists(temp) }
            values = next
            true
        }
    }
}
