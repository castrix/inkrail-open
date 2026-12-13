import com.android.apksig.ApkVerifier;
import com.googlecode.d2j.dex.Dex2jar;
import net.dongliu.apk.parser.ApkFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.jar.JarFile;
import java.util.zip.ZipFile;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;

/** Only the install process parses archives. It never loads extension classes. */
public final class PackageTool {
    private static String digest(java.security.cert.Certificate certificate) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded()));
    }

    private static void checkArchive(File file, boolean apk) throws Exception {
        try (var zip = new ZipFile(file)) {
            var names = new HashSet<String>();
            var entries = zip.entries();
            long size = 0;
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName();
                if (!names.add(name) || name.startsWith("/") || name.contains("../") || name.contains("\\") ||
                    name.contains(":") || entry.getSize() < 0 || entry.getSize() > 96L * 1024 * 1024 ||
                    (size += entry.getSize()) > 96L * 1024 * 1024 || names.size() > 30000)
                    throw new SecurityException("Invalid package contents");
            }
            if (!names.contains("AndroidManifest.xml") || (apk && !names.contains("classes.dex")))
                throw new SecurityException("Package is missing code or metadata");
        }
    }

    private static String factory(InputStream manifest, String pkg, String version) throws Exception {
        var factory = DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
        var root = factory.newDocumentBuilder().parse(manifest).getDocumentElement();
        if (!pkg.equals(root.getAttribute("package")) || !version.equals(root.getAttribute("android:versionName")))
            throw new SecurityException("Extension identity mismatch");
        var nodes = root.getElementsByTagName("meta-data");
        for (int i = 0; i < nodes.getLength(); i++) {
            var node = (Element)nodes.item(i);
            if (!"tachiyomi.extension.class".equals(node.getAttribute("android:name"))) continue;
            String value = node.getAttribute("android:value");
            if (value.startsWith(".")) value = pkg + value;
            if (!value.matches("[a-zA-Z_$][a-zA-Z0-9_$]*(?:[.][a-zA-Z_$][a-zA-Z0-9_$]*)*") || value.length() > 512)
                throw new SecurityException("Invalid entry point");
            return value;
        }
        throw new SecurityException("Missing entry point");
    }

    private static String verifyJar(File file, String key, String pkg, String version) throws Exception {
        try (var jar = new JarFile(file, true)) {
            if (jar.getManifest() == null || jar.getManifest().getMainAttributes().getValue("Class-Path") != null)
                throw new SecurityException("Unexpected class path");
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                if (entry.isDirectory()) continue;
                // Consuming the full entry makes Java verify its signed digest.
                try (var in = jar.getInputStream(entry)) { in.transferTo(OutputStream.nullOutputStream()); }
                if (entry.getName().matches("(?i)META-INF/(MANIFEST[.]MF|[^/]+[.](SF|RSA|DSA|EC))")) continue;
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1 ||
                    !key.equals(digest(signers[0].getSignerCertPath().getCertificates().get(0))))
                    throw new SecurityException("Wrong or missing publisher signature");
            }
            String entry = factory(jar.getInputStream(jar.getJarEntry("AndroidManifest.xml")), pkg, version);
            if (jar.getJarEntry(entry.replace('.', '/') + ".class") == null) throw new SecurityException("Missing source class");
            return entry;
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 4 || args.length > 5) throw new IllegalArgumentException("Expected file, key, package and version");
        var file = new File(args[0]);
        boolean apk = args[0].endsWith(".apk");
        checkArchive(file, apk);
        if (!apk) {
            System.out.println(args[1] + " " + verifyJar(file, args[1], args[2], args[3]));
            return;
        }
        var signed = new ApkVerifier.Builder(file).build().verify();
        if (!signed.isVerified() || signed.getSignerCertificates().size() != 1)
            throw new SecurityException("APK signature rejected");
        var key = digest(signed.getSignerCertificates().get(0));
        if (!key.equals(args[1]) && !(args.length == 4 && args[1].equals("inspect")))
            throw new SecurityException("Wrong APK signer");
        String entry;
        try (var archive = new ApkFile(file)) {
            var xml = archive.getManifestXml().getBytes(StandardCharsets.UTF_8);
            entry = factory(new ByteArrayInputStream(xml), args[2], args[3]);
        }
        if (args.length == 5) {
            var output = new File(args[4]);
            Dex2jar.from(new DexTypes(file)).dontSanitizeNames(true).skipDebug(true).computeFrames(true).to(output.toPath());
            // Source bundles use classloader resources for translations and selectors.
            try (var archive = new ZipFile(file);
                 var target = java.nio.file.FileSystems.newFileSystem(output.toPath())) {
                var entries = archive.entries();
                while (entries.hasMoreElements()) {
                    var asset = entries.nextElement();
                    var name = asset.getName();
                    if (asset.isDirectory() || !name.startsWith("assets/") || name.endsWith(".class")) continue;
                    var to = target.getPath("/" + name).normalize();
                    if (!to.startsWith("/assets")) throw new SecurityException("Invalid asset path");
                    java.nio.file.Files.createDirectories(to.getParent());
                    try (var in = archive.getInputStream(asset)) { java.nio.file.Files.copy(in, to); }
                }
            }
            try (var result = new JarFile(output)) {
                if (result.getJarEntry(entry.replace('.', '/') + ".class") == null)
                    throw new SecurityException("Could not convert source factory");
            }
        }
        System.out.println(key + " " + entry);
    }
}
