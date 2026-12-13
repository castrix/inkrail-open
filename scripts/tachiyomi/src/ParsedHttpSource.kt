package eu.kanade.tachiyomi.source.online

import eu.kanade.tachiyomi.source.model.*
import eu.kanade.tachiyomi.util.asJsoup
import okhttp3.Response
import org.jsoup.nodes.Document
import org.jsoup.nodes.Element

/** Adapter for older HTML sources which supply selectors and element parsers. */
abstract class ParsedHttpSource : HttpSource() {
    private fun listing(response: Response, rows: String, next: String?, fromRow: (Element) -> SManga): MangasPage {
        val document = response.asJsoup()
        val titles = document.select(rows).map(fromRow)
        val more = !next.isNullOrBlank() && document.selectFirst(next) != null
        return MangasPage(titles, more)
    }

    protected abstract fun popularMangaSelector(): String
    protected abstract fun popularMangaFromElement(element: Element): SManga
    protected open fun popularMangaNextPageSelector(): String? = null
    override fun popularMangaParse(response: Response) =
        listing(response, popularMangaSelector(), popularMangaNextPageSelector(), ::popularMangaFromElement)

    protected open fun searchMangaSelector() = popularMangaSelector()
    protected open fun searchMangaFromElement(element: Element) = popularMangaFromElement(element)
    protected open fun searchMangaNextPageSelector() = popularMangaNextPageSelector()
    override fun searchMangaParse(response: Response) =
        listing(response, searchMangaSelector(), searchMangaNextPageSelector(), ::searchMangaFromElement)

    protected open fun latestUpdatesSelector() = popularMangaSelector()
    protected open fun latestUpdatesFromElement(element: Element) = popularMangaFromElement(element)
    protected open fun latestUpdatesNextPageSelector() = popularMangaNextPageSelector()
    override fun latestUpdatesParse(response: Response) =
        listing(response, latestUpdatesSelector(), latestUpdatesNextPageSelector(), ::latestUpdatesFromElement)

    protected abstract fun mangaDetailsParse(document: Document): SManga
    protected abstract fun chapterListSelector(): String
    protected abstract fun chapterFromElement(element: Element): SChapter
    protected abstract fun pageListParse(document: Document): List<Page>
    protected open fun imageUrlParse(document: Document): String = throw UnsupportedOperationException()

    override fun mangaDetailsParse(response: Response) = mangaDetailsParse(response.asJsoup())
    override fun chapterListParse(response: Response) =
        response.asJsoup().select(chapterListSelector()).map(::chapterFromElement)
    override fun pageListParse(response: Response) = pageListParse(response.asJsoup())
    override fun imageUrlParse(response: Response) = imageUrlParse(response.asJsoup())
}
