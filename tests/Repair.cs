// Looks at every file with the repair of the Windows program, repairs it and writes down what happened, for tests/repair.mjs
namespace Dm
{
    public static class RepairCompare
    {
        static string Q(string s) { StringBuilder b = new StringBuilder(); foreach (char c in s ?? "") if (c < 32 || c > 126 || c == '\\' || c == '|') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); return b.ToString(); }
        public static string StudyOf(string series) { return series == "1.2.9.2" ? "1.2.9.1" : ""; }
        // One line for each file: flawed, extra, incomplete, then everything in the answer, what the check of the new file says and the SHA-256 of the new file
        public static void Files(string dir, string file)
        {
            string tmp = file + ".new", made = file + ".made"; Tray tray = new Tray(); using (StreamWriter w = new StreamWriter(file, false, new UTF8Encoding(false))) foreach (string p in Directory.GetFiles(dir).OrderBy(delegate(string x) { return x; }, StringComparer.Ordinal))
            {
                string n = Path.GetFileName(p), s = n; int e; using (SafeFileHandle f = Win.OpenRead(p, out e))
                {
                    Head h = new Head(); Kind k = h.Load(f); if (k == Kind.Ok) k = h.CheckEnd(f); s += "|" + k + "|" + (k == Kind.Ok ? Medic.Flawed(h) + " " + Medic.Extra(h, f) + " " + Medic.Incomplete(h) : "");
                    h = new Head(); Fix x = Medic.Look(f, h, "Hund \u00F6\u00DF\u1FB3\\rum\\" + n, !n.EndsWith(".dcm", StringComparison.Ordinal), StudyOf); s += "|" + (int)x.Ill + "|" + x.Problem + "|" + Q(x.Detail) + "|" + Q(x.After) + "|" + Q(x.Why) + "|" + x.Can + " " + x.Part + " " + x.Same + " " + x.Ask;
                    if (x.Can)
                    {
                        string check = "right"; System.IO.File.Delete(made); using (NewFile z = new NewFile(tmp, 0)) { try { z.Hash = new Hash64(); Medic.Write(z, f, x, h, tray); } catch (DmException y) { check = y.Message; } z.Name(made, true); }
                        using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create()) s += "|" + Q(check) + "|" + BitConverter.ToString(sha.ComputeHash(System.IO.File.ReadAllBytes(made))).Replace("-", "");
                    }
                }
                w.Write(s + "\n");
            }
            System.IO.File.Delete(made);
        }
    }
}
