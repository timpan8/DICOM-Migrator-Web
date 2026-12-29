// Runs the engine of the Windows program and writes down everything it finds, for tests/run.mjs
namespace Dm
{
    public static class Compare
    {
        static string Q(string s) { StringBuilder b = new StringBuilder(); foreach (char c in s ?? "") if (c < 32 || c > 126 || c == '\\') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); return b.ToString(); }
        public static readonly string[][] Edits = { new string[] { "00080080", "set", "", "New \u00D6 name" }, new string[] { "00100020", "prefix", "", "X-" }, new string[] { "00102297", "set", "", "Owner 1" }, new string[] { "00100010", "replace", "e", "EE" }, new string[] { "00081030", "empty", "", "" } };
        public static void Files(string dir, string file, bool plain)
        {
            System.Reflection.MethodInfo whole = typeof(Scanner).GetMethod("FullCheck", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance); Scanner sc = new Scanner(dir, dir, true, null); byte[] big = new byte[1 << 20];
            using (StreamWriter w = new StreamWriter(file, false, new UTF8Encoding(false))) foreach (string p in Directory.GetFiles(dir).OrderBy(delegate(string x) { return x; }, StringComparer.Ordinal))
            {
                Head h = new Head(); string s; try { h.Load(p); s = h.Kind + "|" + Q(h.Why) + "|" + Q(h.Ts) + "|" + h.HasMeta + "|" + h.Count; } catch (Exception e) { w.Write(Path.GetFileName(p) + "|crash " + e.GetType().Name + "\n"); continue; }
                for (int i = 0; i < h.Count; i++) { string v; try { v = Q(h.At(i)); } catch (Exception e) { v = "crash " + e.GetType().Name; } s += "|" + Tags.Show(h.E[i].Tag) + h.VrOf(i) + "=" + v; }
                if (h.Kind == Kind.Ok) { List<Rule> l = new List<Rule>(); foreach (string[] e in Edits) l.Add(Rule.Make(Convert.ToUInt32(e[0], 16), e[1], e[2], plain ? e[3].Replace('\u00D6', 'O') : e[3])); try { string bad; List<Change> c = Editor.Plan(h, l, out bad); if (bad.Length > 0) throw new DmException(bad); byte[] a = Editor.Build(h, c), all = h.Deflated ? h.B.Take(h.N).ToArray() : File.ReadAllBytes(p); int at = Editor.BodyStart(h); using (System.Security.Cryptography.SHA256 sha = System.Security.Cryptography.SHA256.Create()) s += "|new=" + BitConverter.ToString(sha.ComputeHash(a.Concat(all.Skip(at)).ToArray())).Replace("-", ""); } catch (DmException e) { s += "|error=" + Q(e.Message); } }
                if (h.Kind == Kind.Ok) { int e; if (!h.HasMeta) s += "|meta=" + BitConverter.ToString(Editor.MetaHeader(h)).Replace("-", ""); using (Microsoft.Win32.SafeHandles.SafeFileHandle f = Win.OpenRead(p, out e)) { object[] o = { h.Kind, h.Why, h, f, big }; whole.Invoke(sc, o); s += "|full=" + o[0] + ":" + o[1]; h.CheckEnd(f); s += "|end=" + h.Kind + ":" + h.Why; } }
                w.Write(Path.GetFileName(p) + "|" + s + "\n");
            }
        }
        public static void Texts(string file, string[] names, System.Collections.Hashtable known)
        {
            using (StreamWriter w = new StreamWriter(file, false, new UTF8Encoding(false)))
            {
                List<NameRow> r = new List<NameRow>(); foreach (string n in names) { NameRow x = new NameRow(); x.Name = n; r.Add(x); } Names.Suggest(r, known); foreach (NameRow x in r) w.Write("name|" + Q(x.Name) + "|" + Q(x.Clinic) + "|" + x.How + "|" + x.Why + "|" + x.Sure + "\n"); foreach (string n in names.Take(100)) w.Write("safe|" + Q(SortJob.Safe(n)) + "\n");
                foreach (string v in new string[] { "20190314", "20190230", "2019-03-14", "20200229", "19000229", "", "123456789012345678", "a\\b" }) foreach (uint t in new uint[] { 0x00080020, 0x00080050, 0x00100020, 0x00101010 }) w.Write("check|" + Q(Tags.Check(t, Tags.Vr(t), v)) + "\n"); foreach (uint t in Tags.Known) w.Write("lock|" + Tags.Show(t) + "|" + Tags.Locked(t, Tags.Vr(t)) + "\n");
            }
        }
        public static string Scan(string dir, string home, Dictionary<string, string> clinic)
        {
            Directory.CreateDirectory(home); Scanner s = new Scanner(dir, home, false, null); s.Start(); if (!s.Join(120000)) throw new Exception("The scan did not finish"); if (s.Error.Length > 0) throw new Exception(s.Error); Catalog c = s.Result; foreach (string what in new string[] { "studies", "names", "problems" }) foreach (string f in new string[] { "csv", "json" }) { ListJob j = new ListJob(c, null, what, home + "\\" + what + "." + f, f, clinic); j.Start(); j.Join(60000); if (j.Error.Length > 0) throw new Exception(j.Error); }
            SortJob o = new SortJob(c.Where("").Concat(c.Where("clash")).ToList(), new string[] { "Clinic", "Patient ID", "Study date" }, home + "\\sorted", false, clinic); o.Start(); o.Join(120000);
            foreach (string[] l in new string[][] { new string[] { "more", "0010,2297", "Patient", "Year and month", "0008,0060" }, new string[] { "desc", "Study description", "Accession number", "0018,0015", "Series" } }) { SortJob m = new SortJob(c.Where("").Concat(c.Where("clash")).ToList(), new SortPlan(l.Skip(1).ToArray(), "keep") { Clinic = clinic, Tidy = true }, home + "\\sorted-" + l[0], false); m.Start(); m.Join(120000); }
            EditJob e = new EditJob(c.Where(""), new List<Rule>(), clinic, dir, home + "\\copies", false, true, null); e.Start(); e.Join(60000);
            foreach (string how in new string[] { "meta", "ext", "zip" }) { Job f = how == "zip" ? (Job)new FixJob(how, c.Where(how), dir, home + "\\fix-" + how, false) : new RepairJob(c, null, c.Where(how), home + "\\fix-" + how, false, ""); f.Start(); f.Join(60000); string x; List<string> l = new List<string>(); while (f.Log.TryDequeue(out x)) l.Add(x); File.WriteAllLines(home + "\\fix-" + how + ".txt", l.ToArray()); }
            foreach (string per in new string[] { "file", "study", "patient" }) { ExportJob x = new ExportJob(dir, c.Where(""), new uint[] { 0x00100010, 0x00102201, 0x00080060 }, home + "\\tags-" + per + ".csv", "csv", per); x.Start(); x.Join(60000); if (x.Error.Length > 0) throw new Exception(x.Error); }
            return "{\"clash\":" + c.Clashes + ",\"changed\":" + e.Changed + ",\"images\":" + c.Images + ",\"studies\":" + c.Studies + ",\"patients\":" + c.Patients + ",\"broken\":" + c.Broken + ",\"dups\":" + c.Dups + ",\"noMeta\":" + c.NoMeta + ",\"noExt\":" + c.NoExt + ",\"zips\":" + c.Zips + ",\"others\":" + c.Others + ",\"size\":" + c.Size + "}";
        }
    }
}
