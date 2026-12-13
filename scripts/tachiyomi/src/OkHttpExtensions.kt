package eu.kanade.tachiyomi.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import okhttp3.Call
import okhttp3.Response
import rx.Observable

fun Call.asObservable(): Observable<Response> = Observable.fromCallable { clone().execute() }

fun Call.asObservableSuccess(): Observable<Response> = asObservable().map { reply ->
    if (!reply.isSuccessful) {
        reply.close()
        throw HttpException(reply.code)
    }
    reply
}

suspend fun Call.await(): Response = runInterruptible(Dispatchers.IO) { execute() }
