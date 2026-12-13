package android.app

import android.content.Context
import android.content.Intent
import android.os.Bundle

open class Application : Context()
open class Activity : Context() {
    val intent = Intent()
    protected open fun onCreate(bundle: Bundle?) {}
    fun finish() {}
}
