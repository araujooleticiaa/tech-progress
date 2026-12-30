using System.Collections;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices.JavaScript;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Basic.Reference.Assemblies;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Emit;

namespace CodeRunner;

// Compiles the user's C# with Roslyn and runs it against test cases.
// Called from JavaScript:  Runner.Run(code, specJson) -> resultJson
//
// spec (method):  {"type":"method","method":"RunningSum","cls":"Solution","ret":"value|arg0|both0",
//                  "cases":[{"a":[[1,2,3]]}, {"a":[5],"bad":4}], "ms":3000}
// spec (design):  {"type":"design","cases":[{"ops":["MinStack","push","getMin"],"args":[[],[1],[]]}]}
// result:         {"compile":[{"line":3,"col":5,"id":"CS1002","msg":"; expected"}]}
//              or {"compileMs":120,"cases":[{"got":<json>,"err":"...","line":7,"out":"stdout","ms":2}]}
public static partial class Runner
{
    const string UserFile = "Solution.cs";

    // Prelude compiled next to the user's code: the usual LeetCode usings, the
    // First Bad Version API, and the guard that stops infinite loops / deep recursion.
    const string Prelude = """
global using System;
global using System.Collections.Generic;
global using System.Linq;
global using System.Text;

public class VersionControl
{
    public static int __bad;
    public static int __calls;
    public bool IsBadVersion(int version) { __calls++; __Guard.Tick(); return version >= __bad; }
}

public static class __Guard
{
    static long n; static int depth; static long limit;
    static readonly System.Diagnostics.Stopwatch sw = new System.Diagnostics.Stopwatch();
    public static void Reset(int ms) { n = 0; depth = 0; limit = ms; sw.Restart(); }
    public static void Tick()
    {
        if ((++n & 1023) == 0 && sw.ElapsedMilliseconds > limit)
            throw new TimeoutException("Time Limit Exceeded");
    }
    public static void Enter()
    {
        Tick();
        if (++depth > 1500) throw new InsufficientExecutionStackException("Recursion too deep (stack overflow)");
    }
    public static void Exit() { depth--; }
}
""";

