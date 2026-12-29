// Decodes images with the engine of the Windows program and writes down what they look like, for tests/pixels.mjs
namespace Dm
{
    public static class PixelCompare
    {
        static string Q(string s) { StringBuilder b = new StringBuilder(); foreach (char c in s ?? "") if (c < 32 || c > 126 || c == '\\') b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c); return b.ToString(); }
        static string Sum(Pic p) { int n = p.Stride * p.H; byte[] d = new byte[n]; Buffer.BlockCopy(p.D, 0, d, 0, n); if (p.Rgb) for (int i = 0; i < n; i += 3) { byte t = d[i]; d[i] = d[i + 2]; d[i + 2] = t; } using (System.Security.Cryptography.SHA256 s = System.Security.Cryptography.SHA256.Create()) return BitConverter.ToString(s.ComputeHash(d)).Replace("-", ""); }
        // One line per file with frames, speed and names, then one per frame (the first three and the last) and size: width, height, grey or rgb and a checksum of the points, or what is wrong
        public static void Files(string dir, string file, int[] sizes)
        {
            Bench b = new Bench(); Frame work = new Frame(); using (StreamWriter w = new StreamWriter(file, false, new UTF8Encoding(false))) foreach (string p in Directory.GetFiles(dir).OrderBy(delegate(string x) { return x; }, StringComparer.Ordinal))
            {
                string name = Path.GetFileName(p); int e; using (SafeFileHandle f = Win.OpenRead(p, out e))
                {
                    Head h = b.H; Pixels x; double tall; int nw, nh;
                    try { if (h.Load(f) != Kind.Ok) { w.Write(name + "|" + Q(h.Why) + "\n"); continue; } if (!Pixels.Has(h)) { w.Write(name + "|no image\n"); continue; } if (h.CheckEnd(f) != Kind.Ok) { w.Write(name + "|" + Q(h.Why) + "\n"); continue; } try { x = new Pixels(h, h.Deflated ? null : f, work); tall = x.Tall(); } catch (IndexOutOfRangeException) { throw Unreadable.Bad("it cannot be understood"); } }
                    catch (Unreadable u) { w.Write(name + "|" + Q(u.Message) + "\n"); continue; } catch (Exception u) { w.Write(name + "|crash " + u.GetType().Name + "\n"); continue; }
                    w.Write(name + "|" + x.Frames + "|" + (long)Math.Round(x.Rate() * 1e6)); foreach (string l in new string[] { "tree", "patient", "one" }) foreach (bool ids in new bool[] { false, true }) w.Write("|" + Q(ConvertJob.Place(h, "Mapp 1\\" + name, l, ids).Replace('\\', '/'))); w.Write("\n");
                    foreach (int i in new int[] { 0, 1, 2, x.Frames - 1 }.Distinct().Where(delegate(int k) { return k < x.Frames; }))
                    {
                        string s = name + "|" + i + "|"; try { x.Show(i, b.A); foreach (int max in sizes) { Scale.Size(x.W, x.H, tall, max, out nw, out nh); Pic o = Scale.To(b.A, nw, nh, b.B); w.Write(s + max + "|" + o.W + "|" + o.H + "|" + (o.Rgb ? "rgb" : "grey") + "|" + Sum(o) + "\n"); } }
                        catch (Unreadable u) { w.Write(s + Q(u.Message) + "\n"); if (i == 0) break; } catch (Exception u) { w.Write(s + "crash " + u.GetType().Name + "\n"); break; }
                    }
                }
            }
        }
    }
}
