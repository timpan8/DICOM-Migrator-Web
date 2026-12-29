// Anonymises the files of tests/wash.mjs with the engine of the Windows program and writes down every change, for comparing with wash.js
namespace Dm
{
    public static class WashCompare
    {
        public const string Secret = "00112233445566778899aabbccddeeff";
        static string Q(string s) { StringBuilder b = new StringBuilder(); foreach (char c in s ?? "") if (c < 32 || c > 126 || c == '\\' || c == '|') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); return b.ToString(); }
        static string Sha(byte[] b) { using (System.Security.Cryptography.SHA256 s = System.Security.Cryptography.SHA256.Create()) return BitConverter.ToString(s.ComputeHash(b)).Replace("-", ""); }
        // sets: the choices with commas between. One that begins with + also has corrections of the user first
        public static void Files(string dir, string file, string[] sets)
        {
            using (StreamWriter w = new StreamWriter(file, false, new UTF8Encoding(false))) foreach (string p in Directory.GetFiles(dir).OrderBy(delegate(string x) { return x; }, StringComparer.Ordinal))
            {
                Head h = new Head(); h.Load(p); string n = Path.GetFileName(p); if (h.Kind != Kind.Ok) { w.Write(n + "|" + h.Kind + "\n"); continue; } string tail; int err; using (SafeFileHandle f = Win.OpenRead(p, out err)) tail = Wash.Tail(f, h); w.Write(n + "|tail|" + tail + "\n");
                foreach (string set in sets)
                {
                    StringBuilder s = new StringBuilder(n + "|" + set); List<Rule> l = new List<Rule>(); if (set.StartsWith("+")) { l.Add(Rule.Make(0x00081030, "set", "", "Thorax of Snowball")); l.Add(Rule.Make(0x00081090, "set", "", "Machine 5")); l.Add(Rule.Make(0x00104000, "set", "", "New note")); l.Add(Rule.Make(0x00180031, "set", "", "For Testson")); l.Add(Rule.Make(0x00100020, "prefix", "", "X-")); }
                    try { l.AddRange(Anon.Rules(set.TrimStart('+').Split(','), Secret)); string bad; List<Change> c = Editor.Plan(h, l, out bad); if (bad.Length > 0) throw new DmException(bad); foreach (Change x in c) s.Append("|" + Tags.Show(x.Tag) + (x.Gone ? " gone" : "") + (x.Raw == null ? "" : " " + Sha(x.Raw)) + " " + Q(x.Old) + " > " + Q(x.New)); s.Append("|" + Sha(Editor.Build(h, c))); }
                    catch (DmException e) { s.Append("|error " + Q(e.Message)); } catch (Exception e) { s.Append("|crash " + e.GetType().Name); } w.Write(s.Append("\n").ToString());
                }
            }
        }
        // What the two languages may see in different ways: every byte in the character sets with one byte, every pair in the others, capitals and letters
        public static void Letters(string file)
        {
            using (StreamWriter w = new StreamWriter(file, false, new UTF8Encoding(false)))
            {
                foreach (string cs in new string[] { "ISO_IR 100", "ISO_IR 101", "ISO_IR 109", "ISO_IR 110", "ISO_IR 144", "ISO_IR 127", "ISO_IR 126", "ISO_IR 138", "ISO_IR 148", "ISO_IR 203", "ISO_IR 166", "ISO_IR 13" }) { Encoding e = Tags.Enc(cs); for (int i = 128; i < 256; i++) w.Write(cs + "|" + i.ToString("x2") + "|" + Q(e.GetString(new byte[] { (byte)i })) + "\n"); }
                foreach (string cs in new string[] { "ISO_IR 13", "ISO 2022 IR 149", "GB18030", "ISO 2022 IR 87" }) { Encoding e = Tags.Enc(cs); bool jp = cs.EndsWith("87"); for (int i = jp ? 0x21 : 0x81; i < (jp ? 0x7F : 0xFF); i++) for (int k = jp ? 0x21 : 0x40; k < (jp ? 0x7F : 0xFF); k++) { string s = e.GetString(jp ? new byte[] { 27, 0x24, 0x42, (byte)i, (byte)k, 27, 0x28, 0x42 } : new byte[] { (byte)i, (byte)k }); w.Write(cs + "|" + i.ToString("x2") + k.ToString("x2") + "|" + Q(s) + "|" + BitConverter.ToString(e.GetBytes(s)).Replace("-", "") + "\n"); } }
                for (int i = 0; i < 65536; i++) { char c = (char)i; bool same = string.Equals(c.ToString(), char.ToUpperInvariant(c).ToString(), StringComparison.OrdinalIgnoreCase); w.Write("U|" + i.ToString("x4") + "|" + (char.IsLetterOrDigit(c) ? 1 : 0) + "|" + (same ? (int)char.ToUpperInvariant(c) : i).ToString("x4") + "\n"); }
            }
        }
    }
}
