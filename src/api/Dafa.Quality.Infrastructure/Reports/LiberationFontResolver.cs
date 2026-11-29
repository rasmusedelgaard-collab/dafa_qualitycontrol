using PdfSharp.Fonts;

namespace Dafa.Quality.Infrastructure.Reports;

/// <summary>
/// Gives PDFsharp the embedded Liberation Sans faces (SIL OFL 1.1, see Fonts/OFL.txt) for every
/// font family, so reports look the same on Windows hosting, Azure and the Linux CI runner, and
/// cover Danish, Polish and Italian characters. Italic is simulated.
/// </summary>
public sealed class LiberationFontResolver : IFontResolver
{
    public const string FamilyName = "Liberation Sans";
    private const string RegularFace = "LiberationSans-Regular";
    private const string BoldFace = "LiberationSans-Bold";

    private static readonly object Gate = new();
    private static readonly Lazy<byte[]> Regular = new(() => Load(RegularFace));
    private static readonly Lazy<byte[]> Bold = new(() => Load(BoldFace));

    /// <summary>Installs the resolver once per process. PDFsharp's font settings are global, and the
    /// tests start several app hosts in one process, so this must be idempotent.</summary>
    public static void Install()
    {
        lock (Gate)
        {
            GlobalFontSettings.FontResolver ??= new LiberationFontResolver();
        }
    }

    public FontResolverInfo ResolveTypeface(string familyName, bool isBold, bool isItalic) =>
        new(isBold ? BoldFace : RegularFace, false, isItalic);

    public byte[] GetFont(string faceName) => faceName == BoldFace ? Bold.Value : Regular.Value;

    private static byte[] Load(string face)
    {
        var name = "Dafa.Quality.Fonts." + face + ".ttf";
        using var stream = typeof(LiberationFontResolver).Assembly.GetManifestResourceStream(name)
            ?? throw new InvalidOperationException("Embedded font " + name + " is missing.");
        using var buffer = new MemoryStream();
        stream.CopyTo(buffer);
        return buffer.ToArray();
    }
}
