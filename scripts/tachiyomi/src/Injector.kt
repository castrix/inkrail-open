package uy.kohesive.injekt.api

import com.google.gson.Gson
import eu.kanade.tachiyomi.network.NetworkHelper
import java.lang.reflect.ParameterizedType
import java.lang.reflect.Type
import kotlinx.serialization.json.Json

abstract class FullTypeReference<T> {
    val type: Type get() = (javaClass.genericSuperclass as ParameterizedType).actualTypeArguments[0]
}

interface InjektFactory { fun getInstance(type: Type): Any }

class InjektScope : InjektFactory {
    val app = android.app.Application()
    val network by lazy { NetworkHelper() }
    val json = Json { ignoreUnknownKeys = true; isLenient = true; coerceInputValues = true }
    val gson = Gson()

    override fun getInstance(type: Type): Any = when (val name = type.typeName) {
        "android.app.Application", "android.content.Context" -> app
        "eu.kanade.tachiyomi.network.NetworkHelper" -> network
        "kotlinx.serialization.json.Json" -> json
        "com.google.gson.Gson" -> gson
        "okhttp3.OkHttpClient" -> network.client
        "android.content.SharedPreferences" -> app.getSharedPreferences("default", 0)
        else -> throw UnsupportedOperationException("Unsupported dependency: $name")
    }
}