    static List<MetadataReference> refs;
    static readonly CSharpParseOptions parseOpts = new CSharpParseOptions(LanguageVersion.Latest);
    static readonly CSharpCompilationOptions compOpts =
        new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary,
            optimizationLevel: OptimizationLevel.Release,
            concurrentBuild: false,
            nullableContextOptions: NullableContextOptions.Disable);
    static int counter;

    static List<MetadataReference> Refs => refs ??= Net80.References.All.Cast<MetadataReference>().ToList();

    [JSExport]
    public static string Warmup()
    {
        var sw = Stopwatch.StartNew();
        Run("public class Solution { public int F(int[] a) { int s = 0; foreach (var x in a) s += x; return s; } }",
            "{\"type\":\"method\",\"method\":\"F\",\"cases\":[{\"a\":[[1,2,3]]}]}");
        return sw.ElapsedMilliseconds.ToString();
    }

    [JSExport]
    public static string Run(string code, string specJson)
    {
        using var buf = new MemoryStream();
        using (var w = new Utf8JsonWriter(buf))
        {
            w.WriteStartObject();
            try
            {
                var sw = Stopwatch.StartNew();
                var (asm, errors) = Compile(code);
                if (asm == null)
                {
                    w.WriteStartArray("compile");
                    foreach (var e in errors)
                    {
                        w.WriteStartObject();
                        w.WriteNumber("line", e.line); w.WriteNumber("col", e.col);
                        w.WriteString("id", e.id); w.WriteString("msg", e.msg);
                        w.WriteEndObject();
                    }
                    w.WriteEndArray();
                }
                else
                {
                    w.WriteNumber("compileMs", sw.ElapsedMilliseconds);
                    using var doc = JsonDocument.Parse(specJson);
                    RunCases(asm, doc.RootElement, w);
                }
            }
            catch (Exception ex)
            {
                w.WriteString("fatal", ex.GetType().Name + ": " + ex.Message);
            }
            w.WriteEndObject();
        }
        return Encoding.UTF8.GetString(buf.ToArray());
    }

    // ---------------- compile ----------------
    record Diag(int line, int col, string id, string msg);

    static (Assembly, List<Diag>) Compile(string code)
    {
        var userTree = CSharpSyntaxTree.ParseText(code, parseOpts, path: UserFile, encoding: Encoding.UTF8);
        var prelude = CSharpSyntaxTree.ParseText(Prelude, parseOpts, path: "__prelude.cs", encoding: Encoding.UTF8);

        // Guarded copy: same lines (we only insert code on existing lines), so error lines still match.
        SyntaxTree guarded = null;
        try
        {
            var root = new GuardRewriter().Visit(userTree.GetRoot());
            guarded = CSharpSyntaxTree.ParseText(root.ToFullString(), parseOpts, path: UserFile, encoding: Encoding.UTF8);
        }
        catch { }

        if (guarded != null)
        {
            var (asm, errs) = Emit(prelude, guarded);
            if (asm != null) return (asm, errs);
        }
        return Emit(prelude, userTree); // real errors are reported from the user's own text
    }

    static (Assembly, List<Diag>) Emit(SyntaxTree prelude, SyntaxTree user)
    {
        var comp = CSharpCompilation.Create("UserCode" + (++counter), new[] { prelude, user }, Refs, compOpts);
        using var pe = new MemoryStream();
        var res = comp.Emit(pe, options: new EmitOptions(debugInformationFormat: DebugInformationFormat.Embedded));
        if (!res.Success)
        {
            var errs = res.Diagnostics.Where(d => d.Severity == DiagnosticSeverity.Error)
                .OrderBy(d => d.Location.SourceSpan.Start)
                .Take(20)
                .Select(d =>
                {
                    var ls = d.Location.GetLineSpan();
                    bool inUser = d.Location.IsInSource && ls.Path == UserFile;
                    return new Diag(inUser ? ls.StartLinePosition.Line + 1 : 0,
                                    inUser ? ls.StartLinePosition.Character + 1 : 0,
                                    d.Id, d.GetMessage());
                }).ToList();
            return (null, errs);
        }
        return (Assembly.Load(pe.ToArray()), null);
    }

    // ---------------- run ----------------
    static void RunCases(Assembly asm, JsonElement spec, Utf8JsonWriter w)
    {
        string type = spec.TryGetProperty("type", out var te) ? te.GetString() : "method";
        int ms = spec.TryGetProperty("ms", out var me) ? me.GetInt32() : 3000;
        var guard = asm.GetType("__Guard");
        var reset = guard?.GetMethod("Reset");
        var vc = asm.GetType("VersionControl");

        w.WriteStartArray("cases");
        var oldOut = Console.Out;
        foreach (var c in spec.GetProperty("cases").EnumerateArray())
        {
            var outw = new StringWriter();
            var t0 = Stopwatch.StartNew();
            string got = null, err = null; int line = 0;
            try
            {
                Console.SetOut(outw);
                reset?.Invoke(null, new object[] { ms });
                if (c.TryGetProperty("bad", out var bad) && vc != null)
                {
                    vc.GetField("__bad").SetValue(null, bad.GetInt32());
                    vc.GetField("__calls").SetValue(null, 0);
                }
                got = type == "design" ? RunDesign(asm, c) : RunMethod(asm, spec, c);
            }
            catch (Exception ex)
            {
                while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
                (err, line) = Describe(ex);
            }
            finally { Console.SetOut(oldOut); }

            w.WriteStartObject();
            if (got != null) { w.WritePropertyName("got"); w.WriteRawValue(got, skipInputValidation: true); }
            if (err != null) w.WriteString("err", err);
            if (line > 0) w.WriteNumber("line", line);
            var so = outw.ToString();
            if (so.Length > 0) w.WriteString("out", so.Length > 3000 ? so[..3000] + "\n…" : so);
            w.WriteNumber("ms", t0.ElapsedMilliseconds);
            w.WriteEndObject();
            if (err == "Time Limit Exceeded") break; // no point running the rest
        }
        w.WriteEndArray();
    }

    class UserError : Exception { public UserError(string m) : base(m) { } }

    static (string, int) Describe(Exception ex)
    {
        if (ex is UserError) return (ex.Message, 0);
        if (ex is TimeoutException && ex.Message == "Time Limit Exceeded") return ("Time Limit Exceeded", 0);
        int line = 0;
        var m = Regex.Match(ex.StackTrace ?? "", Regex.Escape(UserFile) + @":line (\d+)");
        if (m.Success) line = int.Parse(m.Groups[1].Value);
        return (ex.GetType().Name + ": " + ex.Message, line);
    }

    static Type FindType(Assembly asm, string name) =>
        asm.GetType(name) ?? asm.GetTypes().FirstOrDefault(t => t.Name == name && !t.IsNested)
                          ?? asm.GetTypes().FirstOrDefault(t => t.Name == name);

    static string RunMethod(Assembly asm, JsonElement spec, JsonElement c)
    {
        string cls = spec.TryGetProperty("cls", out var ce) ? ce.GetString() : "Solution";
        string name = spec.GetProperty("method").GetString();
        var t = FindType(asm, cls) ?? throw new UserError($"Class '{cls}' not found. Keep: public class {cls} {{ ... }}");
        var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
        var mi = t.GetMethods(flags).Where(x => x.Name == name).ToArray();
        if (mi.Length == 0) mi = t.GetMethods(flags).Where(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase)).ToArray();
        var args = c.GetProperty("a");
        var m = mi.FirstOrDefault(x => x.GetParameters().Length == args.GetArrayLength())
                ?? throw new UserError($"Method '{name}' with {args.GetArrayLength()} parameter(s) not found in class {cls}.");
        var ps = m.GetParameters();
        var vals = new object[ps.Length];
        int i = 0;
        foreach (var a in args.EnumerateArray()) { vals[i] = Convert(a, ps[i].ParameterType); i++; }
        object inst = m.IsStatic ? null : Activator.CreateInstance(t);
        var res = m.Invoke(inst, vals);

        string ret = spec.TryGetProperty("ret", out var re) ? re.GetString() : "value";
        return ret switch
        {
            "arg0" => ToJson(vals[0]),
            "both0" => ToJson(new object[] { res, vals[0] }),
            _ => ToJson(res)
        };
    }

    static string RunDesign(Assembly asm, JsonElement c)
    {
        var ops = c.GetProperty("ops").EnumerateArray().Select(x => x.GetString()).ToArray();
        var args = c.GetProperty("args").EnumerateArray().ToArray();
        var t = FindType(asm, ops[0]) ?? throw new UserError($"Class '{ops[0]}' not found. Keep: public class {ops[0]} {{ ... }}");
        var ctorArgs = args[0];
        var ctor = t.GetConstructors(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance)
                       .FirstOrDefault(k => k.GetParameters().Length == ctorArgs.GetArrayLength())
                   ?? throw new UserError($"Constructor {ops[0]}() with {ctorArgs.GetArrayLength()} parameter(s) not found.");
        var inst = ctor.Invoke(ConvertAll(ctorArgs, ctor.GetParameters()));
        var results = new List<object> { null };
        var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance;
        for (int k = 1; k < ops.Length; k++)
        {
            var m = t.GetMethods(flags).FirstOrDefault(x => string.Equals(x.Name, ops[k], StringComparison.OrdinalIgnoreCase)
                                                            && x.GetParameters().Length == args[k].GetArrayLength())
                    ?? throw new UserError($"Method '{ops[k]}' with {args[k].GetArrayLength()} parameter(s) not found in {ops[0]}.");
            var r = m.Invoke(inst, ConvertAll(args[k], m.GetParameters()));
            results.Add(m.ReturnType == typeof(void) ? null : r);
        }
        return ToJson(results);
    }

    static object[] ConvertAll(JsonElement arr, ParameterInfo[] ps)
    {
        var v = new object[ps.Length]; int i = 0;
        foreach (var a in arr.EnumerateArray()) { v[i] = Convert(a, ps[i].ParameterType); i++; }
        return v;
    }

    // ---------------- JSON <-> .NET ----------------
    static object Convert(JsonElement e, Type t)
    {
        if (e.ValueKind == JsonValueKind.Null) return null;
        if (t == typeof(int)) return e.GetInt32();
        if (t == typeof(long)) return e.GetInt64();
        if (t == typeof(double)) return e.GetDouble();
        if (t == typeof(float)) return (float)e.GetDouble();
        if (t == typeof(bool)) return e.GetBoolean();
        if (t == typeof(string)) return e.GetString();
        if (t == typeof(char)) return e.GetString()[0];
        if (t == typeof(object)) return e.ToString();
        if (t.IsArray)
        {
            var et = t.GetElementType();
            var arr = Array.CreateInstance(et, e.GetArrayLength());
            int i = 0;
            foreach (var x in e.EnumerateArray()) arr.SetValue(Convert(x, et), i++);
            return arr;
        }
        if (t.IsGenericType)
        {
            var g = t.GetGenericTypeDefinition();
            if (g == typeof(IList<>) || g == typeof(List<>) || g == typeof(IEnumerable<>) || g == typeof(ICollection<>)
                || g == typeof(IReadOnlyList<>) || g == typeof(IReadOnlyCollection<>))
            {
                var et = t.GetGenericArguments()[0];
                var list = (IList)Activator.CreateInstance(typeof(List<>).MakeGenericType(et));
                foreach (var x in e.EnumerateArray()) list.Add(Convert(x, et));
                return list;
            }
        }
        throw new UserError($"Parameter type {t.Name} is not supported by the test runner.");
    }

    static string ToJson(object o)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms)) Write(w, o, 0);
        return Encoding.UTF8.GetString(ms.ToArray());
    }

    static void Write(Utf8JsonWriter w, object o, int depth)
    {
        if (depth > 50) { w.WriteStringValue("…"); return; }
        switch (o)
        {
            case null: w.WriteNullValue(); return;
            case bool b: w.WriteBooleanValue(b); return;
            case string s: w.WriteStringValue(s); return;
            case char ch: w.WriteStringValue(ch.ToString()); return;
            case int i: w.WriteNumberValue(i); return;
            case long l: w.WriteNumberValue(l); return;
            case short sh: w.WriteNumberValue(sh); return;
            case byte by: w.WriteNumberValue(by); return;
            case uint ui: w.WriteNumberValue(ui); return;
            case ulong ul: w.WriteNumberValue(ul); return;
            case decimal de: w.WriteNumberValue(de); return;
            case double d: if (double.IsFinite(d)) w.WriteNumberValue(d); else w.WriteStringValue(d.ToString()); return;
            case float f: if (float.IsFinite(f)) w.WriteNumberValue(f); else w.WriteStringValue(f.ToString()); return;
            case ITuple tu:
                w.WriteStartArray();
                for (int k = 0; k < tu.Length; k++) Write(w, tu[k], depth + 1);
                w.WriteEndArray(); return;
            case IEnumerable en:
                w.WriteStartArray();
                int n = 0;
                foreach (var x in en) { if (++n > 10000) { w.WriteStringValue("…"); break; } Write(w, x, depth + 1); }
                w.WriteEndArray(); return;
            default: w.WriteStringValue(o.ToString()); return;
        }
    }
}

