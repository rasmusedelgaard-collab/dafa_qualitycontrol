using System.Globalization;
using System.IO.Compression;
using System.Text;

namespace Dafa.Quality.Infrastructure.Seed;

/// <summary>Small generated files for the demo documents: a text PDF with a page per line group and a plain PNG.</summary>
public static class DemoFiles
{
    /// <summary>A valid PDF with one page per entry of <paramref name="pages"/> (Helvetica text, A4).</summary>
    public static byte[] Pdf(string heading, IReadOnlyList<string[]> pages)
    {
        static string Escape(string s) => s.Replace("\\", "\\\\").Replace("(", "\\(").Replace(")", "\\)").Replace("°", "deg").Replace("±", "+/-").Replace("–", "-");
        var objects = new List<string>();
        var count = pages.Count;
        // 1 catalog, 2 pages, 3 font, then a page and a content stream per page.
        objects.Add("<< /Type /Catalog /Pages 2 0 R >>");
        var kids = string.Join(" ", Enumerable.Range(0, count).Select(i => (4 + i * 2).ToString(CultureInfo.InvariantCulture) + " 0 R"));
        objects.Add($"<< /Type /Pages /Kids [{kids}] /Count {count} >>");
        objects.Add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
        for (var i = 0; i < count; i++)
        {
            var text = new StringBuilder();
            text.Append("BT /F1 18 Tf 56 780 Td (").Append(Escape(heading)).Append(") Tj ET\n");
            text.Append("BT /F1 10 Tf 56 760 Td (").Append(Escape($"Page {i + 1} of {count}")).Append(") Tj ET\n");
            var y = 720;
            foreach (var line in pages[i])
            {
                text.Append("BT /F1 12 Tf 56 ").Append(y.ToString(CultureInfo.InvariantCulture)).Append(" Td (").Append(Escape(line)).Append(") Tj ET\n");
                y -= 22;
            }
            text.Append("0.85 0.88 0.92 rg 56 380 480 200 re f\n");
            var stream = text.ToString();
            objects.Add($"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {5 + i * 2} 0 R >>");
            objects.Add($"<< /Length {Encoding.Latin1.GetByteCount(stream)} >>\nstream\n{stream}endstream");
        }
        var pdf = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Count; i++)
        {
            offsets.Add(Encoding.Latin1.GetByteCount(pdf.ToString()));
            pdf.Append(i + 1).Append(" 0 obj\n").Append(objects[i]).Append("\nendobj\n");
        }
        var xref = Encoding.Latin1.GetByteCount(pdf.ToString());
        pdf.Append("xref\n0 ").Append(objects.Count + 1).Append('\n').Append("0000000000 65535 f \n");
        foreach (var o in offsets)
        {
            pdf.Append(o.ToString("D10", CultureInfo.InvariantCulture)).Append(" 00000 n \n");
        }
        pdf.Append("trailer\n<< /Size ").Append(objects.Count + 1).Append(" /Root 1 0 R >>\nstartxref\n").Append(xref).Append("\n%%EOF\n");
        return Encoding.Latin1.GetBytes(pdf.ToString());
    }

    /// <summary>A plain PNG of the given size and colour (with a darker band, so it reads as a picture).</summary>
    public static byte[] Png(int width, int height, (byte R, byte G, byte B) colour)
    {
        using var raw = new MemoryStream();
        for (var y = 0; y < height; y++)
        {
            raw.WriteByte(0);
            var band = y > height / 3 && y < height * 2 / 3;
            for (var x = 0; x < width; x++)
            {
                var spot = band && x > width / 4 && x < width * 3 / 4;
                raw.WriteByte((byte)(spot ? colour.R / 2 : colour.R));
                raw.WriteByte((byte)(spot ? colour.G / 2 : colour.G));
                raw.WriteByte((byte)(spot ? colour.B / 2 : colour.B));
            }
        }
        using var packed = new MemoryStream();
        using (var z = new ZLibStream(packed, CompressionLevel.Optimal, leaveOpen: true))
        {
            raw.Position = 0;
            raw.CopyTo(z);
        }
        using var png = new MemoryStream();
        png.Write(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A });
        var header = new byte[13];
        WriteInt(header, 0, width);
        WriteInt(header, 4, height);
        header[8] = 8;
        header[9] = 2;
        Chunk(png, "IHDR", header);
        Chunk(png, "IDAT", packed.ToArray());
        Chunk(png, "IEND", Array.Empty<byte>());
        return png.ToArray();
    }

    private static void WriteInt(byte[] b, int at, int v)
    {
        b[at] = (byte)(v >> 24);
        b[at + 1] = (byte)(v >> 16);
        b[at + 2] = (byte)(v >> 8);
        b[at + 3] = (byte)v;
    }

    private static void Chunk(Stream s, string type, byte[] data)
    {
        var len = new byte[4];
        WriteInt(len, 0, data.Length);
        s.Write(len);
        var typeBytes = Encoding.ASCII.GetBytes(type);
        s.Write(typeBytes);
        s.Write(data);
        var crc = new byte[4];
        WriteInt(crc, 0, (int)Crc32(typeBytes.Concat(data)));
        s.Write(crc);
    }

    private static uint Crc32(IEnumerable<byte> bytes)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in bytes)
        {
            crc ^= b;
            for (var k = 0; k < 8; k++)
            {
                crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
            }
        }
        return ~crc;
    }
}
