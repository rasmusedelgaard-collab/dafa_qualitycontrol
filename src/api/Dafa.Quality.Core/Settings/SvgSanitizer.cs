using System.Text;
using System.Xml;
using System.Xml.Linq;

namespace Dafa.Quality.Core.Settings;

/// <summary>
/// Makes an uploaded SVG logo safe to serve: an allow-list of drawing elements and attributes in the
/// SVG namespace. Scripts, event handlers, foreign objects, style sheets, external references
/// (only same-document "#id" links stay), DTDs and entities are removed or refused. The result is
/// also only ever shown through &lt;img&gt;, where browsers run no scripts, and served with a
/// sandboxing Content-Security-Policy.
/// </summary>
public static class SvgSanitizer
{
    public const string SvgNamespace = "http://www.w3.org/2000/svg";
    private const string XlinkNamespace = "http://www.w3.org/1999/xlink";

    private static readonly HashSet<string> Elements = new(StringComparer.Ordinal)
    {
        "svg", "g", "defs", "title", "desc", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
        "text", "tspan", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "pattern", "use", "symbol"
    };

    private static readonly HashSet<string> Attributes = new(StringComparer.Ordinal)
    {
        "id", "class", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "width", "height",
        "d", "points", "transform", "viewBox", "preserveAspectRatio", "version", "fill", "fill-opacity", "fill-rule",
        "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
        "stroke-dashoffset", "stroke-opacity", "opacity", "clip-path", "clip-rule", "mask", "style", "offset",
        "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "spreadMethod", "patternUnits",
        "patternContentUnits", "patternTransform", "clipPathUnits", "maskUnits", "maskContentUnits",
        "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline",
        "letter-spacing", "word-spacing", "dx", "dy", "rotate", "textLength", "lengthAdjust", "display",
        "visibility", "color", "href", "vector-effect", "paint-order", "shape-rendering", "text-rendering"
    };

    /// <summary>The sanitised SVG as UTF-8, or null when the file is not an SVG image.</summary>
    public static byte[]? Sanitize(Stream input)
    {
        XDocument document;
        try
        {
            var settings = new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null,
                MaxCharactersInDocument = 5_000_000,
                IgnoreComments = true,
                IgnoreProcessingInstructions = true
            };
            using var reader = XmlReader.Create(input, settings);
            document = XDocument.Load(reader, LoadOptions.None);
        }
        catch (XmlException)
        {
            return null;
        }
        var root = document.Root;
        if (root is null || root.Name != XName.Get("svg", SvgNamespace))
        {
            return null;
        }
        var clean = Clean(root);
        if (clean.Attribute("viewBox") is null && clean.Attribute("width") is null)
        {
            return null;
        }
        return Encoding.UTF8.GetBytes(clean.ToString(SaveOptions.DisableFormatting));
    }

    /// <summary>True when the bytes look like an SVG document (after an optional BOM, XML declaration and comments).</summary>
    public static bool LooksLikeSvg(ReadOnlySpan<byte> head)
    {
        var text = Encoding.UTF8.GetString(head).TrimStart('﻿', ' ', '\t', '\r', '\n');
        return text.StartsWith("<svg", StringComparison.OrdinalIgnoreCase)
            || ((text.StartsWith("<?xml", StringComparison.OrdinalIgnoreCase) || text.StartsWith("<!--", StringComparison.Ordinal))
                && text.Contains("<svg", StringComparison.OrdinalIgnoreCase));
    }

    private static XElement Clean(XElement source)
    {
        var target = new XElement(source.Name);
        if (source.Parent is null)
        {
            target.SetAttributeValue(XNamespace.Xmlns + "xlink", XlinkNamespace);
        }
        foreach (var attribute in source.Attributes())
        {
            if (attribute.IsNamespaceDeclaration)
            {
                continue;
            }
            var ns = attribute.Name.NamespaceName;
            var local = attribute.Name.LocalName;
            if ((ns.Length != 0 && ns != XlinkNamespace) || !Attributes.Contains(local) || local.StartsWith("on", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }
            var value = attribute.Value;
            if (!SafeValue(local, value))
            {
                continue;
            }
            target.SetAttributeValue(attribute.Name, value);
        }
        foreach (var node in source.Nodes())
        {
            switch (node)
            {
                case XElement child when child.Name.NamespaceName == SvgNamespace && Elements.Contains(child.Name.LocalName):
                    target.Add(Clean(child));
                    break;
                case XText text when source.Name.LocalName is "text" or "tspan" or "title" or "desc":
                    target.Add(new XText(text.Value));
                    break;
            }
        }
        return target;
    }

    private static bool SafeValue(string name, string value)
    {
        var lower = value.Replace(" ", "", StringComparison.Ordinal).Replace("\t", "", StringComparison.Ordinal).Replace("\n", "", StringComparison.Ordinal).ToLowerInvariant();
        if (lower.Contains("javascript:", StringComparison.Ordinal) || lower.Contains("data:", StringComparison.Ordinal)
            || lower.Contains("expression(", StringComparison.Ordinal) || lower.Contains("@import", StringComparison.Ordinal)
            || lower.Contains("behavior:", StringComparison.Ordinal))
        {
            return false;
        }
        if (name == "href")
        {
            return value.StartsWith('#');
        }
        // url(...) only to same-document ids (gradients, clip paths, masks).
        var index = 0;
        while ((index = lower.IndexOf("url(", index, StringComparison.Ordinal)) >= 0)
        {
            var rest = lower.Substring(index + 4).TrimStart('\'', '"');
            if (!rest.StartsWith('#'))
            {
                return false;
            }
            index += 4;
        }
        return true;
    }
}