// Adds __Guard.Tick() to every loop and Enter/Exit to every method body, without adding new lines.
class GuardRewriter : CSharpSyntaxRewriter
{
    static StatementSyntax Tick() => SyntaxFactory.ParseStatement("global::__Guard.Tick(); ");

    static BlockSyntax Prepend(StatementSyntax body) =>
        body is BlockSyntax b ? b.WithStatements(b.Statements.Insert(0, Tick()))
                              : SyntaxFactory.Block(Tick(), body);

    static BlockSyntax Wrap(BlockSyntax body)
    {
        var tryStmt = (TryStatementSyntax)SyntaxFactory.ParseStatement("try {} finally { global::__Guard.Exit(); } ");
        tryStmt = tryStmt.WithBlock(body.WithoutTrivia());
        var block = SyntaxFactory.Block(SyntaxFactory.ParseStatement("global::__Guard.Enter(); "), tryStmt);
        return block.WithLeadingTrivia(body.GetLeadingTrivia()).WithTrailingTrivia(body.GetTrailingTrivia());
    }

    static bool IsVoid(TypeSyntax t) => t is PredefinedTypeSyntax p && p.Keyword.IsKind(SyntaxKind.VoidKeyword);
    static bool IsAsync(SyntaxTokenList mods) => mods.Any(m => m.IsKind(SyntaxKind.AsyncKeyword));

