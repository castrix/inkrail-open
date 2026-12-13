import com.googlecode.d2j.DexConstants;
import com.googlecode.d2j.Method;
import com.googlecode.d2j.node.DexClassNode;
import com.googlecode.d2j.node.DexFileNode;
import com.googlecode.d2j.node.insn.MethodStmtNode;
import com.googlecode.d2j.node.insn.TypeStmtNode;
import com.googlecode.d2j.reader.BaseDexFileReader;
import com.googlecode.d2j.reader.MultiDexFileReader;
import com.googlecode.d2j.reader.Op;
import com.googlecode.d2j.visitors.DexFileVisitor;
import java.io.*;
import java.util.*;
import java.util.stream.IntStream;

/**
 * Android optimizers may inline a trivial constructor, so new-instance A is
 * followed by a direct call to B.<init>, with B the superclass. The JVM needs
 * an A.<init> to preserve the allocated type. Restore only that forwarding
 * constructor on a concrete type defined by the same signed APK.
 */
final class DexTypes implements BaseDexFileReader {
    private final BaseDexFileReader original;
    DexTypes(File apk) throws IOException {
        try (var in = new FileInputStream(apk)) { original = MultiDexFileReader.open(in); }
    }
    public int getDexVersion() { return original.getDexVersion(); }
    public List<String> getClassNames() { return original.getClassNames(); }
    public void accept(DexFileVisitor visitor) { accept(visitor, 0); }
    public void accept(DexFileVisitor visitor, int index, int config) { original.accept(visitor, index, config); }

    public void accept(DexFileVisitor visitor, int config) {
        var file = new DexFileNode();
        original.accept(file, config);
        var types = new HashMap<String,DexClassNode>();
        for (var type : file.clzs) types.put(type.className, type);
        var planned = new LinkedHashMap<Method,Method>();
        for (var type : file.clzs) {
            if (type.methods == null) continue;
            for (var method : type.methods) {
                var code = method.codeNode;
                if (code == null) continue;
                var allocated = new HashMap<Integer,DexClassNode>();
                for (int i = 0; i < code.stmts.size(); i++) {
                    var s = code.stmts.get(i);
                    if (s instanceof TypeStmtNode create && s.op == Op.NEW_INSTANCE) {
                        allocated.put(create.a, types.get(create.type));
                    } else if (s instanceof MethodStmtNode call && call.args.length > 0 &&
                            (s.op == Op.INVOKE_DIRECT || s.op == Op.INVOKE_DIRECT_RANGE) &&
                            call.method.getName().equals("<init>")) {
                        var child = allocated.remove(call.args[0]);
                        if (child == null || !call.method.getOwner().equals(child.superClass)) continue;
                        var target = new Method(child.className, "<init>", call.method.getProto());
                        if (child.methods != null && child.methods.stream().anyMatch(m -> m.method.equals(target))) continue;
                        planned.put(target, call.method);
                        code.stmts.set(i, new MethodStmtNode(call.op, call.args, target));
                    }
                }
            }
        }
        planned.forEach((child,parent) -> {
            var method = types.get(child.getOwner()).visitMethod(DexConstants.ACC_CONSTRUCTOR | DexConstants.ACC_PUBLIC, child);
            var code = method.visitCode();
            int size = 1;
            for (String arg : parent.getParameterTypes()) size += (arg.equals("J") || arg.equals("D")) ? 2 : 1;
            code.visitRegister(size);
            code.visitMethodStmt(Op.INVOKE_DIRECT_RANGE, IntStream.range(0,size).toArray(), parent);
            code.visitStmt0R(Op.RETURN_VOID);
            code.visitEnd();
            method.visitEnd();
        });
        file.accept(visitor);
    }
}
