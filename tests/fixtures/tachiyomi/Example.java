package fixture;

import eu.kanade.tachiyomi.source.ConfigurableSource;
import eu.kanade.tachiyomi.source.model.*;
import eu.kanade.tachiyomi.source.online.ParsedHttpSource;
import eu.kanade.tachiyomi.network.RequestsKt;
import androidx.preference.*;
import java.util.List;
import okhttp3.CacheControl;
import okhttp3.Request;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;

/** Signed test extension. All of its requests go to the test's HTTP fixture. */
public final class Example extends ParsedHttpSource implements ConfigurableSource {
    @Override public long getId() { return 867530909876543210L; }
    @Override public String getName() { return "Fixture"; }
    @Override public String getBaseUrl() { return "http://127.0.0.1:PORT"; }
    @Override public String getLang() { return "en"; }
    @Override protected Request searchMangaRequest(int page, String query, FilterList filters) {
        return RequestsKt.GET(getBaseUrl() + "/search?q=" + query, getHeaders(), new CacheControl.Builder().build());
    }
    @Override protected String popularMangaSelector() { return ".title"; }
    @Override protected String popularMangaNextPageSelector() { return ".next"; }
    @Override protected SManga popularMangaFromElement(Element element) {
        var title = SManga.Companion.create();
        title.setUrl(element.attr("href"));
        title.setTitle(element.text());
        title.setThumbnail_url(element.selectFirst("img").absUrl("src"));
        return title;
    }
    @Override protected SManga mangaDetailsParse(Document doc) {
        var title = SManga.Companion.create();
        title.setDescription(doc.selectFirst("p").text());
        return title;
    }
    @Override protected String chapterListSelector() { return ".chapter"; }
    @Override protected SChapter chapterFromElement(Element element) {
        var chapter = SChapter.Companion.create();
        chapter.setName(element.text());
        chapter.setUrl(element.attr("href"));
        return chapter;
    }
    @Override public void prepareNewChapter(SChapter chapter, SManga manga) {
        chapter.setName(manga.getTitle() + " - " + chapter.getName());
    }
    @Override protected List<Page> pageListParse(Document doc) {
        return List.of(new Page(0, doc.selectFirst("a").attr("href"), null, null));
    }
    @Override protected String imageUrlParse(Document doc) { return doc.selectFirst("img").absUrl("src"); }
    @Override public void setupPreferenceScreen(PreferenceScreen screen) {
        var option = new SwitchPreferenceCompat(screen.getContext());
        option.setKey("color");
        option.setTitle("Color");
        option.setDefaultValue(false);
        screen.addPreference(option);
    }
}