    public override SyntaxNode VisitWhileStatement(WhileStatementSyntax n)
    { n = (WhileStatementSyntax)base.VisitWhileStatement(n); return n.WithStatement(Prepend(n.Statement)); }
    public override SyntaxNode VisitDoStatement(DoStatementSyntax n)
    { n = (DoStatementSyntax)base.VisitDoStatement(n); return n.WithStatement(Prepend(n.Statement)); }
    public override SyntaxNode VisitForStatement(ForStatementSyntax n)
    { n = (ForStatementSyntax)base.VisitForStatement(n); return n.WithStatement(Prepend(n.Statement)); }
    public override SyntaxNode VisitForEachStatement(ForEachStatementSyntax n)
    { n = (ForEachStatementSyntax)base.VisitForEachStatement(n); return n.WithStatement(Prepend(n.Statement)); }
    public override SyntaxNode VisitForEachVariableStatement(ForEachVariableStatementSyntax n)
    { n = (ForEachVariableStatementSyntax)base.VisitForEachVariableStatement(n); return n.WithStatement(Prepend(n.Statement)); }

    public override SyntaxNode VisitMethodDeclaration(MethodDeclarationSyntax n)
    {
        n = (MethodDeclarationSyntax)base.VisitMethodDeclaration(n);
        if (IsAsync(n.Modifiers) || n.Body == null && n.ExpressionBody == null) return n;
        if (n.Body != null) return n.WithBody(Wrap(n.Body));
        var semi = n.SemicolonToken;
        return n.WithExpressionBody(null).WithSemicolonToken(default)
                .WithBody(ExprToBlock(n.ExpressionBody, IsVoid(n.ReturnType), semi))
                .WithTrailingTrivia(semi.TrailingTrivia);
    }

