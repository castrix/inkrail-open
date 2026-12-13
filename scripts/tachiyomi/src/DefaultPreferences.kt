package android.preference

import android.content.Context

object PreferenceManager {
    @JvmStatic fun getDefaultSharedPreferences(context: Context) = context.getSharedPreferences("default", 0)
}