    public override SyntaxNode VisitLocalFunctionStatement(LocalFunctionStatementSyntax n)
    {
        n = (LocalFunctionStatementSyntax)base.VisitLocalFunctionStatement(n);
        if (IsAsync(n.Modifiers) || n.Body == null && n.ExpressionBody == null) return n;
        if (n.Body != null) return n.WithBody(Wrap(n.Body));
        var semi = n.SemicolonToken;
        return n.WithExpressionBody(null).WithSemicolonToken(default)
                .WithBody(ExprToBlock(n.ExpressionBody, IsVoid(n.ReturnType), semi))
                .WithTrailingTrivia(semi.TrailingTrivia);
    }

    // "=> expr;"  ->  "{ Enter(); try { return expr; } finally { Exit(); } }" keeping every newline
    static BlockSyntax ExprToBlock(ArrowExpressionClauseSyntax arrow, bool isVoid, SyntaxToken semi)
    {
        var text = arrow.ArrowToken.LeadingTrivia.ToFullString() + "{" + arrow.ArrowToken.TrailingTrivia.ToFullString()
                 + " global::__Guard.Enter(); try { " + (isVoid ? "" : "return ") + arrow.Expression.ToFullString()
                 + semi.LeadingTrivia.ToFullString() + "; } finally { global::__Guard.Exit(); } }";
        return (BlockSyntax)SyntaxFactory.ParseStatement(text);
    }
}
